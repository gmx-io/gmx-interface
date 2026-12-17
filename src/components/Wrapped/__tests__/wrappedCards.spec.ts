import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import sample from "domain/wrapped/__tests__/wrappedSample.json";
import { type WrappedCards, type WrappedDocument, WrappedTraderType } from "domain/wrapped/types";
import type { WrappedGmxAllTime } from "domain/wrapped/useWrappedGmxAllTime";
import { getWrappedSlides, WrappedSlideKind } from "domain/wrapped/wrappedStory";

import {
  getWrappedGuessScore,
  getWrappedResultLines,
  getWrappedStoryCards,
  type WrappedGuessCard,
} from "../wrappedCards";
import { withBreaks, withoutBreaks } from "../WrappedParts";

const document = sample as WrappedDocument;
const cards = document.cards as WrappedCards;
const slides = getWrappedSlides(document);

function getCards(isUsdHidden: boolean, isMine = false) {
  return getWrappedStoryCards({ document, cards, isMine, isUsdHidden }, slides);
}

function getGuessCard(kind: WrappedSlideKind) {
  return getCards(false).find((card) => card.kind === kind) as WrappedGuessCard;
}

function getCardWith(kind: WrappedSlideKind, patch: Partial<WrappedCards>, isUsdHidden = false) {
  const patched = { ...document, cards: { ...cards, ...patch } };
  const story = getWrappedStoryCards(
    { document: patched, cards: patched.cards, isMine: true, isUsdHidden },
    getWrappedSlides(patched)
  );

  return story.find((card) => card.kind === kind);
}

