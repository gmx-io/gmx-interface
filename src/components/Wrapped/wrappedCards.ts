import { i18n } from "@lingui/core";
import { plural, t } from "@lingui/macro";

import {
  WrappedOrderTool,
  WrappedTraderType,
  WrappedTribe,
  type WrappedCards,
  type WrappedDocument,
} from "domain/wrapped/types";
import type { WrappedGmxAllTime } from "domain/wrapped/useWrappedGmxAllTime";
import { getIsKnownWrappedTraderType } from "domain/wrapped/wrappedDocument";
import {
  formatWrappedBps,
  formatWrappedCount,
  formatWrappedShortCount,
  formatWrappedShortUsd,
  formatWrappedUsd,
  getWrappedLongShortPercents,
  getWrappedPercent,
  WRAPPED_HIDDEN_USD,
} from "domain/wrapped/wrappedFormat";
import {
  getIsWrappedGuessAbove,
  getIsWrappedGuessKnown,
  getWrappedGrade,
  type WrappedAnswer,
  type WrappedGrade,
  type WrappedGuessSpec,
} from "domain/wrapped/wrappedGuesses";
import { getToolLabel, getTraderTypeLabel, getTribeLabel } from "domain/wrapped/wrappedLabels";
import {
  getShuffledOptions,
  getWinRateOptionIndex,
  getWrappedHeatmapDays,
  getWrappedWindowDays,
  WrappedSlideKind,
  type WrappedSlide,
} from "domain/wrapped/wrappedStory";

import bearPicture from "img/wrapped/wrapped_bear.png";
import bullPicture from "img/wrapped/wrapped_bull.png";

import type { CardBg } from "./wrappedBackgroundRender";

export type WrappedVisual =
  | { type: "image"; src: string }
  | { type: "trader"; traderType: WrappedTraderType }
  | { type: "tokens"; symbols: string[] };

export type WrappedPicture =
  | { kind: "split"; longPct: number; longLabel: string; shortLabel: string }
  | { kind: "share"; squares: number; label: string }
  | { kind: "tribe"; symbols: string[] };

/** valueFirst: number and line, picture below · pictureFirst: picture on top · center: all under a big picture */
export type WrappedCardLayout = "valueFirst" | "pictureFirst" | "center";

export type WrappedStat = { label: string; value: string };

/** An answer as the card shows it: a plain card, or a guess card once answered (or shown without a guess) */
export type WrappedAnswerView = {
  value: string;
  valueSize?: "big" | "medium";
  isGain?: boolean;
  /** names the card in place of the tag ("You traded") */
  lead?: string;
  leadSize?: "small";
  isLeadSoft?: boolean;
  subLead?: string;
  line?: string;
  /** the line in the 18px title look right under the number */
  isLineTitle?: boolean;
  /** the line in the 28px periwinkle look */
  isLineBig?: boolean;
  /** an answered guess says this in its result line, so the line shows only without a guess */
  isLinePlainOnly?: boolean;
  comparison?: string;
  isComparisonTag?: boolean;
  picture?: WrappedPicture;
  /** a big picture over the answer (trader type) */
  visual?: WrappedVisual;
  /** an icon over the answer, apart from the picture (bull or bear) */
  icon?: WrappedVisual;
  layout?: WrappedCardLayout;
  isTagless?: boolean;
  countUp?: boolean;
  stats?: WrappedStat[];
  /** a caption over the stats ("All time") */
  statsCaption?: string;
  /** the share image's headline, by range of the trader's own number */
  shareLead?: string;
};

export type WrappedGuessOption = { id: string; label: string; visual?: WrappedVisual };

type ResultKey = "right" | "close" | "far" | "farAbove" | "farBelow" | "wrong";
/** a card's own result lines; guess and answer are the labels of the trader's guess and of the real answer */
export type WrappedResultLines = Partial<Record<ResultKey, (guess: string, answer: string) => string>>;

type CardBase = { kind: WrappedSlideKind; tag: string; hasUsd: boolean };

export type WrappedShowCard = CardBase & { type: "show"; view: WrappedAnswerView; action?: "shareCode" };

export type WrappedGuessCard = CardBase & {
  type: "guess";
  input: "slider" | "range" | "pair" | "tiles";
  question: string;
  isQuestionCompact?: boolean;
  subtitle?: string;
  hint?: string;
  spec: WrappedGuessSpec;
  options: WrappedGuessOption[];
  results: WrappedResultLines;
  view: WrappedAnswerView;
  isPlain: boolean;
};

export type WrappedHeatmapCard = CardBase & {
  type: "heatmap";
  year: number;
  days: number[];
  value: string;
  line: string;
};

