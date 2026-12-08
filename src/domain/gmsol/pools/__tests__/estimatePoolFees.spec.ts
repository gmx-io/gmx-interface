import { describe, expect, it } from "vitest";

import { TokenBalanceType, type ProgressiveTokenData } from "sdk/utils/tokens/types";

import { estimateGmsolPoolFees } from "../estimatePoolFees";

const usd = 10n ** 30n;
const gm: ProgressiveTokenData = {
  address: "4HyjCC5z16bLadT2NhM9bzqFJb6NuRDmGdcDtEJZUctj",
  symbol: "GM",
  name: "GM",
  decimals: 9,
  balanceType: TokenBalanceType.Wallet,
  walletBalance: 2000000000n,
  stakedBalance: 3000000000n,
  prices: { minPrice: 2n * usd, maxPrice: 2n * usd },
};

describe("Solana yearly fee projection", () => {
  it("values wallet and staked GM together and keeps unavailable inputs distinct from zero", () => {
    const apys = { [gm.address]: usd / 10n };
    // Five GM at $2, 10% APY = $1, independently of past earned fees.
    expect(estimateGmsolPoolFees({ [gm.address]: gm }, apys)).toEqual({
      byMarketAddress: { [gm.address]: usd },
      total: usd,
    });
    for (const [changes, rate, expected] of [
      [{ walletBalance: 0n }, apys, (6n * usd) / 10n],
      [{ stakedBalance: 0n }, apys, (4n * usd) / 10n],
      [{ walletBalance: 0n, stakedBalance: 0n }, {}, 0n],
      [{}, { [gm.address]: 0n }, 0n],
      [{}, {}, undefined],
      [{ stakedBalance: undefined }, apys, undefined],
      [{ prices: undefined }, apys, undefined],
    ] as const) {
      const result = estimateGmsolPoolFees({ [gm.address]: { ...gm, ...changes } }, rate);
      expect(result.total).toBe(expected);
      expect(result.byMarketAddress[gm.address]).toBe(expected);
    }
    const other = { ...gm, address: "other" };
    expect(estimateGmsolPoolFees({ [gm.address]: gm, other }, apys)).toEqual({
      byMarketAddress: { [gm.address]: usd },
      total: undefined,
    });
    expect(estimateGmsolPoolFees({ glv: { ...gm, symbol: "GLV" } }, {})).toEqual({ byMarketAddress: {}, total: 0n });
    expect(estimateGmsolPoolFees(undefined, apys).total).toBeUndefined();
  });
});
