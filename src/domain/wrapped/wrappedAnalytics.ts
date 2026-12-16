import { userAnalytics } from "lib/userAnalytics";
import type {
  WrappedActionData,
  WrappedActionEvent,
  WrappedExitType,
  WrappedPopulation,
  WrappedShareMethod,
  WrappedStoryEventProps,
} from "lib/userAnalytics/types";

import { type WrappedSlide, WrappedSlideKind } from "./wrappedStory";

// fixed English names from the analytics spec: the same in every language and when a card's copy changes
const CARD_NAMES: Record<WrappedSlideKind, string> = {
  [WrappedSlideKind.Volume]: "Volume and trades",
  [WrappedSlideKind.DaysActive]: "Days active",
  [WrappedSlideKind.Heatmap]: "Trading heatmap",
  [WrappedSlideKind.Streak]: "Longest streak",
  [WrappedSlideKind.WinRate]: "Win rate",
  [WrappedSlideKind.LongShort]: "Long vs short",
  [WrappedSlideKind.Funding]: "Funding",
  [WrappedSlideKind.MarketBalancer]: "Market balancer",
  [WrappedSlideKind.Toolkit]: "Toolkit",
  [WrappedSlideKind.ReferralSavings]: "Referral savings",
  [WrappedSlideKind.VolumeRank]: "Rank by volume",
  [WrappedSlideKind.GmxShare]: "Share of GMX",
  [WrappedSlideKind.TraderType]: "Trader type",
  [WrappedSlideKind.TradingAge]: "Trading age",
  [WrappedSlideKind.Tribe]: "Market tribe",
  [WrappedSlideKind.Wish]: "Wish for 2027",
  [WrappedSlideKind.GmxYear]: "GMX year",
  [WrappedSlideKind.Closing]: "Closing card",
};

const NON_TRADER_CARD_NAME = "Non-trader page";

export function sendWrappedAction(
  data: WrappedActionData | undefined,
  options: { instantSend?: boolean; keepalive?: boolean } = {}
) {
  if (!data) return;

  // a blocked analytics request must not surface as an unhandled rejection
  userAnalytics.pushEvent<WrappedActionEvent>({ event: "wrapped2026Action", data }, options).catch(() => undefined);
}

export function getWrappedCardName(kind: WrappedSlideKind) {
  return CARD_NAMES[kind];
}

/** The page a wallet with no trades sees counts as a story of one card */
export function getWrappedNonTraderViewData(population: WrappedPopulation): WrappedActionData {
  return {
    action: "cardView",
    cardName: NON_TRADER_CARD_NAME,
    cardIndex: 1,
    cardMode: "show",
    isRevisit: false,
    passNumber: 1,
    cardsTotal: 1,
    population,
  };
}

/**
 * Follows one opening of a story: a pass runs from the first card (or a replay) to the last card, or to the exit
 * before it. A pass ends with one wrappedFinish or one wrappedBounce, never both
 */
export class WrappedPassTracker {
  private passNumber = 0;
  private startedAt = 0;
  private seen = new Set<number>();
  private currentIndex: number | undefined;
  private sharesCount = 0;
  private isFinished = false;
  private isBounced = false;

  constructor(
    private readonly slides: WrappedSlide[],
    private readonly population: WrappedPopulation,
    private readonly now: () => number = Date.now
  ) {}

  private getStoryProps(): WrappedStoryEventProps {
    return { passNumber: this.passNumber, cardsTotal: this.slides.length, population: this.population };
  }

  private getDurationSec() {
    return Math.round((this.now() - this.startedAt) / 1000);
  }

  private startPass() {
    this.passNumber += 1;
    this.startedAt = this.now();
    this.seen = new Set();
    this.currentIndex = undefined;
    this.sharesCount = 0;
    this.isFinished = false;
    this.isBounced = false;
  }

  private getCard(index: number) {
    const slide = this.slides[index];

    return slide ? { cardName: getWrappedCardName(slide.kind), cardIndex: index + 1 } : undefined;
  }

  /** A card came on screen; the same card again with no move in between is not a new view */
  viewCard(index: number): WrappedActionData[] {
    const slide = this.slides[index];

    if (!slide || this.isBounced || index === this.currentIndex) return [];
    if (this.passNumber === 0) this.startPass();

    const isRevisit = this.seen.has(index);
    this.seen.add(index);
    this.currentIndex = index;

    const events: WrappedActionData[] = [
      {
        action: "cardView",
        cardName: getWrappedCardName(slide.kind),
        cardIndex: index + 1,
        cardMode: slide.isGuess ? "guess" : "show",
        isRevisit,
        ...this.getStoryProps(),
      },
    ];

    if (index === this.slides.length - 1 && !this.isFinished) {
      this.isFinished = true;
      events.push({
        action: "wrappedFinish",
        durationSec: this.getDurationSec(),
        cardsViewed: this.seen.size,
        sharesCount: this.sharesCount,
        ...this.getStoryProps(),
      });
    }

    return events;
  }

  clickShare(index: number): WrappedActionData | undefined {
    const card = this.getCard(index);

    return card && { action: "shareClick", ...card, ...this.getStoryProps() };
  }

  pickShareMethod(
    index: number,
    shareMethod: WrappedShareMethod,
    hasReferralCode: boolean
  ): WrappedActionData | undefined {
    const card = this.getCard(index);

    if (!card) return undefined;

    this.sharesCount += 1;

    return { action: "shareMethodClick", ...card, shareMethod, hasReferralCode, ...this.getStoryProps() };
  }

  /** The story is left: a bounce unless the pass already reached its last card or never started */
  leave(exitType: WrappedExitType): WrappedActionData | undefined {
    const card = this.currentIndex === undefined ? undefined : this.getCard(this.currentIndex);

    if (!card || this.isFinished || this.isBounced) return undefined;

    this.isBounced = true;

    return {
      action: "wrappedBounce",
      lastCardName: card.cardName,
      lastCardIndex: card.cardIndex,
      exitType,
      durationSec: this.getDurationSec(),
      cardsViewed: this.seen.size,
      sharesCount: this.sharesCount,
      ...this.getStoryProps(),
    };
  }

  /**
   * The page came back from the back-forward cache after its pagehide bounce: the user is on the same card again, so a
   * new pass starts there
   */
  restore(): WrappedActionData[] {
    const index = this.currentIndex;

    if (!this.isBounced || index === undefined) return [];

    this.startPass();

    return this.viewCard(index);
  }

  /** Replay ends this pass; the events after it carry the next pass number */
  replay(): WrappedActionData | undefined {
    const card = this.currentIndex === undefined ? undefined : this.getCard(this.currentIndex);
    const event: WrappedActionData | undefined = card && {
      action: "replayClick",
      cardName: card.cardName,
      ...this.getStoryProps(),
    };

    this.startPass();

    return event;
  }
}
