import type { WrappedCards, WrappedDocument } from "./types";
import { getWrappedLongShortPercents } from "./wrappedFormat";

export enum WrappedSlideKind {
  Volume = "volume",
  DaysActive = "daysActive",
  Heatmap = "heatmap",
  Streak = "streak",
  WinRate = "winRate",
  LongShort = "longShort",
  Funding = "funding",
  MarketBalancer = "marketBalancer",
  Toolkit = "toolkit",
  ReferralSavings = "referralSavings",
  VolumeRank = "volumeRank",
  GmxShare = "gmxShare",
  TraderType = "traderType",
  TradingAge = "tradingAge",
  Tribe = "tribe",
  Wish = "wish",
  GmxYear = "gmxYear",
  Closing = "closing",
}

export const WRAPPED_YEAR = 2026;

export type WrappedSlide = { kind: WrappedSlideKind; isGuess: boolean };

// ECO-70: at most 5 guesses in a story and never more than 2 in a row; any other guess card is shown plain
export const MAX_WRAPPED_GUESSES = 5;
export const MAX_WRAPPED_GUESSES_IN_A_ROW = 2;

export const MAX_WRAPPED_WISH_LENGTH = 1000;

type DataSlideKind = Exclude<
  WrappedSlideKind,
  WrappedSlideKind.Wish | WrappedSlideKind.GmxYear | WrappedSlideKind.Closing
>;

// The design dropped card 12 (rank by days active, markets or streak), so otherRank has no slide
const SLIDE_ORDER: DataSlideKind[] = [
  WrappedSlideKind.Volume,
  WrappedSlideKind.DaysActive,
  WrappedSlideKind.Heatmap,
  WrappedSlideKind.Streak,
  WrappedSlideKind.WinRate,
  WrappedSlideKind.LongShort,
  WrappedSlideKind.Funding,
  WrappedSlideKind.MarketBalancer,
  WrappedSlideKind.Toolkit,
  WrappedSlideKind.ReferralSavings,
  WrappedSlideKind.VolumeRank,
  WrappedSlideKind.GmxShare,
  WrappedSlideKind.TraderType,
  WrappedSlideKind.TradingAge,
  WrappedSlideKind.Tribe,
];

// The design's pick of the most fun guesses, asked first while the limits allow
const GUESS_PRIORITY: DataSlideKind[] = [
  WrappedSlideKind.TraderType,
  WrappedSlideKind.Tribe,
  WrappedSlideKind.DaysActive,
  WrappedSlideKind.WinRate,
  WrappedSlideKind.LongShort,
  WrappedSlideKind.TradingAge,
  WrappedSlideKind.Toolkit,
];

function getIsSlideShown(kind: DataSlideKind, cards: WrappedCards) {
  switch (kind) {
    case WrappedSlideKind.TradingAge:
      return cards.tradingAge.show && cards.tradingAge.age !== null;
    // the card's copy only fits funding earned; a paid-funding card from the API stays hidden
    case WrappedSlideKind.Funding:
      return cards.funding.show && cards.funding.isEarned === true && cards.funding.netUsd !== null;
    case WrappedSlideKind.MarketBalancer:
      return (
        cards.marketBalancer.show && cards.marketBalancer.trades !== null && cards.marketBalancer.earnedUsd !== null
      );
    case WrappedSlideKind.ReferralSavings:
      return cards.referralSavings.show && cards.referralSavings.savedUsd !== null;
    case WrappedSlideKind.VolumeRank:
      return cards.volumeRank.show && cards.volumeRank.topBps !== null;
    case WrappedSlideKind.GmxShare:
      return cards.gmxShare.show && cards.gmxShare.month !== null && cards.gmxShare.shareBps !== null;
    case WrappedSlideKind.Toolkit:
      return cards.toolkit.show && cards.toolkit.tool !== null;
    case WrappedSlideKind.Tribe:
      return cards.tribe.show && cards.tribe.tribe !== null;
    case WrappedSlideKind.WinRate:
      return cards.winRate.show && cards.winRate.winRateBps !== null;
    case WrappedSlideKind.LongShort:
      return cards.longShort.show && cards.longShort.longShareBps !== null;
    default:
      return cards[kind].show;
  }
}