export type WrappedRankCard = CardBase & {
  type: "rank";
  /** the percent the drumroll lands on */
  topPct: number;
  value: string;
  line: string;
  label: string;
};

export type WrappedWishCard = CardBase & { type: "wish" };

export type WrappedClosingCard = CardBase & {
  type: "closing";
  /** left out when a newer document brings a type this build can't name */
  traderType?: WrappedTraderType;
  typeName?: string;
  typeNote?: string;
  stats: WrappedStat[];
};

export type WrappedStoryCard =
  | WrappedShowCard
  | WrappedGuessCard
  | WrappedHeatmapCard
  | WrappedRankCard
  | WrappedWishCard
  | WrappedClosingCard;

export type WrappedCardContext = {
  document: WrappedDocument;
  cards: WrappedCards;
  slides: WrappedSlide[];
  /** a share image speaks as the sharer ("my trades"); the story speaks to the trader ("your trades") */
  isMine: boolean;
  isUsdHidden: boolean;
  /** GMX's all-time totals for the GMX year card; without them it shows the document's numbers for the year */
  gmxAllTime?: WrappedGmxAllTime;
};

export function getWrappedMonthLabel(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleString(i18n.locale || undefined, { month: "long", timeZone: "UTC" });
}

function capitalize(text: string) {
  return text.charAt(0).toLocaleUpperCase(i18n.locale || undefined) + text.slice(1);
}

function formatDuration(seconds: number) {
  if (seconds < 3600) {
    return plural(Math.max(1, Math.round(seconds / 60)), { one: "# minute", other: "# minutes" });
  }

  if (seconds < 2 * 86400) {
    return plural(Math.round(seconds / 3600), { one: "# hour", other: "# hours" });
  }

  return plural(Math.round(seconds / 86400), { one: "# day", other: "# days" });
}

/** The percent a "Top" rank shows, as a number: rounded up, a decimal only under 1% */
function byRange(value: number, ranges: [number, () => string][]) {
  return (ranges.find(([from]) => value >= from) ?? ranges[ranges.length - 1])[1]();
}

// share leads only show on share images, so they speak as the sharer
function getDaysShareLead(days: number) {
  return byRange(days, [
    [250, () => t`Nailed it`],
    [150, () => t`Here most days`],
    [80, () => t`I kept coming back`],
    [20, () => t`In and out, on my terms`],
    [0, () => t`It was chilly for me`],
  ]);
}

function getWinRateShareLead(percent: number) {
  return byRange(percent, [
    [70, () => t`Green, green, green`],
    [55, () => t`More green than red`],
    [45, () => t`Right down the middle`],
    [0, () => t`Tough year, still here`],
  ]);
}

function getLongShareLead(longPercent: number) {
  return byRange(longPercent, [
    [65, () => t`Bullish all year`],
    [50, () => t`Leaning bull`],
    [35, () => t`Leaning bear`],
    [0, () => t`Bear season, every season`],
  ]);
}

function getToolShareLead(tool: WrappedOrderTool) {
  switch (tool) {
    case WrappedOrderTool.StopLoss:
      return t`Safety first`;
    case WrappedOrderTool.TakeProfit:
      return t`Always cash out`;
    case WrappedOrderTool.Limit:
      return t`Patience pays`;
    case WrappedOrderTool.Twap:
      return t`Slow and steady`;
  }
}

function getAgeShareLead(age: number) {
  return byRange(age, [
    [60, () => t`Old soul, steady hands`],
    [40, () => t`Seasoned and steady`],
    [25, () => t`Young and bold`],
    [0, () => t`Pure youthful energy`],
  ]);
}

// the same age ranges as the share lead, so the image never says "young and bold" next to "seasoned pro"
function getTradingAgeLine(age: number, isMine: boolean) {
  if (age < 40) {
    return isMine ? t`I trade with young energy` : t`You trade with young energy`;
  }

  if (age < 60) {
    return isMine ? t`I trade like a seasoned pro` : t`You trade like a seasoned pro`;
  }

  return isMine ? t`I trade like a pension fund` : t`You trade like a pension fund`;
}

const TRIBE_SYMBOLS: Record<WrappedTribe, string[]> = {
  [WrappedTribe.EthMaxi]: ["ETH"],
  [WrappedTribe.BtcMaxi]: ["BTC"],
  [WrappedTribe.BlueChipper]: ["BTC", "ETH"],
  [WrappedTribe.AltHunter]: ["SOL", "ARB", "WIF"],
  [WrappedTribe.MemeLord]: ["DOGE", "PEPE", "BONK"],
  [WrappedTribe.GoldBug]: ["GOLD"],
  // gold has a tribe of its own, so the real-world assets read as stocks
  [WrappedTribe.RwaExplorer]: ["SPY", "QQQ"],
};

