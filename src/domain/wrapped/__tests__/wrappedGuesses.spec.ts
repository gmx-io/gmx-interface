import { describe, expect, it } from "vitest";

import type { WrappedDocument } from "../types";
import { getIsGuessCorrect, getWrappedGuess } from "../wrappedGuesses";
import { WrappedSlideKind } from "../wrappedStory";
import sample from "./wrappedSample.json";

const document = sample as WrappedDocument;
const cards = document.cards!;

function withLongShare(longShareBps: number): WrappedDocument {
  return { ...document, cards: { ...cards, longShort: { ...cards.longShort, longShareBps } } };
}

describe("getWrappedGuess", () => {
  it("answers bull above a 50% long share and bear below", () => {
    expect(getWrappedGuess(WrappedSlideKind.LongShort, withLongShare(5001))).toMatchObject({ answerId: "bull" });
    expect(getWrappedGuess(WrappedSlideKind.LongShort, withLongShare(4999))).toMatchObject({ answerId: "bear" });
  });

  it("doesn't always list the answer first", () => {
    const kinds = [WrappedSlideKind.Toolkit, WrappedSlideKind.TraderType, WrappedSlideKind.Tribe];
    const answerPositions = kinds.map((kind) => {
      const guess = getWrappedGuess(kind, document);

      return guess?.type === "options" ? guess.options.findIndex((option) => option.id === guess.answerId) : -1;
    });

    expect(answerPositions.every((position) => position >= 0)).toBe(true);
    expect(answerPositions.some((position) => position > 0)).toBe(true);
  });
});

describe("getIsGuessCorrect", () => {
  it("counts a close days guess as known and a far one as wrong", () => {
    const guess = getWrappedGuess(WrappedSlideKind.DaysActive, document)!;

    expect(getIsGuessCorrect(guess, cards.daysActive.days + 5)).toBe(true);
    expect(getIsGuessCorrect(guess, cards.daysActive.days + 40)).toBe(false);
  });
});