// Funding has no guess: the document shows only funding earned, so its answer is known before asking
function getCanGuess(kind: DataSlideKind, cards: WrappedCards) {
  switch (kind) {
    case WrappedSlideKind.DaysActive:
    case WrappedSlideKind.TradingAge:
      return true;
    case WrappedSlideKind.WinRate:
      return getWinRateOptionIndex(cards.winRate) !== undefined;
    case WrappedSlideKind.LongShort:
      // a book that reads 50% / 50% has no side to guess, even when the raw share leans a few bps
      return (
        cards.longShort.isGuess &&
        cards.longShort.longShareBps !== null &&
        getWrappedLongShortPercents(cards.longShort.longShareBps).long !== 50
      );
    case WrappedSlideKind.Toolkit:
      return cards.toolkit.options.length > 1;
    case WrappedSlideKind.TraderType:
      return cards.traderType.options.length > 1;
    case WrappedSlideKind.Tribe:
      return cards.tribe.options.length > 1;
    default:
      return false;
  }
}

function getLongestGuessRun(order: DataSlideKind[], guesses: Set<DataSlideKind>) {
  let longest = 0;
  let run = 0;

  for (const kind of order) {
    run = guesses.has(kind) ? run + 1 : 0;
    longest = Math.max(longest, run);
  }

  return longest;
}

export function getWrappedSlides(document: Pick<WrappedDocument, "cards" | "gmxYear">): WrappedSlide[] {
  const { cards } = document;

  if (!cards) {
    return [];
  }

  const order = SLIDE_ORDER.filter((kind) => getIsSlideShown(kind, cards));
  const guesses = new Set<DataSlideKind>();

  for (const kind of GUESS_PRIORITY) {
    if (guesses.size === MAX_WRAPPED_GUESSES) break;
    if (!order.includes(kind) || !getCanGuess(kind, cards)) continue;

    guesses.add(kind);

    if (getLongestGuessRun(order, guesses) > MAX_WRAPPED_GUESSES_IN_A_ROW) {
      guesses.delete(kind);
    }
  }

  const slides: WrappedSlide[] = order.map((kind) => ({ kind, isGuess: guesses.has(kind) }));

  // the wish and GMX's own year need no data of the wallet, so they come only with a story of at least one card
  if (slides.length > 0) {
    slides.push({ kind: WrappedSlideKind.Wish, isGuess: false });

    if (document.gmxYear?.show) {
      slides.push({ kind: WrappedSlideKind.GmxYear, isGuess: false });
    }
  }

  if (cards.summary.show) {
    slides.push({ kind: WrappedSlideKind.Closing, isGuess: false });
  }

  return slides;
}

/** Without cards the page has only its "no trades" view to show */
export function getHasWrappedCards(document: WrappedDocument) {
  return document.isTrader && getWrappedSlides(document).length > 0;
}

/** The option of card 5 the win rate falls in: the last lower bound it reaches */
export function getWinRateOptionIndex(winRate: WrappedCards["winRate"]): number | undefined {
  const { winRateBps, guessOptionsBps } = winRate;

  if (winRateBps === null) {
    return undefined;
  }

  const index = guessOptionsBps.reduce((found, bps, i) => (winRateBps >= bps ? i : found), -1);

  return index === -1 ? undefined : index;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function parseUtcDay(day: string) {
  return Date.parse(`${day}T00:00:00Z`);
}

/** The days in the document's window, the top of the days-active slider */
export function getWrappedWindowDays(document: Pick<WrappedDocument, "from" | "dataThrough">) {
  return Math.max(1, Math.round((parseUtcDay(document.dataThrough) - parseUtcDay(document.from)) / DAY_MS) + 1);
}

export const WRAPPED_HEATMAP_ACTIVE = 1;
export const WRAPPED_HEATMAP_IDLE = 0;
export const WRAPPED_HEATMAP_AFTER_DATA = -1;

/** One value per day of the year from 1 January: active, idle, or after the document's last day */
export function getWrappedHeatmapDays(year: number, activeDays: string[], dataThrough: string): number[] {
  const active = new Set(activeDays);
  const lastDay = parseUtcDay(dataThrough);
  const days: number[] = [];

  for (let time = Date.UTC(year, 0, 1); time < Date.UTC(year + 1, 0, 1); time += DAY_MS) {
    const day = new Date(time).toISOString().slice(0, 10);

    if (time > lastDay) {
      days.push(WRAPPED_HEATMAP_AFTER_DATA);
    } else {
      days.push(active.has(day) ? WRAPPED_HEATMAP_ACTIVE : WRAPPED_HEATMAP_IDLE);
    }
  }

  return days;
}

function hashSeed(seed: string) {
  let hash = 2166136261;

  for (let i = 0; i < seed.length; i++) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  }

  return hash >>> 0;
}

/**
 * The API lists a guess's answer first. The options are shuffled with a seed, so the order is the same each time the
 * wallet watches its story
 */
export function getShuffledOptions<T>(options: readonly T[], seed: string): T[] {
  const shuffled = [...options];
  let state = hashSeed(seed) || 1;

  for (let i = shuffled.length - 1; i > 0; i--) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const j = (state >>> 0) % (i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  return shuffled;
}
