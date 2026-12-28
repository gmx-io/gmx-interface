import { describe, expect, it } from "vitest";

import { ARBITRUM, AVALANCHE_FUJI } from "config/chains";
import type { FundingClaimTokenBalance, MarketInfo } from "domain/synthetics/markets";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";

import { getEligibleEntries } from "../useClaimableFunding";

const LONG = "0x0000000000000000000000000000000000000001";
const SHORT = "0x0000000000000000000000000000000000000002";

type Amounts = [claimable: bigint, balance: bigint, expectedMin: bigint, collateralSum: bigint, totalFunding: bigint];

const toTokenBalance = ([claimable, balance, expectedMin, collateralSum, totalFunding]: Amounts) =>
  ({
    claimableAmount: claimable,
    marketBalance: balance,
    expectedMinBalance: expectedMin,
    collateralSum,
    totalClaimableFunding: totalFunding,
  }) satisfies FundingClaimTokenBalance;

function getClaimedTokens(p: {
  long: Amounts;
  short?: Amounts;
  market?: Partial<MarketInfo>;
  chainId?: typeof ARBITRUM | typeof AVALANCHE_FUJI;
  isLoaded?: boolean;
}) {
  const divisor = p.short ? 1n : 2n;
  const market = createMockMarketInfo(undefined, {
    longTokenAddress: LONG,
    shortTokenAddress: p.short ? SHORT : LONG,
    claimableFundingAmountLong: p.long[0] / divisor,
    claimableFundingAmountShort: (p.short ?? p.long)[0] / divisor,
    ...p.market,
  });
  const balancesData = {
    [market.marketTokenAddress]: {
      [LONG]: toTokenBalance(p.long),
      ...(p.short && { [SHORT]: toTokenBalance(p.short) }),
    },
  };

  return getEligibleEntries({
    chainId: p.chainId ?? ARBITRUM,
    market,
    balancesData: p.isLoaded === false ? undefined : balancesData,
  }).map((entry) => (entry.tokenAddress === LONG ? "long" : "short"));
}

// MET, APE and WIF: Arbitrum state at blocks 536526685-536530073, the expected result is what claimFundingFees did in eth_call
const MET = {
  long: [631n, 290_833n, 287_902n, 0n, 2_798n],
  short: [7_682_164n, 196_705_498n, 151_603_772n, 0n, 41_158_313n],
  market: { longPoolAmount: 0n, shortPoolAmount: 0n },
} satisfies Parameters<typeof getClaimedTokens>[0];
const APE = {
  long: [
    648_509_332_468_472_400_000n,
    459_078_677_165_797_571_507_924n,
    458_710_723_668_934_122_418_769n,
    1_095_555_710_588_527_492_504n,
    861_758_776_141_885_854_675n,
  ],
  short: [661_128_983n, 48_155_040_707n, 46_781_585_298n, 307_884_870n, 967_708_492n],
} satisfies Parameters<typeof getClaimedTokens>[0];

describe("getEligibleEntries", () => {
  it.each([
    ["MET/USD: the pool is empty, the market still holds the fees", MET, ["long", "short"]],
    [
      "WIF/USD: the claim is above the pool amount",
      {
        long: [117_146n, 14_808_494_789n, 14_705_006_113n, 5_200_474n, 101_313_536n],
        short: [2_452_244_683n, 7_093_064_820n, 3_450_910_280n, 16_176_006n, 3_610_844_302n],
        market: { longPoolAmount: 13_742_313_223n, shortPoolAmount: 21_403_814n },
      },
      ["long", "short"],
    ],
    ["APE/USD: the claim is above what the market can pay", APE, ["short"]],
    ["a token that is short before the claim", { ...MET, long: [631n, 287_901n, 287_902n, 0n, 2_798n] }, []],
    [
      "the claim uses up the balance exactly",
      { ...MET, long: [2_931n, 290_833n, 287_902n, 0n, 2_931n] },
      ["long", "short"],
    ],
    ["1 unit below the minimum balance", { ...MET, long: [2_932n, 290_833n, 287_902n, 0n, 2_932n] }, ["short"]],
    ["1 unit below the collateral", { ...MET, long: [631n, 290_833n, 0n, 290_203n, 631n] }, ["short"]],
    [
      "exactly the collateral and the total claimable funding are left",
      { ...MET, long: [631n, 290_833n, 0n, 290_202n, 290_833n] },
      ["long", "short"],
    ],
    ["1 unit below the total claimable funding", { ...MET, long: [631n, 290_833n, 0n, 0n, 290_834n] }, []],
    ["the same long and short token: the undivided claim fits", { long: [100n, 1_000n, 900n, 0n, 100n] }, ["long"]],
    ["the same long and short token: only half of the claim fits", { long: [100n, 1_000n, 901n, 0n, 100n] }, []],
    ["balances are not loaded", { ...APE, isLoaded: false }, ["long", "short"]],
    ["a disabled market", { ...MET, market: { isDisabled: true } }, ["long", "short"]],
    [
      "a disabled market on contracts before 2.2.1",
      { ...MET, market: { isDisabled: true }, chainId: AVALANCHE_FUJI },
      [],
    ],
  ] satisfies [string, Parameters<typeof getClaimedTokens>[0], string[]][])(
    "claims only what the contract pays: %s TRD-458",
    (_, params, expected) => {
      expect(getClaimedTokens(params)).toEqual(expected);
    }
  );
});