function getTribeLine(cards: WrappedCards, isMine: boolean) {
  const { tribe, shareBps, topMarket } = cards.tribe;

  if (!tribe) return undefined;

  const isSingleAsset =
    tribe === WrappedTribe.EthMaxi || tribe === WrappedTribe.BtcMaxi || tribe === WrappedTribe.GoldBug;
  const volume = BigInt(cards.volume.volumeUsd);

  // a one-asset tribe names the market with most of the volume, as the design does
  if (isSingleAsset && topMarket?.show && topMarket.market && topMarket.volumeUsd !== null && volume > 0n) {
    const share = formatWrappedBps(Number((BigInt(topMarket.volumeUsd) * 10000n) / volume));
    const market = topMarket.market;

    return isMine ? t`${share} of my volume was on ${market}` : t`${share} of your volume was on ${market}`;
  }

  if (shareBps === null) return undefined;

  const share = formatWrappedBps(shareBps);

  switch (tribe) {
    case WrappedTribe.EthMaxi:
      return isMine ? t`${share} of my volume was ETH` : t`${share} of your volume was ETH`;
    case WrappedTribe.BtcMaxi:
      return isMine ? t`${share} of my volume was BTC` : t`${share} of your volume was BTC`;
    case WrappedTribe.GoldBug:
      return isMine ? t`${share} of my volume was gold` : t`${share} of your volume was gold`;
    case WrappedTribe.BlueChipper:
      return isMine ? t`${share} of my volume was BTC and ETH` : t`${share} of your volume was BTC and ETH`;
    case WrappedTribe.AltHunter:
      return isMine ? t`${share} of my volume was on altcoins` : t`${share} of your volume was on altcoins`;
    case WrappedTribe.MemeLord:
      return isMine ? t`${share} of my volume was on memecoins` : t`${share} of your volume was on memecoins`;
    case WrappedTribe.RwaExplorer:
      return isMine
        ? t`${share} of my volume was on real-world assets`
        : t`${share} of your volume was on real-world assets`;
  }
}

/** The proof of the trader type, from the document's measures */
function getTraderTypeProof(ctx: WrappedCardContext): string | undefined {
  const { cards, isMine } = ctx;
  const { type, meetsRule, measures } = cards.traderType;

  if (type === WrappedTraderType.Tourist) {
    const nextYear = ctx.document.year + 1;

    return isMine
      ? t`I came, I looked around.\n${nextYear} is the year to stay.`
      : t`You came, you looked around.\n${nextYear} is the year to stay.`;
  }

  // a type that is only the wallet's top score does not meet its rule, so its numbers would not read as the type
  if (!meetsRule) {
    return isMine ? t`The trait that stood out most in my year` : t`The trait that stood out most in your year`;
  }

  switch (type) {
    case WrappedTraderType.Whale: {
      if (!measures.averagePositionSizeUsd) return undefined;
      const size = ctx.isUsdHidden ? WRAPPED_HIDDEN_USD : formatWrappedUsd(measures.averagePositionSizeUsd);

      return isMine ? t`My average position was ${size}` : t`Your average position was ${size}`;
    }
    case WrappedTraderType.Sniper: {
      if (typeof measures.winRateBps !== "number") return undefined;
      const share = formatWrappedBps(measures.winRateBps, "floor");

      return isMine ? t`${share} of my trades closed in profit` : t`${share} of your trades closed in profit`;
    }
    case WrappedTraderType.Scalper: {
      if (typeof measures.medianHoldSeconds !== "number") return undefined;
      const duration = formatDuration(measures.medianHoldSeconds);

      return isMine ? t`My typical position lasted ${duration}` : t`Your typical position lasted ${duration}`;
    }
    case WrappedTraderType.DiamondHands: {
      if (typeof measures.medianHeldSeconds !== "number") return undefined;
      const duration = formatDuration(measures.medianHeldSeconds);

      return isMine ? t`My typical position stayed open ${duration}` : t`Your typical position stayed open ${duration}`;
    }
    case WrappedTraderType.NightOwl: {
      if (typeof measures.nightShareBps !== "number") return undefined;
      const share = formatWrappedBps(measures.nightShareBps);

      // the stats app counts night hours in UTC
      return isMine ? t`${share} of my trades were at night (UTC)` : t`${share} of your trades were at night (UTC)`;
    }
    case WrappedTraderType.Contrarian: {
      if (typeof measures.balancingVolumeShareBps !== "number") return undefined;
      const share = formatWrappedBps(measures.balancingVolumeShareBps);

      return isMine ? t`${share} of my volume bucked the crowd` : t`${share} of your volume bucked the crowd`;
    }
    case WrappedTraderType.Explorer:
      if (typeof measures.markets !== "number") return undefined;

      return isMine
        ? plural(measures.markets, { one: "I traded # market", other: "I traded # markets" })
        : plural(measures.markets, { one: "You traded # market", other: "You traded # markets" });
    case WrappedTraderType.Phoenix: {
      if (!measures.pnlLowMonth) return undefined;
      const low = capitalize(getWrappedMonthLabel(measures.pnlLowMonth));
      const end = capitalize(getWrappedMonthLabel(ctx.document.dataThrough.slice(0, 7)));

      return t`Down in ${low}. Up by ${end}.`;
    }
  }
}