describe("Wrapped story cards", () => {
  beforeAll(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  // GMX's own volume on the GMX-in-2026 card isn't the trader's, so it stays
  it("shows none of the trader's dollar amounts when amounts are hidden", () => {
    const traderCards = (isMine: boolean) =>
      getCards(true, isMine).filter((card) => card.kind !== WrappedSlideKind.GmxYear);
    const text = JSON.stringify(traderCards(false)) + JSON.stringify(traderCards(true));

    expect(text).toContain("$••••");
    expect(text).not.toMatch(/\$\s?\d/);
    expect(JSON.stringify(getCards(false))).toMatch(/\$\d/);
  });

  // lingui keeps "\n" in a t`` string as two characters
  it("breaks a translated question into its lines", () => {
    const question = getGuessCard(WrappedSlideKind.WinRate).question;

    expect(withoutBreaks(question)).toBe("Out of every 10 trades, how many closed in profit?");
    expect(withBreaks(question)).toHaveLength(3);
  });

  it("gives the Blue Chipper's BTC and ETH share", () => {
    expect(getGuessCard(WrappedSlideKind.Tribe).view.comparison).toBe("81% of your volume was BTC and ETH");
  });

  it("keeps the trading-age tag in step with its share lead", () => {
    const age = getGuessCard(WrappedSlideKind.TradingAge).view;

    expect([age.shareLead, age.comparison]).toEqual(["Young and bold", "You trade with young energy"]);
  });

  it("counts close guesses as known and gives each far guess its own words", () => {
    const story = getCards(false);
    const days = getGuessCard(WrappedSlideKind.DaysActive);
    const traderType = getGuessCard(WrappedSlideKind.TraderType);
    const answers = {
      [WrappedSlideKind.DaysActive]: { kind: "number", value: cards.daysActive.days + 5 },
      [WrappedSlideKind.WinRate]: { kind: "option", id: "0" },
      [WrappedSlideKind.TraderType]: {
        kind: "option",
        id: traderType.spec.type === "slider" ? "" : traderType.spec.answerId,
      },
    } as const;

    expect(days.spec.type).toBe("slider");
    expect(getWrappedGuessScore(story, answers)).toEqual({ known: 2, total: 5 });
    expect(getWrappedGuessScore(story, {})).toEqual({ known: 0, total: 5 });

    const lines = getWrappedResultLines(story, answers);
    expect(Object.keys(lines).sort()).toEqual(["daysActive", "traderType", "winRate"]);

    const patched = { ...document, cards: { ...cards, winRate: { ...cards.winRate, winRateBps: 7500 } } };
    const farLines = getWrappedResultLines(
      getWrappedStoryCards({ document: patched, cards: patched.cards, isMine: false, isUsdHidden: false }, slides),
      {
        [WrappedSlideKind.DaysActive]: { kind: "number", value: 0 },
        [WrappedSlideKind.WinRate]: { kind: "option", id: "4000" },
      }
    );
    expect(farLines.daysActive?.split("\n")[0]).not.toBe(farLines.winRate?.split("\n")[0]);
  });

  it.each([
    [4949, "51% short", "Leaning bear"],
    [4960, "50% long", "Leaning bull"],
  ])("takes the long/short side from the shown percent at %i bps", (longShareBps, value, shareLead) => {
    const card = getCardWith(WrappedSlideKind.LongShort, { longShort: { ...cards.longShort, longShareBps } });

    expect(card?.type === "guess" && [card.view.value, card.view.shareLead]).toEqual([value, shareLead]);
  });

  it("picks the trade-rate unit from the exact rate", () => {
    const line = (trades: number) => {
      const card = getCardWith(WrappedSlideKind.Volume, { volume: { ...cards.volume, trades } });
      return card?.type === "show" ? card.view.line : undefined;
    };

    expect(line(1284)).toBe("1,284 trades, about 4 a day");
    expect(line(183)).toBe("183 trades, about 4 a week");
  });

  it.each(Object.values(WrappedTraderType))("hides the %s proof's dollar amounts", (type) => {
    const measures = {
      averagePositionSizeUsd: "480000000000000000000000000000000000",
      pnlLowUsd: "-12000000000000000000000000000000000",
      pnlLowMonth: "2026-03",
      pnlFinalUsd: "8000000000000000000000000000000000",
    };
    const patch = {
      traderType: { ...cards.traderType, type, options: [type, WrappedTraderType.Tourist], measures },
      summary: { ...cards.summary, traderType: type },
    };
    const text = JSON.stringify([
      getCardWith(WrappedSlideKind.TraderType, patch, true),
      getCardWith(WrappedSlideKind.Closing, patch, true),
    ]);

    expect(text).not.toMatch(/\$\s?\d/);
  });

  it.each([
    [1000, "Top 10%"],
    [1001, "Top 11%"],
    [1049, "Top 11%"],
  ])("rounds the volume rank of %i bps up", (topBps, value) => {
    const card = getCardWith(WrappedSlideKind.VolumeRank, { volumeRank: { ...cards.volumeRank, topBps } });

    expect(card?.type === "rank" && card.value).toBe(value);
  });

  it("names no trader type on the closing card for a type it doesn't know", () => {
    const card = getCardWith(WrappedSlideKind.Closing, {
      summary: { ...cards.summary, traderType: "futureType" as WrappedTraderType },
    });

    expect(card?.type === "closing" && [card.traderType, card.typeName]).toEqual([undefined, undefined]);
  });

  it("compares the volume on its own card only when the rank card is left out", () => {
    const volume = { ...cards.volume, comparison: { show: true, beatsBps: 9000 } };
    const comparison = (rankShown: boolean) => {
      const card = getCardWith(WrappedSlideKind.Volume, {
        volume,
        volumeRank: { ...cards.volumeRank, show: rankShown },
      });
      return card?.type === "show" ? card.view.comparison : undefined;
    };

    expect(comparison(true)).toBeUndefined();
    expect(comparison(false)).toBe("More volume than 90% of GMX traders");
  });

  it("shows GMX's all-time totals on the GMX year card, else the year's own numbers", () => {
    const gmxStats = (gmxAllTime?: WrappedGmxAllTime) => {
      const card = getWrappedStoryCards({ document, cards, isMine: false, isUsdHidden: true, gmxAllTime }, slides).find(
        (item) => item.kind === WrappedSlideKind.GmxYear
      );
      return card?.type === "show" ? { caption: card.view.statsCaption, stats: card.view.stats } : undefined;
    };

    expect(
      gmxStats({
        users: 712345,
        volumeUsd: "350120000000000000000000000000000000000000",
        feesUsd: "4" + "0".repeat(38),
      })
    ).toEqual({
      caption: "All time",
      stats: [
        { label: "Users", value: "712k" },
        { label: "Volume", value: "$350b" },
        { label: "Fees", value: "$400m" },
      ],
    });
    expect(gmxStats(undefined)).toEqual({
      caption: undefined,
      stats: [
        { label: "Traders", value: "68,412" },
        { label: "Volume", value: "$96b" },
        { label: "Markets", value: "122" },
      ],
    });
  });
});
