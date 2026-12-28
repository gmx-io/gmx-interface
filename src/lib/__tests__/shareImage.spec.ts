import { describe, expect, it } from "vitest";

import { getShareURL } from "lib/shareImage";

describe("getShareURL", () => {
  it("keeps the position link as it was", () => {
    expect(getShareURL("abc", "CODE")).toMatch(/\/api\/s\?id=abc&ref=CODE$/);
    expect(getShareURL("abc")).toMatch(/\/api\/s\?id=abc$/);
  });

  it("marks a Wrapped link with its utm_source and adds the card, score and trader type", () => {
    expect(getShareURL("abc", "CODE", "wrapped", { card: "closing", score: "3-5", type: "nightOwl" })).toMatch(
      /\/api\/s\?id=abc&ref=CODE&page=wrapped&utm_source=wrapped2026&card=closing&score=3-5&type=nightOwl$/
    );
    expect(getShareURL("abc", undefined, "wrapped", { card: "volume" })).toMatch(
      /\/api\/s\?id=abc&page=wrapped&utm_source=wrapped2026&card=volume$/
    );
  });
});