function getTraderTypeNote(cards: WrappedCards) {
  const { type, rarityBps } = cards.traderType;

  if (type === WrappedTraderType.Tourist || rarityBps === null) return undefined;

  return t`only ${formatWrappedBps(rarityBps)} of GMX traders`;
}

function getTraderOption(type: WrappedTraderType): WrappedGuessOption {
  return { id: type, label: getTraderTypeLabel(type), visual: { type: "trader", traderType: type } };
}

function getTribeOption(tribe: WrappedTribe): WrappedGuessOption {
  return { id: tribe, label: getTribeLabel(tribe), visual: { type: "tokens", symbols: TRIBE_SYMBOLS[tribe] } };
}

function getComparison(comparison: WrappedCards["volume"]["comparison"], line: (share: string) => string) {
  return comparison.show && comparison.beatsBps !== null
    ? line(formatWrappedBps(comparison.beatsBps, "floor"))
    : undefined;
}

function getVolumeLine(ctx: WrappedCardContext) {
  const { trades, showTrades } = ctx.cards.volume;

  if (!showTrades) {
    const year = ctx.document.year;

    return t`On GMX in ${year}`;
  }

  const days = getWrappedWindowDays(ctx.document);
  // the unit is picked from the exact rate, so half a trade a day reads "about 4 a week", not "about 1 a day"
  const ratePerDay = trades / days;
  const perDay = Math.round(ratePerDay);
  const perWeek = Math.round(ratePerDay * 7);
  const perMonth = Math.round(ratePerDay * 30);

  if (ratePerDay >= 1) {
    return plural(trades, { one: `# trade, about ${perDay} a day`, other: `# trades, about ${perDay} a day` });
  }

  if (ratePerDay * 7 >= 1) {
    return plural(trades, { one: `# trade, about ${perWeek} a week`, other: `# trades, about ${perWeek} a week` });
  }

  if (ratePerDay * 30 >= 1) {
    return plural(trades, {
      one: `# trade, about ${perMonth} a month`,
      other: `# trades, about ${perMonth} a month`,
    });
  }

  return plural(trades, { one: "# trade", other: "# trades" });
}

export function getWrappedSummaryTraderType(cards: WrappedCards) {
  const type = cards.summary.traderType;

  return getIsKnownWrappedTraderType(type) ? type : undefined;
}

