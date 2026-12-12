import { t } from "@lingui/macro";

import type { WrappedDocument } from "./types";
import { getToolLabel, getTraderTypeLabel, getTribeLabel } from "./wrappedLabels";
import {
  getShuffledOptions,
  getSliderGuessResult,
  getWinRateOptionIndex,
  getWrappedWindowDays,
  WrappedSlideKind,
} from "./wrappedStory";

export type WrappedGuessOption = { id: string; label: string };

export type WrappedGuess =
  | { type: "slider"; question: string; min: number; max: number; initial: number; answer: number }
  | { type: "options"; question: string; options: WrappedGuessOption[]; answerId: string };

export type WrappedGuessPick = number | string;

const TRADING_AGE_MIN = 18;
const TRADING_AGE_MAX = 80;

function formatBpsRange(fromBps: number, toBps: number | undefined) {
  const from = Math.round(fromBps / 100);

  // the upper bound belongs to the next option, and the reveal floors the win rate, so 69.5% reads 69% in "60–69%"
  return toBps === undefined ? t`${from}% or more` : `${from}–${Math.round(toBps / 100) - 1}%`;
}

export function getWrappedGuess(kind: WrappedSlideKind, document: WrappedDocument): WrappedGuess | undefined {
  const cards = document.cards;

  if (!cards) {
    return undefined;
  }

  const seed = `${document.address}:${kind}`;

  switch (kind) {
    case WrappedSlideKind.DaysActive: {
      const max = getWrappedWindowDays(document);

      return {
        type: "slider",
        question: t`How many days did you trade?`,
        min: 1,
        max,
        initial: Math.ceil(max / 2),
        answer: cards.daysActive.days,
      };
    }
    case WrappedSlideKind.TradingAge:
      return {
        type: "slider",
        question: t`How old do you trade?`,
        min: TRADING_AGE_MIN,
        max: TRADING_AGE_MAX,
        initial: Math.round((TRADING_AGE_MIN + TRADING_AGE_MAX) / 2),
        answer: cards.tradingAge.age ?? 0,
      };
    case WrappedSlideKind.WinRate: {
      const { guessOptionsBps } = cards.winRate;
      const answerIndex = getWinRateOptionIndex(cards.winRate);

      return {
        type: "options",
        question: t`What share of your trades closed green?`,
        // ranges keep their natural order: shuffled they would read as a puzzle
        options: guessOptionsBps.map((bps, i) => ({
          id: String(i),
          label: formatBpsRange(bps, guessOptionsBps[i + 1]),
        })),
        answerId: String(answerIndex),
      };
    }
    case WrappedSlideKind.LongShort:
      return {
        type: "options",
        question: t`Bull or bear?`,
        options: [
          { id: "bull", label: t`Bull` },
          { id: "bear", label: t`Bear` },
        ],
        answerId: (cards.longShort.longShareBps ?? 0) > 5000 ? "bull" : "bear",
      };
    case WrappedSlideKind.Toolkit:
      return {
        type: "options",
        question: t`Your go-to tool?`,
        options: getShuffledOptions(cards.toolkit.options, seed).map((tool) => ({
          id: tool,
          label: getToolLabel(tool),
        })),
        answerId: cards.toolkit.tool ?? "",
      };
    case WrappedSlideKind.TraderType:
      return {
        type: "options",
        question: t`Which trader are you?`,
        options: getShuffledOptions(cards.traderType.options, seed).map((type) => ({
          id: type,
          label: getTraderTypeLabel(type),
        })),
        answerId: cards.traderType.type,
      };
    case WrappedSlideKind.Tribe:
      return {
        type: "options",
        question: t`Which tribe are you?`,
        options: getShuffledOptions(cards.tribe.options, seed).map((tribe) => ({
          id: tribe,
          label: getTribeLabel(tribe),
        })),
        answerId: cards.tribe.tribe ?? "",
      };
    default:
      return undefined;
  }
}

/** A close slider guess counts as known in the guess score */
export function getIsGuessCorrect(guess: WrappedGuess, pick: WrappedGuessPick) {
  if (guess.type === "slider") {
    return getSliderGuessResult(Number(pick), guess.answer) !== "far";
  }

  return pick === guess.answerId;
}

export function getGuessReaction(kind: WrappedSlideKind, guess: WrappedGuess, pick: WrappedGuessPick) {
  if (guess.type === "slider") {
    const result = getSliderGuessResult(Number(pick), guess.answer);

    if (result === "exact") {
      return t`Exactly right!`;
    }

    return result === "close" ? t`Close! You said ${pick}.` : t`Far off. You said ${pick}.`;
  }

  if (pick === guess.answerId) {
    return t`Exactly right!`;
  }

  const pickedLabel = guess.options.find((option) => option.id === pick)?.label ?? "";

  return kind === WrappedSlideKind.LongShort
    ? t`Other way round. You picked ${pickedLabel}.`
    : t`Not quite. You picked ${pickedLabel}.`;
}
