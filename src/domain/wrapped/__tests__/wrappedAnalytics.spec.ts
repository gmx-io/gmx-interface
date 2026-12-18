import { describe, expect, it } from "vitest";

import type { WrappedActionData } from "lib/userAnalytics/types";

import { getWrappedVisitData } from "../useWrappedVisitEvent";
import { WrappedPassTracker } from "../wrappedAnalytics";
import { type WrappedSlide, WrappedSlideKind } from "../wrappedStory";

const slides: WrappedSlide[] = [
  { kind: WrappedSlideKind.Volume, isGuess: false },
  { kind: WrappedSlideKind.DaysActive, isGuess: true },
  { kind: WrappedSlideKind.Wish, isGuess: false },
  { kind: WrappedSlideKind.Closing, isGuess: false },
];

function createTracker() {
  let time = 1_000_000;
  const tracker = new WrappedPassTracker(slides, "evm", () => time);

  return {
    tracker,
    wait: (seconds: number) => {
      time += seconds * 1000;
    },
  };
}

const actions = (events: (WrappedActionData | undefined)[]) => events.map((event) => event?.action);

describe("WrappedPassTracker", () => {
  it("names each card view, its mode and the story", () => {
    const { tracker } = createTracker();

    expect(tracker.viewCard(1)).toEqual([
      {
        action: "cardView",
        cardName: "Days active",
        cardIndex: 2,
        cardMode: "guess",
        isRevisit: false,
        passNumber: 1,
        cardsTotal: 4,
        population: "evm",
      },
    ]);
  });

  it("marks a card seen before in the same pass as a revisit and skips a repeated view of the same card", () => {
    const { tracker } = createTracker();

    tracker.viewCard(0);
    expect(tracker.viewCard(0)).toEqual([]);
    tracker.viewCard(1);
    expect(tracker.viewCard(0)).toMatchObject([{ cardName: "Volume and trades", isRevisit: true }]);
  });

  it("finishes once when the last card comes on screen and never bounces after it", () => {
    const { tracker, wait } = createTracker();

    tracker.viewCard(0);
    tracker.pickShareMethod(0, "x", true);
    wait(95);
    tracker.viewCard(1);
    const last = tracker.viewCard(3);

    expect(last[1]).toEqual({
      action: "wrappedFinish",
      durationSec: 95,
      cardsViewed: 3,
      sharesCount: 1,
      passNumber: 1,
      cardsTotal: 4,
      population: "evm",
    });
    tracker.viewCard(2);
    expect(actions(tracker.viewCard(3))).toEqual(["cardView"]);
    expect(tracker.leave("closeButton")).toBeUndefined();
  });

  it.each(["closeButton", "navigateAway", "tabClosed"] as const)(
    "bounces once on %s before the last card",
    (exitType) => {
      const { tracker, wait } = createTracker();

      tracker.viewCard(0);
      wait(31);
      tracker.viewCard(1);

      expect(tracker.leave(exitType)).toEqual({
        action: "wrappedBounce",
        lastCardName: "Days active",
        lastCardIndex: 2,
        exitType,
        durationSec: 31,
        cardsViewed: 2,
        sharesCount: 0,
        passNumber: 1,
        cardsTotal: 4,
        population: "evm",
      });
      expect(tracker.leave("navigateAway")).toBeUndefined();
      expect(tracker.viewCard(2)).toEqual([]);
    }
  );

  it("sends no bounce before the first card", () => {
    expect(createTracker().tracker.leave("closeButton")).toBeUndefined();
  });

  it("counts passes: replay carries the ended pass, the next views the new one", () => {
    const { tracker, wait } = createTracker();

    tracker.viewCard(0);
    tracker.viewCard(3);
    wait(10);

    expect(tracker.replay()).toEqual({
      action: "replayClick",
      cardName: "Closing card",
      passNumber: 1,
      cardsTotal: 4,
      population: "evm",
    });
    expect(tracker.viewCard(0)).toMatchObject([{ isRevisit: false, passNumber: 2 }]);
    wait(20);
    expect(tracker.leave("closeButton")).toMatchObject({ passNumber: 2, durationSec: 20, cardsViewed: 1 });
  });

  it("starts a new pass on the same card when the page comes back after its tab-close bounce", () => {
    const { tracker } = createTracker();

    tracker.viewCard(0);
    tracker.viewCard(1);
    expect(tracker.restore()).toEqual([]);
    tracker.leave("tabClosed");

    expect(tracker.restore()).toMatchObject([{ action: "cardView", cardIndex: 2, isRevisit: false, passNumber: 2 }]);
    expect(actions(tracker.viewCard(3))).toEqual(["cardView", "wrappedFinish"]);
  });

  it("counts shares per pass", () => {
    const { tracker } = createTracker();

    tracker.viewCard(0);
    expect(tracker.clickShare(0)).toMatchObject({ action: "shareClick", cardName: "Volume and trades", cardIndex: 1 });
    expect(tracker.pickShareMethod(0, "copyLink", false)).toMatchObject({
      action: "shareMethodClick",
      shareMethod: "copyLink",
      hasReferralCode: false,
    });
    tracker.pickShareMethod(0, "telegram", false);
    expect(tracker.leave("tabClosed")).toMatchObject({ sharesCount: 2 });

    tracker.replay();
    tracker.viewCard(0);
    tracker.pickShareMethod(0, "x", false);
    expect(tracker.leave("closeButton")).toMatchObject({ passNumber: 2, sharesCount: 1 });
  });
});

describe("getWrappedVisitData", () => {
  it("reads a visit from a Wrapped link", () => {
    expect(
      getWrappedVisitData({ pathname: "/wrapped", search: "?ref=CODE&utm_source=wrapped2026&card=closing" })
    ).toEqual({ action: "visitFromWrapped", hasReferralCode: true, landingPage: "wrapped" });
    expect(getWrappedVisitData({ pathname: "/", search: "?utm_source=wrapped2026" })).toMatchObject({
      hasReferralCode: false,
      landingPage: "home",
    });
  });

  it("ignores other visits", () => {
    expect(getWrappedVisitData({ pathname: "/wrapped", search: "?ref=CODE" })).toBeUndefined();
    expect(getWrappedVisitData({ pathname: "/trade", search: "?utm_source=twitter" })).toBeUndefined();
  });
});