/** The card of one slide; a guess card is plain when the story does not ask it */
export function getWrappedStoryCard(slide: WrappedSlide, ctx: WrappedCardContext): WrappedStoryCard {
  const { cards, document, isMine } = ctx;
  const usd = (value: string, opts?: { isSigned?: boolean }) =>
    ctx.isUsdHidden ? `${opts?.isSigned ? "+" : ""}${WRAPPED_HIDDEN_USD}` : formatWrappedUsd(value, opts);
  const seed = `${document.address}-${slide.kind}`;
  const isPlain = !slide.isGuess;

  switch (slide.kind) {
    case WrappedSlideKind.Volume: {
      const isRankShown = ctx.slides.some((s) => s.kind === WrappedSlideKind.VolumeRank);

      return {
        type: "show",
        kind: slide.kind,
        tag: t`Volume and trades`,
        hasUsd: true,
        view: {
          lead: t`Let's start big:`,
          subLead: isMine ? t`I traded` : t`You traded`,
          value: usd(cards.volume.volumeUsd),
          line: getVolumeLine(ctx),
          // the volume rank card says it already
          comparison: isRankShown
            ? undefined
            : getComparison(cards.volume.comparison, (share) => t`More volume than ${share} of GMX traders`),
          layout: "valueFirst",
        },
      };
    }
    case WrappedSlideKind.DaysActive: {
      const { days, comparison } = cards.daysActive;
      const year = document.year;

      return {
        type: "guess",
        kind: slide.kind,
        tag: t`Days active`,
        hasUsd: false,
        input: "slider",
        question: t`Guess how many days you showed up to trade in ${year}?`,
        spec: { type: "slider", min: 0, max: Math.max(days, getWrappedWindowDays(document)), answer: days },
        options: [],
        results: {
          right: () => t`Spot on.\nYou know your year.`,
          close: (guess) => t`So close!\nYou said ${guess}.`,
          farAbove: (guess) => t`You said ${guess}.\nNot quite that often.`,
        },
        view: {
          value: plural(days, { one: "# Day", other: "# Days" }),
          comparison: getComparison(comparison, (share) => t`More days than ${share} of GMX traders`),
          shareLead: getDaysShareLead(days),
          layout: "valueFirst",
        },
        isPlain,
      };
    }
    case WrappedSlideKind.Heatmap: {
      const activeDays = cards.heatmap.days.length;

      return {
        type: "heatmap",
        kind: slide.kind,
        tag: t`Trading heatmap`,
        hasUsd: false,
        year: document.year,
        days: getWrappedHeatmapDays(document.year, cards.heatmap.days, document.dataThrough),
        value: plural(activeDays, { one: "# square lit", other: "# squares lit" }),
        line: isMine ? t`Every lit square is a day I traded` : t`Every lit square is a day you traded`,
      };
    }
    case WrappedSlideKind.Streak:
      return {
        type: "show",
        kind: slide.kind,
        // the share card names it in full; the story keeps the short tag
        tag: isMine ? t`🔥 Longest trading streak` : t`🔥 Longest streak`,
        hasUsd: false,
        view: {
          value: plural(cards.streak.days, { one: "# day", other: "# days" }),
          countUp: true,
          line: t`In a row, no days off`,
          layout: "valueFirst",
        },
      };
    case WrappedSlideKind.WinRate: {
      const { winRateBps, guessOptionsBps, comparison } = cards.winRate;
      const bps = winRateBps ?? 0;
      const answerIndex = getWinRateOptionIndex(cards.winRate) ?? 0;
      const options = guessOptionsBps.map((optionBps, i) => {
        const label = String(Math.round(optionBps / 100) / 10);

        return { id: String(optionBps), label: i === guessOptionsBps.length - 1 ? `${label}+` : label };
      });

      return {
        type: "guess",
        kind: slide.kind,
        tag: t`Win rate`,
        hasUsd: false,
        input: "range",
        question: t`Out of every 10 trades,\nhow many closed in profit?`,
        isQuestionCompact: true,
        hint: t`Be honest. Only you see your guess.`,
        spec: { type: "range", optionIds: options.map((o) => o.id), answerId: options[answerIndex]?.id ?? "" },
        options,
        results: {
          right: () => t`That's right!`,
          close: (guess) => t`Close!\nYou picked ${guess}.`,
          farAbove: (guess) => t`A little optimistic.\nYou picked ${guess}.`,
        },
        view: {
          value: String(Math.floor(bps / 1000)),
          line: isMine
            ? t`out of every 10 of my trades closed in profit`
            : t`out of every 10 of your trades closed in profit`,
          comparison: getComparison(comparison, (share) => t`That beats ${share} of GMX traders`),
          shareLead: getWinRateShareLead(bps / 100),
          layout: "valueFirst",
        },
        isPlain,
      };
    }
    case WrappedSlideKind.LongShort: {
      const percents = getWrappedLongShortPercents(cards.longShort.longShareBps ?? 0);
      // the side follows the shown percents, so 4960 bps never reads "50% short" under a "Leaning bull" lead
      const isBull = percents.long >= 50;
      const longPct = `${percents.long}%`;
      const shortPct = `${percents.short}%`;
      const options: WrappedGuessOption[] = [
        { id: "bull", label: t`Bull`, visual: { type: "image", src: bullPicture } },
        { id: "bear", label: t`Bear`, visual: { type: "image", src: bearPicture } },
      ];

      return {
        type: "guess",
        kind: slide.kind,
        tag: t`Long vs short`,
        hasUsd: false,
        input: "pair",
        question: t`Bull or bear?`,
        subtitle: t`Which side did you take more often?`,
        spec: { type: "pick", optionIds: ["bull", "bear"], answerId: isBull ? "bull" : "bear" },
        options,
        results: {
          right: () => (isBull ? t`Spot on.\nYou're a bull at heart.` : t`Exactly right!\nEmbrace that bear.`),
          wrong: (guess, answer) => t`You picked ${guess},\nbut your trades say ${answer}:`,
        },
        view: {
          value: isBull ? t`${longPct} long` : t`${shortPct} short`,
          line: isBull ? t`A bull at heart` : t`A bear at heart`,
          isLinePlainOnly: true,
          icon: { type: "image", src: isBull ? bullPicture : bearPicture },
          picture: {
            kind: "split",
            longPct: percents.long,
            longLabel: t`Long ${longPct}`,
            shortLabel: t`Short ${shortPct}`,
          },
          shareLead: getLongShareLead(percents.long),
          layout: "valueFirst",
        },
        isPlain,
      };
    }
    case WrappedSlideKind.Funding:
      return {
        type: "show",
        kind: slide.kind,
        tag: t`Funding`,
        hasUsd: true,
        view: {
          lead: isMine ? t`Did funding pay me\nto hold?` : t`Did funding pay you\nto hold?`,
          value: usd(cards.funding.netUsd ?? "0", { isSigned: true }),
          isGain: true,
          line: t`earned by being on the less crowded side.`,
          shareLead: t`Funding paid off`,
          layout: "valueFirst",
        },
      };
    case WrappedSlideKind.MarketBalancer: {
      const trades = cards.marketBalancer.trades ?? 0;

      return {
        type: "show",
        kind: slide.kind,
        tag: t`Market balancer`,
        hasUsd: true,
        view: {
          isTagless: true,
          lead: isMine
            ? plural(trades, {
                one: "# time I took the side the market needed.",
                other: "# times I took the side the market needed.",
              })
            : plural(trades, {
                one: "# time you took the side the market needed.",
                other: "# times you took the side the market needed.",
              }),
          value: usd(cards.marketBalancer.earnedUsd ?? "0", { isSigned: true }),
          isGain: true,
          valueSize: "medium",
          line: isMine
            ? t`is how much GMX paid me for balancing the pools.`
            : t`is how much GMX paid you for balancing the pools.`,
          isLineTitle: true,
          layout: "valueFirst",
        },
      };
    }
    case WrappedSlideKind.Toolkit: {
      const { tool, shareBps, options } = cards.toolkit;
      const answer = tool ?? WrappedOrderTool.Limit;
      const toolOptions = getShuffledOptions(options, seed).map((option) => ({
        id: option,
        label: getToolLabel(option),
      }));
      const share = shareBps !== null ? formatWrappedBps(shareBps) : undefined;

      return {
        type: "guess",
        kind: slide.kind,
        tag: t`Toolkit`,
        hasUsd: false,
        input: "tiles",
        question: t`Which tool\ndid you reach for most?`,
        spec: { type: "pick", optionIds: toolOptions.map((o) => o.id), answerId: answer },
        options: toolOptions,
        results: {
          right: () => t`Correct!`,
          wrong: () => t`Not quite.\nYour go-to tool was:`,
        },
        view: {
          lead: isMine ? t`My go-to tool` : t`Your go-to tool`,
          value: getToolLabel(answer),
          valueSize: "medium",
          comparison: share ? (isMine ? t`On ${share} of my trades` : t`On ${share} of your trades`) : undefined,
          shareLead: getToolShareLead(answer),
          layout: "valueFirst",
        },
        isPlain,
      };
    }
    case WrappedSlideKind.ReferralSavings:
      return {
        type: "show",
        kind: slide.kind,
        tag: t`Referral savings`,
        hasUsd: true,
        action: "shareCode",
        view: {
          isTagless: true,
          lead: isMine ? t`My referral code\nsaved me:` : t`Your referral code\nsaved you:`,
          value: usd(cards.referralSavings.savedUsd ?? "0", { isSigned: true }),
          isGain: true,
          layout: "valueFirst",
        },
      };
    case WrappedSlideKind.VolumeRank: {
      const topBps = cards.volumeRank.topBps ?? 10000;
      const topPct = getWrappedPercent(topBps, "ceil");
      const top = formatWrappedBps(topBps, "ceil");
      const oneIn = Math.max(1, Math.round(100 / topPct));

      return {
        type: "rank",
        kind: slide.kind,
        tag: t`Rank by volume`,
        hasUsd: false,
        topPct,
        value: t`Top ${top}`,
        line: isMine
          ? t`Only 1 in ${oneIn} GMX traders\ndid more volume than me`
          : t`Only 1 in ${oneIn} GMX traders\ndid more volume than you`,
        label: isMine ? t`Me · Top ${top}` : t`You · Top ${top}`,
      };
    }
    case WrappedSlideKind.GmxShare: {
      const shareBps = cards.gmxShare.shareBps ?? 0;
      const month = capitalize(getWrappedMonthLabel(cards.gmxShare.month ?? ""));
      const share = formatWrappedBps(shareBps);

      return {
        type: "show",
        kind: slide.kind,
        tag: t`Share of GMX`,
        hasUsd: false,
        view: {
          lead: isMine ? t`${month} was my month` : t`${month} was your month`,
          leadSize: "small",
          isLeadSoft: true,
          value: share,
          line: isMine ? t`of all GMX volume\nwas mine!` : t`of all GMX volume\nwas yours!`,
          isLineBig: true,
          // one square is 0.1% of GMX's volume that month
          picture: {
            kind: "share",
            squares: Math.min(60, Math.max(1, Math.round(shareBps / 10))),
            label: isMine ? t`Me · ${share}` : t`You · ${share}`,
          },
          layout: "pictureFirst",
        },
      };
    }
    case WrappedSlideKind.TraderType: {
      const { type, options } = cards.traderType;
      const proof = getTraderTypeProof(ctx);
      const isLongProof = type === WrappedTraderType.Tourist;

      return {
        type: "guess",
        kind: slide.kind,
        tag: t`Trader type`,
        hasUsd: type === WrappedTraderType.Whale && cards.traderType.meetsRule,
        input: "tiles",
        question: t`What kind of trader\nwere you in ${document.year}?`,
        spec: { type: "pick", optionIds: options, answerId: type },
        options: getShuffledOptions(options, seed).map(getTraderOption),
        results: {
          right: () => t`Yes indeed!`,
          wrong: () => t`Almost!\nYour trades point to:`,
        },
        view: {
          value: getTraderTypeLabel(type),
          valueSize: "medium",
          isTagless: true,
          line: isLongProof ? proof : undefined,
          comparison: isLongProof ? undefined : proof,
          visual: { type: "trader", traderType: type },
          layout: "center",
        },
        isPlain,
      };
    }
    case WrappedSlideKind.TradingAge: {
      const age = cards.tradingAge.age ?? 0;

      return {
        type: "guess",
        kind: slide.kind,
        tag: t`Trading age`,
        hasUsd: false,
        input: "slider",
        question: t`If your trading style had an age, what would it be?`,
        spec: { type: "slider", min: Math.min(18, age), max: Math.max(99, age), answer: age },
        options: [],
        results: {
          right: () => t`Exactly right!`,
          close: (guess) => t`Close! You said ${guess}.`,
          farBelow: () => t`Your trades are a lot more grown-up:`,
          farAbove: () => t`Your trades are a lot younger:`,
        },
        view: {
          value: String(age),
          comparison: getTradingAgeLine(age, isMine),
          isComparisonTag: true,
          shareLead: getAgeShareLead(age),
          layout: "valueFirst",
        },
        isPlain,
      };
    }
    case WrappedSlideKind.Tribe: {
      const { tribe, options } = cards.tribe;
      const answer = tribe ?? WrappedTribe.BlueChipper;

      return {
        type: "guess",
        kind: slide.kind,
        tag: t`Market tribe`,
        hasUsd: false,
        input: "tiles",
        question: t`What's your trading tribe?`,
        spec: { type: "pick", optionIds: options, answerId: answer },
        options: getShuffledOptions(options, seed).map(getTribeOption),
        results: {
          right: () => t`Exactly right!`,
          wrong: (guess) => t`Not this time.\nYou picked ${guess}.`,
        },
        view: {
          value: getTribeLabel(answer),
          valueSize: "medium",
          isTagless: true,
          comparison: getTribeLine(cards, isMine),
          picture: { kind: "tribe", symbols: TRIBE_SYMBOLS[answer] },
          layout: "pictureFirst",
        },
        isPlain,
      };
    }
    case WrappedSlideKind.Wish:
      return { type: "wish", kind: slide.kind, tag: t`Wish for ${document.year + 1}`, hasUsd: false };
    case WrappedSlideKind.GmxYear: {
      const { gmxYear } = document;
      const { gmxAllTime } = ctx;
      const nextYear = document.year + 1;

      return {
        type: "show",
        kind: slide.kind,
        tag: t`GMX in ${document.year}`,
        hasUsd: false,
        view: {
          value: t`Leverage\nthe world`,
          valueSize: "medium",
          line: t`Congrats on making it through a tough year. Rest up. More markets to trade in ${nextYear}.`,
          // GMX's own numbers, so they stay when the trader hides their $ amounts
          stats: gmxAllTime
            ? [
                { label: t`Users`, value: formatWrappedShortCount(gmxAllTime.users) },
                { label: t`Volume`, value: formatWrappedShortUsd(gmxAllTime.volumeUsd) },
                { label: t`Fees`, value: formatWrappedShortUsd(gmxAllTime.feesUsd) },
              ]
            : gmxYear
              ? [
                  { label: t`Traders`, value: formatWrappedCount(gmxYear.traders) },
                  { label: t`Volume`, value: formatWrappedUsd(gmxYear.volumeUsd) },
                  { label: t`Markets`, value: formatWrappedCount(gmxYear.markets) },
                ]
              : undefined,
          statsCaption: gmxAllTime ? t`All time` : undefined,
          layout: "center",
        },
      };
    }
    case WrappedSlideKind.Closing: {
      const { summary } = cards;
      const year = document.year;
      const traderType = getWrappedSummaryTraderType(cards);

      return {
        type: "closing",
        kind: slide.kind,
        tag: t`My ${year} on GMX`,
        hasUsd: true,
        traderType,
        typeName: traderType ? getTraderTypeLabel(traderType) : undefined,
        typeNote: traderType && traderType === cards.traderType.type ? getTraderTypeNote(cards) : undefined,
        stats: [
          { label: t`Volume`, value: usd(summary.volumeUsd) },
          summary.trades !== null
            ? { label: t`Trades`, value: formatWrappedCount(summary.trades) }
            : { label: t`Days active`, value: formatWrappedCount(summary.daysActive) },
        ],
      };
    }
  }
}

