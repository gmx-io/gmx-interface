import { describe, expect, it } from "vitest";

import { ARBITRUM } from "configs/chains";
import { USD_DECIMALS } from "configs/factors";
import { expandDecimals } from "utils/numbers";
import { getSwapAmountsByToValue } from "utils/swap/swapValues";
import type { TokenData } from "utils/tokens/types";

function makeToken(overrides: Partial<TokenData> & Pick<TokenData, "address" | "symbol" | "decimals">): TokenData {
  const price = overrides.prices ?? {
    minPrice: expandDecimals(1, USD_DECIMALS),
    maxPrice: expandDecimals(1, USD_DECIMALS),
  };

  return {
    name: overrides.symbol,
    prices: price,
    ...overrides,
  } as TokenData;
}

describe("getSwapAmountsByToValue", () => {
  const tokenIn = makeToken({
    address: "0x0000000000000000000000000000000000000001",
    symbol: "USDC",
    decimals: 6,
    prices: {
      minPrice: expandDecimals(1, USD_DECIMALS),
      maxPrice: expandDecimals(1, USD_DECIMALS),
    },
  });

  const tokenOut = makeToken({
    address: "0x0000000000000000000000000000000000000002",
    symbol: "WETH",
    decimals: 18,
    prices: {
      minPrice: expandDecimals(2000, USD_DECIMALS),
      maxPrice: expandDecimals(2000, USD_DECIMALS),
    },
  });

  it("estimates fallback amountIn and usdIn when no swap path is found without externalSwapQuoteParams", () => {
    const amountOut = expandDecimals(2, 18); // 2 WETH = $4,000

    const result = getSwapAmountsByToValue({
      tokenIn,
      tokenOut,
      amountOut,
      isLimit: false,
      findSwapPath: () => undefined,
      uiFeeFactor: 0n,
      marketsInfoData: undefined,
      chainId: ARBITRUM,
      externalSwapQuoteParams: undefined,
      allowSameTokenSwap: false,
    });

    // Independent oracle: 2 WETH * $2,000 / $1 = 4,000 USDC (6 decimals), $4,000 (30 decimals)
    const expectedAmountIn = expandDecimals(4000, 6);
    const expectedUsdIn = expandDecimals(4000, USD_DECIMALS);

    expect(result.swapStrategy.type).toBe("noSwap");
    expect(result.swapStrategy.swapPathStats).toBeUndefined();
    expect(result.amountIn).toBe(expectedAmountIn);
    expect(result.usdIn).toBe(expectedUsdIn);
    expect(result.swapStrategy.amountIn).toBe(expectedAmountIn);
    expect(result.swapStrategy.usdIn).toBe(expectedUsdIn);
  });

  it("keeps amountIn and usdIn at 0 when amountOut is 0", () => {
    const result = getSwapAmountsByToValue({
      tokenIn,
      tokenOut,
      amountOut: 0n,
      isLimit: false,
      findSwapPath: () => undefined,
      uiFeeFactor: 0n,
      marketsInfoData: undefined,
      chainId: ARBITRUM,
      externalSwapQuoteParams: undefined,
      allowSameTokenSwap: false,
    });

    expect(result.amountIn).toBe(0n);
    expect(result.usdIn).toBe(0n);
    expect(result.swapStrategy.swapPathStats).toBeUndefined();
  });
});
