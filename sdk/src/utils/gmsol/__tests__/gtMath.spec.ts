import { describe, expect, it } from "vitest";

import {
  getGmsolCumulativeInvCostFactorNow,
  getGmsolEstimatedTradingGtReward,
  getGmsolMintingPriceUsd30,
  getGmsolStakingPositionMetrics,
  getGmsolTimeWeightedApr20,
} from "../gtMath";

// Realistic 7-decimal GT setup: $0.05 per whole GT => 0.05 * 10^20 / 10^7 = 5 * 10^11 per raw GT unit.
const GT_DECIMALS = 7;
const MINTING_COST_RAW = 500_000_000_000n;
const PCT = (percent: bigint) => percent * 10n ** 18n; // 1% = 10^18 in 10^20 precision
const WEEK = 604_800;

// 53 buckets: week 0 = 0%, week 1 = 10%, week 2 = 20%, ..., week 52 = 60%.
const GRADIENT_53 = Array.from({ length: 53 }, (_, i) => (i === 0 ? 0n : i === 1 ? PCT(10n) : i === 2 ? PCT(20n) : PCT(60n)));

describe("gmsol gtMath", () => {
  it("converts raw minting cost and estimates trading GT rewards across fee and remainder boundaries", () => {
    expect(getGmsolMintingPriceUsd30({ mintingCostRaw: MINTING_COST_RAW, gtDecimals: GT_DECIMALS })).toBe(
      50_000_000_000_000_000_000_000_000_000n // $0.05 * 10^30
    );

    const cases = [
      // $5.00 net fee at $0.05/GT => 100.0000000 GT = 1_000_000_000 raw units
      {
        name: "standard trade fee",
        netOrderFeeUsd30: 5n * 10n ** 30n,
        mintingCostRaw: MINTING_COST_RAW,
        unmintedFeeRemainderUsd20: 0n,
        expected: 1_000_000_000n,
      },
      // Sub-20-decimal dust (< 10^-20 USD) floors to 0 paid_fee_value and mints 0 even with remainder
      {
        name: "sub-gmsol-precision fee does not mint",
        netOrderFeeUsd30: 9_999_999_999n,
        mintingCostRaw: MINTING_COST_RAW,
        unmintedFeeRemainderUsd20: 499_999_999_999n,
        expected: 0n,
      },
      // Remainder carry crosses 1 raw GT threshold: 3e11 + 2.5e11 = 5.5e11 => 1 raw unit
      {
        name: "accumulated fee remainder carries into mint",
        netOrderFeeUsd30: 300_000_000_000n * 10n ** 10n,
        mintingCostRaw: MINTING_COST_RAW,
        unmintedFeeRemainderUsd20: 250_000_000_000n,
        expected: 1n,
      },
      {
        name: "zero minting cost returns zero safely",
        netOrderFeeUsd30: 5n * 10n ** 30n,
        mintingCostRaw: 0n,
        unmintedFeeRemainderUsd20: 0n,
        expected: 0n,
      },
    ];

    for (const testCase of cases) {
      expect(getGmsolEstimatedTradingGtReward(testCase), testCase.name).toBe(testCase.expected);
    }
  });

  it("computes time-weighted APR across week 0, partial multi-week, and >53-week overflow buckets", () => {
    const start = 1_700_000_000;
    const cases = [
      { name: "within week 0 stays 0%", end: start + 100_000, expected: 0n },
      // 1 week at 0% + 1 week at 10% => average 5%
      { name: "two full weeks (0% and 10%)", end: start + 2 * WEEK, expected: PCT(5n) },
      // 1w @ 0% + 1w @ 10% + 0.5w @ 20% = (0 + 10 + 10) / 2.5 = 8%
      { name: "two and a half weeks", end: start + 2 * WEEK + WEEK / 2, expected: PCT(8n) },
      // 54 weeks: w0=0, w1=10, w2=20, w3..w51 (49w)=60, w52 (1w)=60, w53 overflow (1w)=60 => (0 + 10 + 20 + 51*60) / 54 = 3090 / 54 = 515/9 %
      {
        name: "overflow past bucket 52 uses last bucket",
        end: start + 54 * WEEK,
        expected: (3090n * 10n ** 18n * BigInt(WEEK)) / BigInt(54 * WEEK),
      },
    ];

    for (const testCase of cases) {
      expect(
        getGmsolTimeWeightedApr20({
          stakeStartTime: start,
          effectiveEndTime: testCase.end,
          apyGradient: GRADIENT_53,
        }),
        testCase.name
      ).toBe(testCase.expected);
    }
  });

  it("accrues staking GT with claim baselines and stops at disabled controller cutoffs", () => {
    const start = 1_700_000_000;
    const twoWeeksLater = start + 2 * WEEK;
    const fourWeeksLater = start + 4 * WEEK;
    // $1,000 staked in 1e20 USD
    const stakedValueUsd20 = 1_000n * 10n ** 20n;
    // Store last updated at `start` with cumFactor = 1_000_000
    const baseStore = {
      cumulativeInvCostFactor: 1_000_000n,
      lastCumulativeInvCostFactorTs: start,
      mintingCost: MINTING_COST_RAW, // 5e11
    };

    // Hand calculation at `twoWeeksLater` (duration = 1_209_600s):
    // avgApr20 over 2 weeks (w0=0%, w1=10%) = 5 * 10^18 (5%)
    // avgApyPerSec = floor(5 * 10^18 / 31_557_600) = 158_440_439_070n
    // deltaCum = floor(1_209_600 * 10^20 / 5e11) = 241_920_000_000_000n
    // perSecFactor = floor(1000 * 10^20 * 158_440_439_070 / 10^20) = 158_440_439_070_000n
    // gtRaw = floor(158_440_439_070_000 * 241_920_000_000_000 / 10^20) = 383_299_110n (~38.3299110 GT)
    const activeAt2w = getGmsolStakingPositionMetrics({
      stakedValueUsd20,
      stakeStartTime: start,
      positionCumInvCost: 1_000_000n,
      controller: { isEnabled: true, disabledAt: 0, disabledCumInvCost: 0n },
      storeGt: baseStore,
      apyGradient: GRADIENT_53,
      nowSeconds: twoWeeksLater,
    });
    expect(activeAt2w.unclaimedGt).toBe(383_299_110n);
    expect(activeAt2w.avgAprPercent).toBe(5);
    expect(activeAt2w.currentAprPercent).toBe(20); // At exact boundary of 2 * WEEK, weekIndex = 2 -> 20%

    // After claiming at 2w, positionCumInvCost updates to activeAt2w.cumNow => immediate unclaimedGt is 0
    const rightAfterClaim = getGmsolStakingPositionMetrics({
      stakedValueUsd20,
      stakeStartTime: start,
      positionCumInvCost: activeAt2w.cumNow,
      controller: { isEnabled: true, disabledAt: 0, disabledCumInvCost: 0n },
      storeGt: baseStore,
      apyGradient: GRADIENT_53,
      nowSeconds: twoWeeksLater,
    });
    expect(rightAfterClaim.unclaimedGt).toBe(0n);

    // If controller was disabled at 2w, advancing `nowSeconds` to 4w freezes rewards & avgApr at 2w cutoff and sets currentApr to 0
    const disabledControllerAt4w = getGmsolStakingPositionMetrics({
      stakedValueUsd20,
      stakeStartTime: start,
      positionCumInvCost: 1_000_000n,
      controller: {
        isEnabled: false,
        disabledAt: twoWeeksLater,
        disabledCumInvCost: getGmsolCumulativeInvCostFactorNow({
          cumulativeInvCostFactor: baseStore.cumulativeInvCostFactor,
          lastUpdateTimestamp: baseStore.lastCumulativeInvCostFactorTs,
          mintingCostRaw: baseStore.mintingCost,
          nowSeconds: twoWeeksLater,
        }),
      },
      storeGt: baseStore,
      apyGradient: GRADIENT_53,
      nowSeconds: fourWeeksLater,
    });
    expect(disabledControllerAt4w.unclaimedGt).toBe(383_299_110n);
    expect(disabledControllerAt4w.avgAprPercent).toBe(5);
    expect(disabledControllerAt4w.currentAprPercent).toBe(0);
    expect(disabledControllerAt4w.effectiveEndTime).toBe(twoWeeksLater);
  });
});