export function getWrappedStoryCards(ctx: Omit<WrappedCardContext, "slides">, slides: WrappedSlide[]) {
  return slides.map((slide) => getWrappedStoryCard(slide, { ...ctx, slides }));
}

export function getIsWrappedGuessAsked(card: WrappedStoryCard): card is WrappedGuessCard {
  return card.type === "guess" && !card.isPlain;
}

function getOptionLabel(card: WrappedGuessCard, id: string) {
  return card.options.find((option) => option.id === id)?.label ?? id;
}

function getAnswerLabel(card: WrappedGuessCard) {
  return card.spec.type === "slider" ? formatWrappedCount(card.spec.answer) : getOptionLabel(card, card.spec.answerId);
}

function getGuessLabel(card: WrappedGuessCard, answer: WrappedAnswer) {
  return answer.kind === "number" ? formatWrappedCount(answer.value) : getOptionLabel(card, answer.id);
}

export function getWrappedCardGrade(card: WrappedStoryCard, answer: WrappedAnswer | undefined) {
  if (!answer || !getIsWrappedGuessAsked(card)) return undefined;

  return getWrappedGrade(card.spec, answer);
}

/**
 * The result line of every answered guess. A card's own line wins; a far guess with none uses a shared one, each used
 * once in a story so no line repeats
 */
