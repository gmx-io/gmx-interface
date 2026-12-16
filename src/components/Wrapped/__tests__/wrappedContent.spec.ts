import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import sample from "domain/wrapped/__tests__/wrappedSample.json";
import { WrappedTribe, type WrappedDocument } from "domain/wrapped/types";
import { getWrappedSlides, WrappedSlideKind } from "domain/wrapped/wrappedStory";

import { createWrappedUsdFormatter, getWrappedSlideContent } from "../wrappedContent";

const document = sample as WrappedDocument;
const cards = document.cards!;

describe("getWrappedSlideContent", () => {
  beforeAll(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  it("shows no dollar amount on any card when amounts are hidden", () => {
    const formatUsd = createWrappedUsdFormatter(true);
    const text = getWrappedSlides(cards)
      .map((slide) => JSON.stringify(getWrappedSlideContent(slide.kind, { document, cards, formatUsd })))
      .join(" ");

    expect(text).toContain("$••••");
    expect(text).not.toMatch(/\$\s?\d/);
  });

  it("gives the daily trade rate with one decimal under 10 a day", () => {
    const content = getWrappedSlideContent(WrappedSlideKind.Volume, {
      document,
      cards,
      formatUsd: createWrappedUsdFormatter(false),
    });

    expect(content.caption).toBe("1,284 trades, about 3.5 a day");
  });

  it("names the Blue Chipper and its BTC and ETH share", () => {
    const content = getWrappedSlideContent(WrappedSlideKind.Tribe, {
      document,
      cards: { ...cards, tribe: { ...cards.tribe, tribe: WrappedTribe.BlueChipper, shareBps: 8100 } },
      formatUsd: createWrappedUsdFormatter(false),
    });

    expect(content).toMatchObject({ value: "Blue Chipper", caption: "81% of your volume was BTC and ETH" });
  });
});
