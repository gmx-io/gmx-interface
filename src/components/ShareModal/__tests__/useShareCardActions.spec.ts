import { describe, expect, it } from "vitest";

import { getWrappedSharePost } from "domain/wrapped/wrappedShareLink";

import { getShareIntentURLs } from "../useShareCardActions";

function readParams(url: string) {
  return Object.fromEntries(new URL(url).searchParams);
}

describe("getShareIntentURLs", () => {
  it.each([
    [
      "with a code",
      "https://share.gmx.io/api/s?id=img1&ref=snakether&page=wrapped&utm_source=wrapped2026&type=phoenix",
    ],
    ["without a code", "https://share.gmx.io/api/s?id=img1&page=wrapped&utm_source=wrapped2026&type=phoenix"],
  ])("sends the whole Wrapped post as one text to X and Telegram, %s", (_, link) => {
    const post = `Here's my @GMX_IO Wrapped 2026. Check out yours 👇\n\n${link}\n\n#GMXWrapped`;

    const { x, telegram } = getShareIntentURLs(link, (url) => getWrappedSharePost(url, 2026));

    expect(readParams(x)).toEqual({ text: post });
    expect(readParams(telegram)).toEqual({ url: post });
  });

  it("keeps the link apart from the text for a plain post", () => {
    const { x, telegram } = getShareIntentURLs("https://share.gmx.io/api/s?id=img1&ref=abc", "Latest trade on @GMX_IO");

    expect(readParams(x)).toEqual({
      text: "Latest trade on @GMX_IO",
      url: "https://share.gmx.io/api/s?id=img1&ref=abc",
    });
    expect(readParams(telegram)).toEqual({
      url: "https://share.gmx.io/api/s?id=img1&ref=abc",
      text: "Latest trade on @GMX_IO",
    });
  });
});
