import { describe, expect, it } from "vitest";

import { getWrappedWishEventProps, splitWrappedWish } from "../wrappedWish";

const utf8Bytes = (text: string) => Buffer.byteLength(text, "utf8");

describe("splitWrappedWish", () => {
  // part sizes by hand: Latin 1 byte (255 a part), Cyrillic 2 (127), CJK 3 (85), emoji 4 and 2 UTF-16 units (63)
  const parts = (char: string, sizes: number[]) => sizes.map((size) => char.repeat(size));

  it.each([
    ["Latin, 1000 chars", "a".repeat(1000), parts("a", [255, 255, 255, 235])],
    ["Cyrillic, 1000 chars", "ж".repeat(1000), parts("ж", [127, 127, 127, 127, 127, 127, 127, 111])],
    ["CJK, 1000 chars", "字".repeat(1000), parts("字", [85, 85, 85, 85, 85, 85, 85, 85, 85, 85, 85, 65])],
    ["emoji, 1000 UTF-16 units", "😀".repeat(500), parts("😀", [63, 63, 63, 63, 63, 63, 63, 59])],
    [
      "emoji, 1000 code points",
      "😀".repeat(1000),
      parts("😀", [63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 55]),
    ],
  ])("%s", (_, wish, expected) => {
    const result = splitWrappedWish(wish);

    expect(result).toEqual(expected);
    expect(result.join("")).toBe(wish);
    result.forEach((part) => expect(utf8Bytes(part)).toBeLessThanOrEqual(255));
  });

  it("moves a character that would straddle 255 bytes to the next part", () => {
    expect(splitWrappedWish("a".repeat(254) + "жb")).toEqual(["a".repeat(254), "жb"]);
    expect(splitWrappedWish("a".repeat(253) + "😀")).toEqual(["a".repeat(253), "😀"]);
    expect(splitWrappedWish("a".repeat(251) + "😀b")).toEqual(["a".repeat(251) + "😀", "b"]);
  });

  it("keeps a wish of up to 255 bytes in one part", () => {
    expect(splitWrappedWish("More markets")).toEqual(["More markets"]);
    expect(splitWrappedWish("")).toEqual([]);
  });
});

describe("getWrappedWishEventProps", () => {
  it("puts the first part in wish and numbers the rest from wish_2", () => {
    expect(getWrappedWishEventProps("ж".repeat(300))).toEqual({
      wish: "ж".repeat(127),
      wish_2: "ж".repeat(127),
      wish_3: "ж".repeat(46),
      wishParts: 3,
    });

    const emojiProps = getWrappedWishEventProps("😀".repeat(1000));

    expect(emojiProps.wishParts).toBe(16);
    expect(Object.keys(emojiProps)).toEqual([
      "wish",
      "wishParts",
      ...Array.from({ length: 15 }, (_, i) => `wish_${i + 2}`),
    ]);
    expect(emojiProps.wish_16).toBe("😀".repeat(55));
    expect(getWrappedWishEventProps("short")).toEqual({ wish: "short", wishParts: 1 });
  });
});
