// @vitest-shared-worker
import { parseUnits } from "viem";
import { describe, expect, it } from "vitest";

import type { MarketInfo } from "domain/synthetics/markets";
import type { TokenData } from "domain/synthetics/tokens";

import { getShiftAmounts } from "../shift";
import { MARKET_INFO_FIXTURE } from "./fixtures";

const WETH: TokenData = {
  ...MARKET_INFO_FIXTURE.longToken,
  decimals: 18,
  prices: { minPrice: parseUnits("3000", 30), maxPrice: parseUnits("3000", 30) },
};
const USDC: TokenData = {
  ...MARKET_INFO_FIXTURE.shortToken,
  address: MARKET_INFO_FIXTURE.shortTokenAddress,
  decimals: 6,
  prices: { minPrice: parseUnits("1", 30), maxPrice: parseUnits("1", 30) },
};

function getMarket(marketTokenAddress: string, poolUsd: number): MarketInfo {
  return {
    ...MARKET_INFO_FIXTURE,
    marketTokenAddress,
    longToken: WETH,
    shortToken: USDC,
    longPoolAmount: parseUnits(String(poolUsd / 2 / 3000), 18),
    shortPoolAmount: parseUnits(String(poolUsd / 2), 6),
    poolValueMax: parseUnits(String(poolUsd), 30),
    swapImpactFactorPositive: 0n,
    swapImpactFactorNegative: 0n,
  };
}

function getGmToken(marketInfo: MarketInfo, prices: TokenData["prices"]): TokenData {
  return {
    ...WETH,
    symbol: "GM",
    address: marketInfo.marketTokenAddress,
    prices,
    totalSupply: (marketInfo.poolValueMax * 10n ** 18n) / parseUnits("2", 30),
  };
}

describe("getShiftAmounts", () => {
  const fromMarketInfo = getMarket("0x70d95587d40A2caf56bd97485aB3Eec10Bee6336", 600_000);
  const toMarketInfo = getMarket("0x0CCB4fAa6f1F1B30911619f1184082aB4E25813c", 1_200_000);
  // the from GM leaves at its withdrawal min price, the to GM is minted at poolValueMax / supply = $2
  const fromToken = getGmToken(fromMarketInfo, {
    minPrice: parseUnits("1.996", 30),
    maxPrice: parseUnits("2", 30),
  });
  const toToken = getGmToken(toMarketInfo, { minPrice: parseUnits("2", 30), maxPrice: parseUnits("2", 30) });
  const params = { fromMarketInfo, fromToken, toMarketInfo, toToken, uiFeeFactor: 0n };

  it("prices the from GM at its min price in both directions, so they agree TRD-241", () => {
    // 1500 GM at $1.996 = $2994 = 1497 GM at $2
    const byFrom = getShiftAmounts({
      ...params,
      strategy: "byFromToken",
      fromTokenAmount: parseUnits("1500", 18),
      toTokenAmount: 0n,
    });
    const byTo = getShiftAmounts({
      ...params,
      strategy: "byToToken",
      fromTokenAmount: 0n,
      toTokenAmount: parseUnits("1497", 18),
    });

    expect(byFrom.toTokenAmount).toBe(parseUnits("1497", 18));
    expect(byTo.fromTokenAmount).toBe(parseUnits("1500", 18));
    expect(byTo.fromTokenUsd).toBe(parseUnits("2994", 30));
  });
});
