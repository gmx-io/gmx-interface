import { describe, expect, it } from "vitest";

import { mockMarketsInfoData, mockTokensData } from "test/mock";
import type { MarketInfo } from "utils/markets/types";
import { expandDecimals, USD_DECIMALS } from "utils/numbers";
import { getContractPositionDynamicFees } from "utils/positions/utils";

const usd = (value: number) => expandDecimals(value, USD_DECIMALS);

const tokensData = mockTokensData({ ETH: { prices: { minPrice: usd(2000), maxPrice: usd(2000) } } });

// $2M of longs on ETH and $1M on USDC pay $1M of shorts, so the open interest is skewed by half
const getMarketInfo = (overrides: Partial<MarketInfo>, marketKey = "ETH-ETH-USDC") =>
  mockMarketsInfoData(tokensData, [marketKey], {
    [marketKey]: {
      useOpenInterestInTokensForBalance: false,
      longInterestUsd: usd(3_000_000),
      shortInterestUsd: usd(1_000_000),
      longInterestUsdUsingLongToken: usd(2_000_000),
      longInterestUsdUsingShortToken: usd(1_000_000),
      shortInterestUsdUsingLongToken: usd(500_000),
      shortInterestUsdUsingShortToken: usd(500_000),
      fundingExponentFactor: usd(1),
      maxFundingFactorPerSecondLong: expandDecimals(1, 23),
      maxFundingFactorPerSecondShort: expandDecimals(1, 23),
      ...overrides,
    },
  })[marketKey];

const adaptiveFunding = {
  fundingIncreaseFactorPerSecond: expandDecimals(1, 18),
  thresholdForStableFunding: expandDecimals(1, 29),
};

const noFees = { fundingFeeAmount: 0n, claimableLongTokenAmount: 0n, claimableShortTokenAmount: 0n };

// the same $3M of longs and $1M of shorts in an ETH-only market, where the contract reads each side's open interest
// half per collateral key
const singleTokenOpenInterest = {
  longInterestUsdUsingLongToken: usd(1_500_000),
  longInterestUsdUsingShortToken: usd(1_500_000),
  shortInterestUsdUsingLongToken: usd(500_000),
  shortInterestUsdUsingShortToken: usd(500_000),
};

