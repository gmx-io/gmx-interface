import { describe, expect, it } from "vitest";

import { getShareURL } from "lib/shareImage";

import { WrappedTraderType } from "../types";
import {
  formatWrappedShareScore,
  getIsWrappedSharedLink,
  getWrappedShareLinkParams,
  getWrappedSharePost,
  getWrappedSuggestedCode,
  parseWrappedSharedLink,
  parseWrappedShareScore,
} from "../wrappedShareLink";
import { WrappedSlideKind } from "../wrappedStory";

describe("parseWrappedShareScore", () => {
  it.each([
    ["3-5", { known: 3, total: 5 }],
    ["0-1", { known: 0, total: 1 }],
    ["5-5", { known: 5, total: 5 }],
  ])("reads %s", (value, expected) => {
    expect(parseWrappedShareScore(value)).toEqual(expected);
    expect(formatWrappedShareScore(expected)).toBe(value);
  });

  it.each([null, "", "3-6", "6-5", "1-0", "0-0", "-1-5", "3/5", "3-5x", "03-005", "1e1-5"])("ignores %s", (value) => {
    expect(parseWrappedShareScore(value)).toBeUndefined();
  });
});

describe("parseWrappedSharedLink", () => {
  it("reads the card, score and trader type of a shared link", () => {
    expect(parseWrappedSharedLink("?ref=CODE&card=closing&score=3-5&type=nightOwl")).toEqual({
      card: "closing",
      score: { known: 3, total: 5 },
      traderType: "nightOwl",
    });
  });

  it("ignores values outside the enums, object keys among them", () => {
    const link = parseWrappedSharedLink("?card=__proto__&type=constructor&score=9-9");

    expect(link).toEqual({ card: undefined, score: undefined, traderType: undefined });
    expect(parseWrappedSharedLink("?card=toString&type=futureType").traderType).toBeUndefined();
    expect(getIsWrappedSharedLink(link)).toBe(false);
  });

  it("shows the friend's page only for a score or a trader type", () => {
    expect(getIsWrappedSharedLink(parseWrappedSharedLink("?ref=CODE&card=volume"))).toBe(false);
    expect(getIsWrappedSharedLink(parseWrappedSharedLink("?type=whale"))).toBe(true);
    expect(getIsWrappedSharedLink(parseWrappedSharedLink("?score=2-4"))).toBe(true);
  });
});

describe("getWrappedShareLinkParams", () => {
  const score = { known: 3, total: 5 };

  it("dares with the score only from the closing card, and the friend's page reads the link back", () => {
    const closing = getWrappedShareLinkParams(WrappedSlideKind.Closing, WrappedTraderType.NightOwl, score);
    const search = new URL(getShareURL("id", "CODE", "wrapped", closing)).search;

    expect(parseWrappedSharedLink(search)).toEqual({
      card: WrappedSlideKind.Closing,
      score,
      traderType: WrappedTraderType.NightOwl,
    });
    expect(getWrappedShareLinkParams(WrappedSlideKind.Volume, undefined, score)).toEqual({
      card: WrappedSlideKind.Volume,
      score: undefined,
      type: undefined,
    });
  });
});

describe("getWrappedSharePost", () => {
  it("puts the text, the link and the hashtag in that order, with the link as given", () => {
    const link = "https://share.gmx.io/api/s?id=img1&ref=snakether&page=wrapped&utm_source=wrapped2026&card=volume";

    expect(getWrappedSharePost(link, 2026)).toBe(
      `Here's my @GMX_IO Wrapped 2026. Check out yours 👇\n\n${link}\n\n#GMXWrapped`
    );
  });
});

describe("getWrappedSuggestedCode", () => {
  it("suggests a different code to two traders of one type", () => {
    expect(getWrappedSuggestedCode(WrappedTraderType.Whale, "0x0d40fB7816B01b0C4e5a829aD45e76341Eef0272")).toBe(
      "WHALE_0272"
    );
    expect(getWrappedSuggestedCode(WrappedTraderType.Whale, "0x02d39afDA2D371E1975728935524C6c984c260B8")).toBe(
      "WHALE_60B8"
    );
  });
});
