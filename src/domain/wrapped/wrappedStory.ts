import type { WrappedCards, WrappedDocument } from "./types";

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
  OtherRank = "otherRank",
  GmxShare = "gmxShare",
  TraderType = "traderType",
  TradingAge = "tradingAge",
  Tribe = "tribe",
  Wish = "wish",
  Closing = "closing",
}

export const WRAPPED_YEAR = 2026;

export type WrappedSlide = { kind: WrappedSlideKind; isGuess: boolean };

// ECO-70: at most 5 guesses in a story and never more than 2 in a row; any other guess card is shown plain
export const MAX_WRAPPED_GUESSES = 5;
export const MAX_WRAPPED_GUESSES_IN_A_ROW = 2;

export const MAX_WRAPPED_WISH_LENGTH = 1000;

const SLIDE_ORDER: Exclude<WrappedSlideKind, WrappedSlideKind.Wish | WrappedSlideKind.Closing>[] = [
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
  WrappedSlideKind.OtherRank,
  WrappedSlideKind.GmxShare,
  WrappedSlideKind.TraderType,
  WrappedSlideKind.TradingAge,
  WrappedSlideKind.Tribe,
];

function getIsSlideShown(kind: (typeof SLIDE_ORDER)[number], cards: WrappedCards) {
  if (kind === WrappedSlideKind.TradingAge) {
    return cards.tradingAge.show && cards.tradingAge.age !== null;
  }

  // the card's copy only fits funding earned; a paid-funding card from the API stays hidden
  if (kind === WrappedSlideKind.Funding) {
    return cards.funding.show && cards.funding.isEarned === true;
  }

  return cards[kind].show;
}

// Funding has no guess: the document shows only funding earned, so its answer is known before asking
function getCanGuess(kind: WrappedSlideKind, cards: WrappedCards) {
  switch (kind) {
    case WrappedSlideKind.DaysActive:
    case WrappedSlideKind.TradingAge:
      return true;
    case WrappedSlideKind.WinRate:
      return getWinRateOptionIndex(cards.winRate) !== undefined;
    case WrappedSlideKind.LongShort:
      return cards.longShort.isGuess && cards.longShort.longShareBps !== null && cards.longShort.longShareBps !== 5000;
    case WrappedSlideKind.Toolkit:
      return cards.toolkit.tool !== null && cards.toolkit.options.length > 1;
    case WrappedSlideKind.TraderType:
      return cards.traderType.options.length > 1;
    case WrappedSlideKind.Tribe:
      return cards.tribe.tribe !== null && cards.tribe.options.length > 1;
    default:
      return false;
  }
}

export function getWrappedSlides(cards: WrappedCards): WrappedSlide[] {
  const slides: WrappedSlide[] = [];
  let guesses = 0;
  let guessesInARow = 0;

  for (const kind of SLIDE_ORDER) {
    if (!getIsSlideShown(kind, cards)) {
      continue;
    }

    const isGuess =
      getCanGuess(kind, cards) && guesses < MAX_WRAPPED_GUESSES && guessesInARow < MAX_WRAPPED_GUESSES_IN_A_ROW;

    slides.push({ kind, isGuess });
    guesses += isGuess ? 1 : 0;
    guessesInARow = isGuess ? guessesInARow + 1 : 0;
  }

  // the wish needs no data, so it comes only with a story of at least one card
  if (slides.length > 0) {
    slides.push({ kind: WrappedSlideKind.Wish, isGuess: false });
  }

  if (cards.summary.show) {
    slides.push({ kind: WrappedSlideKind.Closing, isGuess: false });
  }

  return slides;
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

export type WrappedSliderResult = "exact" | "close" | "far";

// "Close" is within 15% of the answer, and at least 2 either way so small answers are not exact-only
export function getSliderGuessResult(guess: number, answer: number): WrappedSliderResult {
  const distance = Math.abs(guess - answer);

  if (distance === 0) {
    return "exact";
  }

  return distance <= Math.max(2, Math.round(answer * 0.15)) ? "close" : "far";
}

const DAY_MS = 24 * 60 * 60 * 1000;

function parseUtcDay(day: string) {
  return Date.parse(`${day}T00:00:00Z`);
}

/** The days in the document's window, the top of the days-active slider */
export function getWrappedWindowDays(document: Pick<WrappedDocument, "from" | "dataThrough">) {
  return Math.max(1, Math.round((parseUtcDay(document.dataThrough) - parseUtcDay(document.from)) / DAY_MS) + 1);
}

export type WrappedHeatmapMonth = {
  /** 0-based month */
  month: number;
  /** a week per row from Monday; null pads the days of other months */
  cells: ({ day: string; isActive: boolean } | null)[];
};

export function getWrappedHeatmapMonths(year: number, activeDays: string[]): WrappedHeatmapMonth[] {
  const active = new Set(activeDays);

  return Array.from({ length: 12 }, (_, month) => {
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const leadingBlanks = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
    const cells: WrappedHeatmapMonth["cells"] = Array.from({ length: leadingBlanks }, () => null);

    for (let date = 1; date <= daysInMonth; date++) {
      const day = `${year}-${String(month + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
      cells.push({ day, isActive: active.has(day) });
    }

    return { month, cells };
  });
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
