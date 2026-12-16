import { describe, expect, it } from "vitest";

import type { WrappedCards, WrappedDocument } from "../types";
import {
  getShuffledOptions,
  getWinRateOptionIndex,
  getWrappedHeatmapDays,
  getWrappedSlides,
  getWrappedWindowDays,
  WRAPPED_HEATMAP_ACTIVE,
  WRAPPED_HEATMAP_AFTER_DATA,
  WRAPPED_HEATMAP_IDLE,
  WrappedSlideKind,
} from "../wrappedStory";
import sample from "./wrappedSample.json";

const sampleDocument = sample as WrappedDocument;
const sampleCards = sampleDocument.cards as WrappedCards;

function withCards(cards: WrappedCards) {
  return { ...sampleDocument, cards };
}

function getKinds(cards: WrappedCards) {
  return getWrappedSlides(withCards(cards)).map((slide) => slide.kind);
}

function getGuessKinds(cards: WrappedCards) {
  return getWrappedSlides(withCards(cards))
    .filter((slide) => slide.isGuess)
    .map((slide) => slide.kind);
}

describe("getWrappedSlides", () => {
  it("asks the design's favourite guesses first, at most 5, and shows the rest plain", () => {
    expect(getGuessKinds(sampleCards)).toEqual(["daysActive", "winRate", "longShort", "traderType", "tribe"]);
    expect(getWrappedSlides(sampleDocument).find((slide) => slide.kind === "tradingAge")).toEqual({
      kind: "tradingAge",
      isGuess: false,
    });
  });

  it("never asks a 3rd guess in a row", () => {
    const cards: WrappedCards = {
      ...sampleCards,
      heatmap: { ...sampleCards.heatmap, show: false },
      streak: { ...sampleCards.streak, show: false },
    };

    expect(getGuessKinds(cards)).toEqual(["daysActive", "winRate", "toolkit", "traderType", "tribe"]);
  });

  it("never asks about funding", () => {
    expect(getKinds(sampleCards)).toContain("funding");
    expect(getGuessKinds(sampleCards)).not.toContain("funding");
  });

  it("ends with the wish, GMX's year and the closing card", () => {
    expect(getKinds(sampleCards).slice(-3)).toEqual(["wish", "gmxYear", "closing"]);
    expect(
      getWrappedSlides({ ...sampleDocument, gmxYear: undefined })
        .slice(-2)
        .map((slide) => slide.kind)
    ).toEqual(["wish", "closing"]);
    expect(getKinds({ ...sampleCards, summary: { ...sampleCards.summary, show: false } }).at(-1)).toBe("gmxYear");
  });

  it.each([
    [4949, true],
    [4950, false],
    [5049, false],
    [5050, true],
  ])("asks bull or bear for a long share of %i bps: %s", (longShareBps, isAsked) => {
    const cards = { ...sampleCards, longShort: { ...sampleCards.longShort, longShareBps } };

    expect(getGuessKinds(cards).includes(WrappedSlideKind.LongShort)).toBe(isAsked);
  });

  it("asks no guess with a single option left", () => {
    const cards = {
      ...sampleCards,
      toolkit: { ...sampleCards.toolkit, options: sampleCards.toolkit.options.slice(0, 1) },
    };

    expect(getGuessKinds(cards)).not.toContain(WrappedSlideKind.Toolkit);
  });

  it("shows no card for the rank by days active, markets or streak", () => {
    expect(getKinds(sampleCards)).not.toContain("otherRank");
  });

  it("hides a trading-age card without an age and a funding card that isn't earned", () => {
    expect(getKinds({ ...sampleCards, tradingAge: { ...sampleCards.tradingAge, age: null } })).not.toContain(
      "tradingAge"
    );
    expect(getKinds({ ...sampleCards, funding: { ...sampleCards.funding, isEarned: false } })).not.toContain("funding");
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

describe("story calendar", () => {
  it("counts a full year as 365 days", () => {
    expect(getWrappedWindowDays({ from: "2026-01-01", dataThrough: "2026-12-31" })).toBe(365);
    expect(getWrappedWindowDays({ from: "2026-01-01", dataThrough: "2026-01-01" })).toBe(1);
  });

  it("marks active days, idle days and the days after the data", () => {
    const days = getWrappedHeatmapDays(2026, ["2026-01-02", "2026-03-01"], "2026-11-30");

    expect(days).toHaveLength(365);
    expect(days.slice(0, 3)).toEqual([WRAPPED_HEATMAP_IDLE, WRAPPED_HEATMAP_ACTIVE, WRAPPED_HEATMAP_IDLE]);
    expect(days[59]).toBe(WRAPPED_HEATMAP_ACTIVE);
    expect(days[333]).toBe(WRAPPED_HEATMAP_IDLE);
    expect(days[334]).toBe(WRAPPED_HEATMAP_AFTER_DATA);
  });
});

describe("getShuffledOptions", () => {
  it("keeps every option and gives the same order for the same seed", () => {
    const options = ["a", "b", "c", "d"];
    const shuffled = getShuffledOptions(options, "0x1:tribe");

    expect([...shuffled].sort()).toEqual(options);
    expect(getShuffledOptions(options, "0x1:tribe")).toEqual(shuffled);
  });

  // the stats app lists the answer first, so without a shuffle the first tile would always be right
  it("moves the first option for some seeds", () => {
    const options = ["answer", "b", "c", "d"];
    const firsts = new Set(Array.from({ length: 20 }, (_, i) => getShuffledOptions(options, `0x${i}:tribe`)[0]));

    expect(firsts.size).toBeGreaterThan(1);
  });
});
