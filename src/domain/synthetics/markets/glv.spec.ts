// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import { TokenData } from "../tokens";
import { getMaxUsdCapUsdInGmGlvMarket } from "./glv";
import { GlvMarket } from "./types";

describe("glv utils", () => {
  it("getMaxUsdCapUsdInGmGlvMarket", () => {
    const minByTokens = getMaxUsdCapUsdInGmGlvMarket({
      market: {
        maxMarketTokenBalanceUsd: 100n,
        glvMaxMarketTokenBalanceAmount: 50n,
      } as GlvMarket,
      gmToken: {
        decimals: 1,
        prices: {
          maxPrice: 2n,
          minPrice: 2n,
        },
      } as TokenData,
    });

    expect(minByTokens).toBe(10n);
    const minByUsd = getMaxUsdCapUsdInGmGlvMarket({
      market: {
        maxMarketTokenBalanceUsd: 20n,
        glvMaxMarketTokenBalanceAmount: 200n,
      } as GlvMarket,
      gmToken: {
        decimals: 1,
        prices: {
          maxPrice: 2n,
          minPrice: 1n,
        },
      } as TokenData,
    });

    expect(minByUsd).toBe(20n);
  });
});
