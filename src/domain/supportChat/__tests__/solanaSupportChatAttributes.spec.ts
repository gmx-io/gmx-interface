import { describe, expect, it } from "vitest";

import { expandDecimals } from "lib/numbers";

import { getSolanaSupportChatAttributes } from "../getSolanaSupportChatAttributes";

const usd30 = (usd: number) => expandDecimals(usd, 30);

const EVM_ONLY_CLEARED = { "GMX Account Portfolio USD": null, "Wallet Type": null, "Trading Mode": null };

describe("getSolanaSupportChatAttributes", () => {
  it("sends every attribute, null for unavailable inputs, and a tier only when all inputs are known", () => {
    const cases = [
      {
        input: { totalVolume: usd30(31_234), last30DaysVolume: usd30(427), walletPortfolioUsd: usd30(30) },
        // two significant digits, truncated like the EVM attributes
        expected: { "Total Volume": 31_000, "Last 30d Volume": 420, "Wallet Portfolio USD": 30, Tier: "Retail" },
      },
      {
        // 30d volume > $200k qualifies for Active
        input: { totalVolume: usd30(1_000_000), last30DaysVolume: usd30(250_000), walletPortfolioUsd: 0n },
        expected: { "Total Volume": 1_000_000, "Last 30d Volume": 250_000, "Wallet Portfolio USD": 0, Tier: "Active" },
      },
      {
        // a whale-sized wallet with unknown volume must not be reported as Retail or with zero volume
        input: { totalVolume: undefined, last30DaysVolume: undefined, walletPortfolioUsd: usd30(600_000) },
        expected: { "Total Volume": null, "Last 30d Volume": null, "Wallet Portfolio USD": 600_000, Tier: null },
      },
      {
        // one volume unavailable: no tier
        input: { totalVolume: usd30(60_000_000), last30DaysVolume: undefined, walletPortfolioUsd: usd30(10) },
        expected: { "Total Volume": 60_000_000, "Last 30d Volume": null, "Wallet Portfolio USD": 10, Tier: null },
      },
      {
        input: { totalVolume: usd30(5_000), last30DaysVolume: usd30(100), walletPortfolioUsd: undefined },
        expected: { "Total Volume": 5_000, "Last 30d Volume": 100, "Wallet Portfolio USD": null, Tier: null },
      },
    ];

    for (const { input, expected } of cases) {
      expect(getSolanaSupportChatAttributes(input)).toEqual({
        "Active Network": "Solana",
        ...expected,
        ...EVM_ONLY_CLEARED,
      });
    }
  });
});