export function getWrappedResultLines(
  cards: WrappedStoryCard[],
  answers: Partial<Record<WrappedSlideKind, WrappedAnswer>>
) {
  const farWords = [t`Far off.`, t`Way off.`, t`Not even close.`];
  let farUsed = 0;
  const lines: Partial<Record<WrappedSlideKind, string>> = {};

  for (const card of cards) {
    const answer = answers[card.kind];

    if (!answer || !getIsWrappedGuessAsked(card)) continue;

    const grade: WrappedGrade = getWrappedGrade(card.spec, answer);
    const guess = getGuessLabel(card, answer);
    const isAbove = getIsWrappedGuessAbove(card.spec, answer);
    const own =
      grade === "far"
        ? (isAbove ? card.results.farAbove : card.results.farBelow) ?? card.results.far
        : card.results[grade];

    if (own) {
      lines[card.kind] = own(guess, getAnswerLabel(card));
      continue;
    }

    const word = farWords[farUsed % farWords.length];
    farUsed += 1;
    lines[card.kind] =
      answer.kind === "number" ? `${word}\n${t`You said ${guess}.`}` : `${word}\n${t`You picked ${guess}.`}`;
  }

  return lines;
}

export type WrappedGuessScore = { known: number; total: number };

/** Every asked guess counts; a close guess counts as known */
export function getWrappedGuessScore(
  cards: WrappedStoryCard[],
  answers: Partial<Record<WrappedSlideKind, WrappedAnswer>>
): WrappedGuessScore | undefined {
  const guesses = cards.filter(getIsWrappedGuessAsked);

  if (!guesses.length) return undefined;

  const known = guesses.filter((card) => {
    const answer = answers[card.kind];

    return answer !== undefined && getIsWrappedGuessKnown(getWrappedGrade(card.spec, answer));
  }).length;

  return { known, total: guesses.length };
}

// the way in and the closing card; the cards between turn through six variations of it
export const WRAPPED_STORY_BG: CardBg = { look: 0, seed: 601838 };
const WRAPPED_CARD_BGS: CardBg[] = [
  { look: 1, seed: 42 },
  { look: 2, seed: 32 },
  { look: 3, seed: 58 },
  { look: 4, seed: 2 },
  { look: 5, seed: 59 },
  { look: 6, seed: 601838 },
];

export function getWrappedCardBg(card: WrappedStoryCard | undefined, index: number): CardBg {
  if (!card || card.type === "closing") return WRAPPED_STORY_BG;

  return WRAPPED_CARD_BGS[index % WRAPPED_CARD_BGS.length];
}

/** The name a type is called by in a sentence: "A Night Owl", "An Explorer" (English only, other locales take it as is) */
export function getWrappedSharerName(type: WrappedTraderType) {
  const name = getTraderTypeLabel(type);

  return /^[AEIOU]/i.test(name) ? t`An ${name}` : t`A ${name}`;
}
