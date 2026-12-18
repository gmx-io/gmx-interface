import { expect, it } from "vitest";

import { Operation } from "domain/synthetics/markets/types";
import type { TokenData } from "domain/synthetics/tokens";

import { getGmsolLiquidityDisplay } from "../liquidityDisplay";
import type { GmsolLiquidityQuote } from "../simulateLiquidity";

it("preserves signed price impact when displaying a Solana pool quote TRD-116", () => {
  const token = {
    address: "usdc",
    symbol: "USDC",
    decimals: 6,
    prices: { minPrice: 10n ** 30n, maxPrice: 10n ** 30n },
  } as TokenData;
  const cases = [
    { usd20: -350200740082799170n, usd30: -3502007400827991700000000000n, highPriceImpact: true },
    { usd20: 0n, usd30: 0n, highPriceImpact: false },
    { usd20: 350200740082799170n, usd30: 3502007400827991700000000000n, highPriceImpact: false },
  ];
  for (const { usd20, usd30, highPriceImpact } of cases) {
    const quote: GmsolLiquidityQuote = {
      kind: "deposit",
      params: {
        market_token: "gm",
        long_pay_token: "usdc",
        short_pay_token: "usdc",
        long_pay_amount: 100000n,
        short_pay_amount: 0n,
      },
      outputAmount: 1n,
      longOutputAmount: 0n,
      shortOutputAmount: 0n,
      longTokenFee: 0n,
      shortTokenFee: 0n,
      priceImpactUsd20: usd20,
      displayPriceImpactUsd20: usd20,
    };
    const display = getGmsolLiquidityDisplay({
      fields: [{ key: "first", token, value: "0.1" }],
      fees: [{ token, amount: 0n }],
      quote,
      operation: Operation.Deposit,
    });
    expect(display.logicalFees?.swapPriceImpact?.deltaUsd).toBe(usd30);
    expect(display.logicalFees?.totalFees?.deltaUsd).toBe(0n);
    expect(display.highPriceImpact).toBe(highPriceImpact);
  }
});
