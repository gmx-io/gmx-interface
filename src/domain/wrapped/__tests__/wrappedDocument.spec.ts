import { describe, expect, it } from "vitest";

import type { WrappedCards, WrappedDocument } from "../types";
import { parseWrappedDocument } from "../wrappedDocument";
import { getWrappedSlides } from "../wrappedStory";
import sample from "./wrappedSample.json";

const document = sample as WrappedDocument;
const cards = document.cards!;

// keys of a newer document version, as they come over the wire
function parseWithCards(patch: Record<string, unknown>) {
  return parseWrappedDocument(JSON.parse(JSON.stringify({ ...document, cards: { ...cards, ...patch } })));
}

describe("parseWrappedDocument", () => {
  it("leaves out guess options this build doesn't know, prototype keys among them", () => {
    const parsed = parseWithCards({
      tribe: { ...cards.tribe, options: ["blueChipper", "futureTribe", "constructor", "ethMaxi"] },
      traderType: { ...cards.traderType, options: [cards.traderType.type, "futureType", "toString"] },
      toolkit: {
        ...cards.toolkit,
        options: [cards.toolkit.tool, "futureTool"],
        orders: { ...cards.toolkit.orders, futureTool: 9 },
      },
    });
    const parsedCards = parsed.cards as WrappedCards;

    expect(parsedCards.tribe.options).toEqual(["blueChipper", "ethMaxi"]);
    expect(parsedCards.traderType.options).toEqual([cards.traderType.type]);
    expect(parsedCards.toolkit.options).toEqual([cards.toolkit.tool]);
  });

  it("hides a card whose answer this build doesn't know and drops a closing rank it can't name", () => {
    const parsed = parseWithCards({
      tribe: { ...cards.tribe, tribe: "futureTribe", options: ["futureTribe", "ethMaxi", "btcMaxi"] },
      traderType: { ...cards.traderType, type: "futureType" },
      toolkit: { ...cards.toolkit, tool: "futureTool" },
      summary: { ...cards.summary, topRank: { by: "futureRank", topBps: 100 } },
    });
    const kinds = (doc: WrappedDocument) => getWrappedSlides(doc).map((slide) => slide.kind);

    expect(kinds(parsed).filter((kind) => ["tribe", "traderType", "toolkit"].includes(kind))).toEqual([]);
    expect((parsed.cards as WrappedCards).summary.topRank).toBeNull();
    expect(kinds(document)).toEqual(expect.arrayContaining(["tribe", "traderType", "toolkit"]));
  });
});