describe("getContractPositionDynamicFees accrual since the market's last update", () => {
  // 1,000 s since every update, a $10,000 position with nothing stored yet. Worked by hand from MarketUtils:
  // - borrowing: 1e-8/s → 1e-5 of the size
  // - static funding: 2e-8 × the 50% skew = 1e-8/s on $3M of longs = $30, $20 of it on ETH longs, so $0.1 per
  //   $10,000 of them, 0.00005 ETH
  // - adaptive funding: 1e-9/s grows by 1e-12 × 50% per second to 1.5e-9/s, the average 1.25e-9/s charges $3.75, which
  //   shorts receive per $1M: $2.5 in ETH and $1.25 in USDC, so $0.025 and $0.0125 per $10,000. 2.2c charged the end rate
  // - single token market: the $30 is split per collateral key and halved, $7.5 on each $1.5M half of the longs and
  //   doubled back, so the same $0.1 per $10,000 of longs; $1M of shorts receive $15 per token, $0.15 per $10,000
  // - a shorts-paying rate of 1e-10/s turns to longs paying 4e-10/s; the contract charges it at the end rate, not the
  //   2.5e-10/s average: $1.2 from longs, $0.8 of it from ETH longs, so shorts receive $0.008 in ETH and $0.004 in USDC
  //   per $10,000
  it.each([
    {
      name: "borrowing",
      overrides: { borrowingFactorPerSecondForLongs: expandDecimals(1, 22) },
      isLong: true,
      collateral: "ETH",
      isContractsV2_2_1: true,
      expected: { pendingBorrowingFeesUsd: usd(1) / 10n, ...noFees },
    },
    {
      name: "static funding paid",
      overrides: { fundingFactor: expandDecimals(2, 22) },
      isLong: true,
      collateral: "ETH",
      isContractsV2_2_1: true,
      expected: { pendingBorrowingFeesUsd: 0n, ...noFees, fundingFeeAmount: expandDecimals(5, 13) },
    },
    {
      name: "static funding paid in a single token market",
      marketKey: "ETH-ETH-ETH",
      overrides: { fundingFactor: expandDecimals(2, 22), ...singleTokenOpenInterest },
      isLong: true,
      collateral: "ETH",
      isContractsV2_2_1: true,
      expected: { pendingBorrowingFeesUsd: 0n, ...noFees, fundingFeeAmount: expandDecimals(5, 13) },
    },
    {
      name: "static funding received in a single token market",
      marketKey: "ETH-ETH-ETH",
      overrides: { fundingFactor: expandDecimals(2, 22), ...singleTokenOpenInterest },
      isLong: false,
      collateral: "ETH",
      isContractsV2_2_1: true,
      expected: {
        pendingBorrowingFeesUsd: 0n,
        ...noFees,
        claimableLongTokenAmount: 75n * 10n ** 12n,
        claimableShortTokenAmount: 75n * 10n ** 12n,
      },
    },
    {
      name: "adaptive funding received at the average rate",
      overrides: adaptiveFunding,
      isLong: false,
      collateral: "USDC",
      isContractsV2_2_1: true,
      expected: {
        pendingBorrowingFeesUsd: 0n,
        ...noFees,
        claimableLongTokenAmount: 125n * 10n ** 11n,
        claimableShortTokenAmount: 12_500n,
      },
    },
    {
      name: "adaptive funding received at the end rate before 2.2.1",
      overrides: adaptiveFunding,
      isLong: false,
      collateral: "USDC",
      isContractsV2_2_1: false,
      expected: {
        pendingBorrowingFeesUsd: 0n,
        ...noFees,
        claimableLongTokenAmount: 15n * 10n ** 12n,
        claimableShortTokenAmount: 15_000n,
      },
    },
    {
      name: "adaptive funding that changed sides received at the end rate",
      overrides: adaptiveFunding,
      savedFundingFactorPerSecond: -expandDecimals(1, 20),
      isLong: false,
      collateral: "USDC",
      isContractsV2_2_1: true,
      expected: {
        pendingBorrowingFeesUsd: 0n,
        ...noFees,
        claimableLongTokenAmount: 4n * 10n ** 12n,
        claimableShortTokenAmount: 4_000n,
      },
    },
  ])(
    "$name",
    ({ marketKey, overrides, savedFundingFactorPerSecond, isLong, collateral, isContractsV2_2_1, expected }) => {
      const fees = getContractPositionDynamicFees({
        position: {
          sizeInUsd: usd(10_000),
          sizeInTokens: expandDecimals(5, 18),
          collateralTokenAddress: collateral,
          isLong,
          borrowingFactor: 0n,
          fundingFeeAmountPerSize: 0n,
          longTokenClaimableFundingAmountPerSize: 0n,
          shortTokenClaimableFundingAmountPerSize: 0n,
        },
        marketInfo: getMarketInfo(overrides, marketKey),
        marketFeeState: {
          cumulativeBorrowingFactorLong: 0n,
          cumulativeBorrowingFactorShort: 0n,
          fundingFeeAmountPerSizeLongLong: 0n,
          fundingFeeAmountPerSizeLongShort: 0n,
          fundingFeeAmountPerSizeShortLong: 0n,
          fundingFeeAmountPerSizeShortShort: 0n,
          claimableFundingAmountPerSizeLongLong: 0n,
          claimableFundingAmountPerSizeLongShort: 0n,
          claimableFundingAmountPerSizeShortLong: 0n,
          claimableFundingAmountPerSizeShortShort: 0n,
        },
        accrualState: {
          timestamp: 2000n,
          fundingUpdatedAt: 1000n,
          savedFundingFactorPerSecond: savedFundingFactorPerSecond ?? expandDecimals(1, 21),
          cumulativeBorrowingFactorUpdatedAtLong: 1000n,
          cumulativeBorrowingFactorUpdatedAtShort: 1000n,
          isContractsV2_2_1,
        },
      });

      expect({
        pendingBorrowingFeesUsd: fees.pendingBorrowingFeesUsd,
        fundingFeeAmount: fees.fundingFeeAmount,
        claimableLongTokenAmount: fees.claimableLongTokenAmount,
        claimableShortTokenAmount: fees.claimableShortTokenAmount,
      }).toEqual(expected);
    }
  );
});

describe("getContractPositionDynamicFees rounding", () => {
  it("rounds the funding fee up and the claimable funding down to a token unit", () => {
    // $10,000 at 1.5e11 per $1 is 1.5 token units: 1e34 * 1.5e11 / (1e30 * 1e15)
    const amountPerSize = 150_000_000_000n;
    const fees = getContractPositionDynamicFees({
      position: {
        sizeInUsd: usd(10_000),
        sizeInTokens: expandDecimals(5, 18),
        collateralTokenAddress: "ETH",
        isLong: true,
        borrowingFactor: 0n,
        fundingFeeAmountPerSize: 0n,
        longTokenClaimableFundingAmountPerSize: 0n,
        shortTokenClaimableFundingAmountPerSize: 0n,
      },
      marketInfo: getMarketInfo({}),
      marketFeeState: {
        cumulativeBorrowingFactorLong: 0n,
        cumulativeBorrowingFactorShort: 0n,
        fundingFeeAmountPerSizeLongLong: amountPerSize,
        fundingFeeAmountPerSizeLongShort: 0n,
        fundingFeeAmountPerSizeShortLong: 0n,
        fundingFeeAmountPerSizeShortShort: 0n,
        claimableFundingAmountPerSizeLongLong: amountPerSize,
        claimableFundingAmountPerSizeLongShort: amountPerSize,
        claimableFundingAmountPerSizeShortLong: 0n,
        claimableFundingAmountPerSizeShortShort: 0n,
      },
    });

    expect(fees.fundingFeeAmount).toBe(2n);
    expect(fees.claimableLongTokenAmount).toBe(1n);
    expect(fees.claimableShortTokenAmount).toBe(1n);
  });
});
