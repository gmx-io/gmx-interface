import { describe, expect, it } from "vitest";

import type { WrappedCards, WrappedDocument } from "../types";
import {
  getSliderGuessResult,
  getWinRateOptionIndex,
  getWrappedHeatmapMonths,
  getWrappedSlides,
  getWrappedWindowDays,
} from "../wrappedStory";
import sample from "./wrappedSample.json";

const sampleCards = (sample as WrappedDocument).cards as WrappedCards;

function getGuessKinds(cards: WrappedCards) {
  return getWrappedSlides(cards)
    .filter((slide) => slide.isGuess)
    .map((slide) => slide.kind);
}

describe("getWrappedSlides", () => {
  it("asks at most 5 guesses and shows the 6th guess card plain", () => {
    expect(getGuessKinds(sampleCards)).toEqual(["daysActive", "winRate", "longShort", "toolkit", "traderType"]);
    expect(getWrappedSlides(sampleCards).find((slide) => slide.kind === "tribe")).toEqual({
      kind: "tribe",
      isGuess: false,
    });
  });

  it("never asks a 3rd guess in a row", () => {
    const cards: WrappedCards = {
      ...sampleCards,
      heatmap: { ...sampleCards.heatmap, show: false },
      streak: { ...sampleCards.streak, show: false },
    };

    expect(getGuessKinds(cards).slice(0, 3)).toEqual(["daysActive", "winRate", "toolkit"]);
  });

  it("ends with the wish and the closing card, the closing card only when the summary is shown", () => {
    expect(
      getWrappedSlides(sampleCards)
        .slice(-2)
        .map((slide) => slide.kind)
    ).toEqual(["wish", "closing"]);
    expect(getWrappedSlides({ ...sampleCards, summary: { ...sampleCards.summary, show: false } }).at(-1)?.kind).toBe(
      "wish"
    );
  });

  it("hides a trading-age card without an age and a funding card that isn't earned", () => {
    const kinds = (cards: WrappedCards) => getWrappedSlides(cards).map((slide) => slide.kind);

    expect(kinds({ ...sampleCards, tradingAge: { ...sampleCards.tradingAge, show: true, age: null } })).not.toContain(
      "tradingAge"
    );
    expect(kinds({ ...sampleCards, tradingAge: { ...sampleCards.tradingAge, show: true, age: 31 } })).toContain(
      "tradingAge"
    );
    expect(kinds({ ...sampleCards, funding: { ...sampleCards.funding, isEarned: false } })).not.toContain("funding");
  });
});

describe("getWinRateOptionIndex", () => {
  it.each([
    [5806, 1],
    [4000, 0],
    [9000, 3],
    [3999, undefined],
    [5000, 1],
    [6999, 2],
    [7000, 3],
  ])("win rate %s bps falls in option %s", (winRateBps, expected) => {
    expect(getWinRateOptionIndex({ ...sampleCards.winRate, winRateBps })).toBe(expected);
  });
});

describe("getSliderGuessResult", () => {
  it.each([
    [121, 121, "exact"],
    [110, 121, "close"],
    [100, 121, "far"],
    [3, 5, "close"],
    [2, 5, "far"],
  ] as const)("guess %s for answer %s is %s", (guess, answer, expected) => {
    expect(getSliderGuessResult(guess, answer)).toBe(expected);
  });
});

describe("story calendar", () => {
  it("counts a full year as 365 days and starts January 2026 on its Thursday", () => {
    expect(getWrappedWindowDays({ from: "2026-01-01", dataThrough: "2026-12-31" })).toBe(365);

    const january = getWrappedHeatmapMonths(2026, ["2026-01-02"])[0];
    expect(january.cells.slice(0, 5)).toEqual([
      null,
      null,
      null,
      { day: "2026-01-01", isActive: false },
      {
        day: "2026-01-02",
        isActive: true,
      },
    ]);
  });
});
