import { expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { expandDecimals } from "lib/numbers";
import { getTokenBySymbol } from "sdk/configs/tokens";

import { getMintableMarketTokens } from "../utils";

it("preserves midpoint EVM capacity while using maximum collateral and adapted LP prices for Solana", () => {
  const base = createMockMarketInfo();
  const market = {
    ...base,
    longToken: { ...base.longToken, decimals: 18, prices: { minPrice: 10n ** 30n, maxPrice: 3n * 10n ** 30n } },
    longPoolAmount: expandDecimals(10, 18),
    shortPoolAmount: 0n,
    maxLongPoolAmount: expandDecimals(100, 18),
    maxShortPoolAmount: 0n,
    maxLongPoolUsdForDeposit: expandDecimals(120, 30),
    maxShortPoolUsdForDeposit: 0n,
    poolValueMin: expandDecimals(1000, 30),
    poolValueMax: expandDecimals(1000, 30),
  };
  const gm = {
    ...getTokenBySymbol(ARBITRUM, "GM"),
    totalSupply: expandDecimals(500, 18),
    prices: { minPrice: 2n * 10n ** 30n, maxPrice: 2n * 10n ** 30n },
  };
  const evm = getMintableMarketTokens(market, gm);
  expect(evm.mintableUsd).toBe(expandDecimals(100, 30));
  expect(evm.mintableAmount).toBe(expandDecimals(50, 18));
  const solana = getMintableMarketTokens(
    market,
    { ...gm, decimals: 9, prices: { minPrice: 2n * 10n ** 30n, maxPrice: 2n * 10n ** 30n } },
    "maxPrice"
  );
  expect(solana.mintableUsd).toBe(expandDecimals(90, 30));
  expect(solana.mintableAmount).toBe(expandDecimals(45, 9));
  expect(
    getMintableMarketTokens({ ...market, maxLongPoolUsdForDeposit: expandDecimals(20, 30) }, gm, "maxPrice").mintableUsd
  ).toBe(0n);
});
