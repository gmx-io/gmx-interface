import {
  WrappedOrderTool,
  WrappedOtherRankKey,
  WrappedTraderType,
  WrappedTribe,
  type WrappedCards,
  type WrappedDocument,
} from "./types";

function getIsKnownKey(known: Record<string, string>, key: string) {
  return Object.values(known).includes(key);
}

export function getIsKnownWrappedTraderType(type: string): type is WrappedTraderType {
  return getIsKnownKey(WrappedTraderType, type);
}

/**
 * A newer document version may bring a tribe, trader type, order tool or rank this build has no copy or icons for. Such
 * a guess option is left out and a card whose answer it is is hidden, so the rest of the story still plays.
 * The closing card's trader type is checked where it is shown, as the closing card has no other fallback
 */
function getCardsWithKnownKeys(cards: WrappedCards): WrappedCards {
  const { toolkit, traderType, tribe, otherRank, summary } = cards;
  const isKnownRank = (by: string) => by === "volume" || getIsKnownKey(WrappedOtherRankKey, by);

  return {
    ...cards,
    toolkit: {
      ...toolkit,
      show: toolkit.show && (toolkit.tool === null || getIsKnownKey(WrappedOrderTool, toolkit.tool)),
      options: toolkit.options.filter((tool) => getIsKnownKey(WrappedOrderTool, tool)),
    },
    traderType: {
      ...traderType,
      show: traderType.show && getIsKnownWrappedTraderType(traderType.type),
      options: traderType.options.filter(getIsKnownWrappedTraderType),
    },
    tribe: {
      ...tribe,
      show: tribe.show && (tribe.tribe === null || getIsKnownKey(WrappedTribe, tribe.tribe)),
      options: tribe.options.filter((option) => getIsKnownKey(WrappedTribe, option)),
    },
    otherRank: { ...otherRank, show: otherRank.show && (otherRank.by === null || isKnownRank(otherRank.by)) },
    summary: { ...summary, topRank: summary.topRank && isKnownRank(summary.topRank.by) ? summary.topRank : null },
  };
}

export function parseWrappedDocument(json: unknown): WrappedDocument {
  const document = json as Partial<WrappedDocument> | null;

  if (
    !document ||
    typeof document.isTrader !== "boolean" ||
    typeof document.dataThrough !== "string" ||
    (document.isTrader && (typeof document.cards !== "object" || document.cards === null))
  ) {
    throw new Error("Unexpected Wrapped document");
  }

  const { cards } = document as WrappedDocument;

  return { ...(document as WrappedDocument), cards: cards ? getCardsWithKnownKeys(cards) : cards };
}
