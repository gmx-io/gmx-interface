import { describe, expect, it } from "vitest";

import { TOKENS } from "sdk/configs/tokens";

import { getTradfiAssetInfo } from "./tradfiAssetInfo";

describe("getTradfiAssetInfo", () => {
  it("has asset info for every TradFi token, so a new listing cannot ship without its tooltip", () => {
    const missing = Object.entries(TOKENS).flatMap(([chainId, tokens]) =>
      tokens
        .filter((token) => token.categories?.includes("tradfi") && !getTradfiAssetInfo(token))
        .map((token) => `${token.symbol} (chain ${chainId})`)
    );

    expect(missing).toEqual([]);
  });

  it("returns nothing for non-TradFi tokens", () => {
    expect(getTradfiAssetInfo({ symbol: "GOLD", categories: ["layer1"] })).toBeUndefined();
    expect(getTradfiAssetInfo({ symbol: "BTC", categories: undefined })).toBeUndefined();
  });

  it("shares one entry between tokens that track the same asset", () => {
    expect(getTradfiAssetInfo({ symbol: "XAU", categories: ["tradfi"] })).toBe(
      getTradfiAssetInfo({ symbol: "GOLD", categories: ["tradfi"] })
    );
  });
});
