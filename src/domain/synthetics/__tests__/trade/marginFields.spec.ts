// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import { getMaxAllowedLeverage } from "domain/synthetics/markets";
import { expandDecimals, USD_DECIMALS } from "lib/numbers";
import { mockMarketsInfoData, mockTokensData } from "sdk/test/mock";
import { bigMath } from "sdk/utils/bigmath";
import { getPositionFee } from "sdk/utils/fees";
import { applyFactor } from "sdk/utils/numbers";
import { getLeverage } from "sdk/utils/positions";
import { convertToTokenAmount, convertToUsd } from "sdk/utils/tokens";
import { convertToTokenAmountForIncrease } from "sdk/utils/tokens/utils";
import { getIncreaseResultingPositionMarginState } from "sdk/utils/trade/increaseMarginCheck";
import {
  getIsTwapIncreaseSequenceSafe,
  getTwapIncreasePartAmounts,
  getTwapIncreaseSequentialMarginState,
} from "sdk/utils/trade/twapIncreaseMarginCheck";

import {
  clampPercentage,
  calcMaxSizeDeltaInUsdByLeverage,
  calcSizePercentage,
  calcSizeAmountByPercentage,
  calcMarginPercentage,
  calcMarginAmountByPercentage,
} from "../../trade/utils/marginFields";
import type { CalcMaxSizeDeltaParams } from "../../trade/utils/marginFields";

const tokensData = mockTokensData();

// minCollateralFactor = 5e27 (0.5%) with equal liqMCF → maxAllowedLeverage = 100x
// (the liquidation bound 1/(2*0.005) = 100 dominates the opening bound).
const MCF_100X = expandDecimals(5, 27);

// Fee factor 0.05% = 5e26
const FEE_FACTOR_005 = expandDecimals(5, 26);
// Fee factor 0.07% = 7e26
const FEE_FACTOR_007 = expandDecimals(7, 26);

function makeMarketInfo(overrides: Record<string, unknown> = {}) {
  const marketsInfoData = mockMarketsInfoData(tokensData, ["ETH-ETH-USDC"], {
    "ETH-ETH-USDC": {
      minCollateralFactor: MCF_100X,
      minCollateralFactorForLiquidation: MCF_100X,
      positionFeeFactorForBalanceWasImproved: FEE_FACTOR_005,
      positionFeeFactorForBalanceWasNotImproved: FEE_FACTOR_007,
      ...overrides,
    },
  });
  return marketsInfoData["ETH-ETH-USDC"];
}

const ETH_PRICE = expandDecimals(1200, 30);

// Helper: convert index token amount back to USD for leverage verification
function tokenAmountToUsd(tokenAmount: bigint, decimals: number, price: bigint): bigint {
  return convertToUsd(tokenAmount, decimals, price)!;
}

describe("clampPercentage", () => {
  it("returns 0 for NaN", () => {
    expect(clampPercentage(NaN)).toBe(0);
  });

  it("returns 0 for Infinity", () => {
    expect(clampPercentage(Infinity)).toBe(0);
    expect(clampPercentage(-Infinity)).toBe(0);
  });

  it("clamps negative values to 0", () => {
    expect(clampPercentage(-10)).toBe(0);
  });

  it("clamps values above 100 to 100", () => {
    expect(clampPercentage(150)).toBe(100);
  });

  it("passes through valid values", () => {
    expect(clampPercentage(0)).toBe(0);
    expect(clampPercentage(50)).toBe(50);
    expect(clampPercentage(100)).toBe(100);
    expect(clampPercentage(33.3)).toBe(33.3);
  });
});

describe("calcMaxSizeDeltaInUsdByLeverage", () => {
  it("returns undefined for zero initialCollateralUsd", () => {
    const marketInfo = makeMarketInfo();

    expect(
      calcMaxSizeDeltaInUsdByLeverage({
        marketInfo,
        initialCollateralUsd: 0n,
        markPrice: ETH_PRICE,
        toTokenDecimals: 18,
        isLong: true,
        longLiquidity: undefined,
        shortLiquidity: undefined,
      })
    ).toBeUndefined();
  });

  it("returns a positive value for new position (no existing)", () => {
    const marketInfo = makeMarketInfo();
    const collateralUsd = expandDecimals(1000, USD_DECIMALS);

    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
    });

    expect(result).toBeDefined();
    expect(result!).toBeGreaterThan(0n);
  });

  it("leverage bound produces resulting leverage close to max for new position", () => {
    // Use same fee for both improved/not-improved to avoid ambiguity
    const feeFactor = FEE_FACTOR_005;
    const marketInfo = makeMarketInfo({
      positionFeeFactorForBalanceWasImproved: feeFactor,
      positionFeeFactorForBalanceWasNotImproved: feeFactor,
    });

    const collateralUsd = expandDecimals(1000, USD_DECIMALS);
    const maxAllowedLeverage = getMaxAllowedLeverage({
      minCollateralFactor: MCF_100X,
      minCollateralFactorForLiquidation: MCF_100X,
      positionFeeFactorForBalanceWasNotImproved: feeFactor,
    });

    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
    });

    expect(result).toBeDefined();

    // Convert token amount back to USD size
    const sizeDeltaUsd = tokenAmountToUsd(result!, 18, ETH_PRICE);
    // Position fee = sizeDelta * feeFactor / PRECISION
    const positionFee = bigMath.mulDiv(sizeDeltaUsd, feeFactor, expandDecimals(1, 30));
    const effectiveCollateral = collateralUsd - positionFee;

    const resultingLeverage = getLeverage({
      sizeInUsd: sizeDeltaUsd,
      collateralUsd: effectiveCollateral,
      pnl: 0n,
      pendingBorrowingFeesUsd: 0n,
      pendingFundingFeesUsd: 0n,
    });

    // Resulting leverage should be very close to max (within 1% tolerance due to rounding)
    const maxLev = BigInt(maxAllowedLeverage);
    expect(resultingLeverage).toBeDefined();
    expect(resultingLeverage!).toBeLessThanOrEqual(maxLev + maxLev / 100n);
    expect(resultingLeverage!).toBeGreaterThan(maxLev - maxLev / 100n);
  });

  it("accounts for existing position size and collateral", () => {
    const feeFactor = FEE_FACTOR_005;
    const marketInfo = makeMarketInfo({
      positionFeeFactorForBalanceWasImproved: feeFactor,
      positionFeeFactorForBalanceWasNotImproved: feeFactor,
    });

    const collateralUsd = expandDecimals(500, USD_DECIMALS);
    const maxAllowedLeverage = getMaxAllowedLeverage({
      minCollateralFactor: MCF_100X,
      minCollateralFactorForLiquidation: MCF_100X,
      positionFeeFactorForBalanceWasNotImproved: feeFactor,
    });

    const existingPosition = {
      sizeInUsd: expandDecimals(50000, USD_DECIMALS),
      collateralUsd: expandDecimals(1000, USD_DECIMALS),
      pendingBorrowingFeesUsd: 0n,
      pendingFundingFeesUsd: 0n,
    };

    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
      existingPosition,
    });

    expect(result).toBeDefined();

    // Verify resulting leverage of combined position
    const sizeDeltaUsd = tokenAmountToUsd(result!, 18, ETH_PRICE);
    const positionFee = bigMath.mulDiv(sizeDeltaUsd, feeFactor, expandDecimals(1, 30));
    const collateralDeltaUsd = collateralUsd - positionFee;

    const nextSizeUsd = existingPosition.sizeInUsd + sizeDeltaUsd;
    const nextCollateralUsd = existingPosition.collateralUsd + collateralDeltaUsd;

    const resultingLeverage = getLeverage({
      sizeInUsd: nextSizeUsd,
      collateralUsd: nextCollateralUsd,
      pnl: 0n,
      pendingBorrowingFeesUsd: 0n,
      pendingFundingFeesUsd: 0n,
    });

    const maxLev = BigInt(maxAllowedLeverage);
    expect(resultingLeverage).toBeDefined();
    expect(resultingLeverage!).toBeLessThanOrEqual(maxLev + maxLev / 100n);
    expect(resultingLeverage!).toBeGreaterThan(maxLev - maxLev / 100n);
  });

  it("over-leveraged existing position reduces max size delta vs no position", () => {
    const feeFactor = FEE_FACTOR_005;
    const marketInfo = makeMarketInfo({
      positionFeeFactorForBalanceWasImproved: feeFactor,
      positionFeeFactorForBalanceWasNotImproved: feeFactor,
    });

    const collateralUsd = expandDecimals(1000, USD_DECIMALS);
    const baseParams = {
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
    } as const;

    const withoutPosition = calcMaxSizeDeltaInUsdByLeverage(baseParams);

    // Existing position at 110x (above 100x max) — still allows a smaller delta
    // because the new collateral provides enough room
    const withPosition = calcMaxSizeDeltaInUsdByLeverage({
      ...baseParams,
      existingPosition: {
        sizeInUsd: expandDecimals(110000, USD_DECIMALS),
        collateralUsd: expandDecimals(1000, USD_DECIMALS),
        pendingBorrowingFeesUsd: 0n,
        pendingFundingFeesUsd: 0n,
      },
    });

    expect(withoutPosition).toBeDefined();
    expect(withPosition).toBeDefined();
    expect(withPosition!).toBeLessThan(withoutPosition!);
  });

  it("under-leveraged existing position increases max size delta vs no position", () => {
    const feeFactor = FEE_FACTOR_005;
    const marketInfo = makeMarketInfo({
      positionFeeFactorForBalanceWasImproved: feeFactor,
      positionFeeFactorForBalanceWasNotImproved: feeFactor,
    });

    const collateralUsd = expandDecimals(1000, USD_DECIMALS);
    const baseParams = {
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
    } as const;

    const withoutPosition = calcMaxSizeDeltaInUsdByLeverage(baseParams);

    // Existing position at 50x (below 100x max) — spare collateral adds room
    const withPosition = calcMaxSizeDeltaInUsdByLeverage({
      ...baseParams,
      existingPosition: {
        sizeInUsd: expandDecimals(50000, USD_DECIMALS),
        collateralUsd: expandDecimals(1000, USD_DECIMALS),
        pendingBorrowingFeesUsd: 0n,
        pendingFundingFeesUsd: 0n,
      },
    });

    expect(withoutPosition).toBeDefined();
    expect(withPosition).toBeDefined();
    expect(withPosition!).toBeGreaterThan(withoutPosition!);
  });

  it("returns undefined when existing position already at max leverage", () => {
    const marketInfo = makeMarketInfo();
    const collateralUsd = expandDecimals(100, USD_DECIMALS);

    // Position at 100x leverage → no room to add
    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
      existingPosition: {
        sizeInUsd: expandDecimals(1_000_000, USD_DECIMALS),
        collateralUsd: expandDecimals(1000, USD_DECIMALS),
        pendingBorrowingFeesUsd: 0n,
        pendingFundingFeesUsd: 0n,
      },
    });

    expect(result).toBeUndefined();
  });

  it("pending fees reduce available room", () => {
    const feeFactor = FEE_FACTOR_005;
    const marketInfo = makeMarketInfo({
      positionFeeFactorForBalanceWasImproved: feeFactor,
      positionFeeFactorForBalanceWasNotImproved: feeFactor,
    });

    const collateralUsd = expandDecimals(1000, USD_DECIMALS);
    const existingBase = {
      sizeInUsd: expandDecimals(50000, USD_DECIMALS),
      collateralUsd: expandDecimals(1000, USD_DECIMALS),
      pendingFundingFeesUsd: 0n,
    };

    const baseParams = {
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
    } as const;

    const withoutFees = calcMaxSizeDeltaInUsdByLeverage({
      ...baseParams,
      existingPosition: { ...existingBase, pendingBorrowingFeesUsd: 0n },
    });

    const withFees = calcMaxSizeDeltaInUsdByLeverage({
      ...baseParams,
      existingPosition: { ...existingBase, pendingBorrowingFeesUsd: expandDecimals(200, USD_DECIMALS) },
    });

    expect(withoutFees).toBeDefined();
    expect(withFees).toBeDefined();
    expect(withFees!).toBeLessThan(withoutFees!);
  });

  it("picks liquidityBound when it is lower than leverageBound", () => {
    const marketInfo = makeMarketInfo();
    const collateralUsd = expandDecimals(1000, USD_DECIMALS);

    // Very small liquidity → should be the bound
    const smallLiquidity = expandDecimals(100, USD_DECIMALS);

    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: smallLiquidity,
      shortLiquidity: undefined,
    });

    // liquidity = $100 → token amount = 100 * 10^30 * 10^18 / (1200 * 10^30) ≈ 0.0833 ETH
    const expectedTokens = (expandDecimals(100, USD_DECIMALS) * expandDecimals(1, 18)) / ETH_PRICE;
    expect(result).toBeDefined();
    expect(result!).toBe(expectedTokens);
  });

  it("returns leverageBound when liquidityBound is undefined", () => {
    const marketInfo = makeMarketInfo();
    const collateralUsd = expandDecimals(1000, USD_DECIMALS);

    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
    });

    expect(result).toBeDefined();
    expect(result!).toBeGreaterThan(0n);
  });

  it("uses shortLiquidity for short positions", () => {
    const marketInfo = makeMarketInfo();
    const collateralUsd = expandDecimals(1000, USD_DECIMALS);
    const smallLiquidity = expandDecimals(50, USD_DECIMALS);

    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: false,
      longLiquidity: expandDecimals(999999, USD_DECIMALS), // large, should be ignored
      shortLiquidity: smallLiquidity,
    });

    const expectedTokens = (expandDecimals(50, USD_DECIMALS) * expandDecimals(1, 18)) / ETH_PRICE;
    expect(result).toBeDefined();
    expect(result!).toBe(expectedTokens);
  });

  it("returns real token amount (no visual multiplier scaling)", () => {
    const feeFactor = FEE_FACTOR_005;
    const marketInfo = makeMarketInfo({
      positionFeeFactorForBalanceWasImproved: feeFactor,
      positionFeeFactorForBalanceWasNotImproved: feeFactor,
    });

    const collateralUsd = expandDecimals(1000, USD_DECIMALS);
    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
    });

    expect(result).toBeDefined();

    // Result should be in real token units (same as convertToTokenAmount output).
    // For $1000 collateral at 100x max leverage, max size ~$100k → ~83.3 ETH at $1200.
    // Verify the result is in real token scale (not multiplied by any visual multiplier).
    const sizeUsd = tokenAmountToUsd(result!, 18, ETH_PRICE);
    expect(sizeUsd).toBeLessThan(expandDecimals(100000, USD_DECIMALS));
    expect(sizeUsd).toBeGreaterThan(expandDecimals(90000, USD_DECIMALS));
  });

  it("handles zero minCollateralFactor (default 100x max)", () => {
    const marketInfo = makeMarketInfo({ minCollateralFactor: 0n });
    const collateralUsd = expandDecimals(1000, USD_DECIMALS);

    const result = calcMaxSizeDeltaInUsdByLeverage({
      marketInfo,
      initialCollateralUsd: collateralUsd,
      markPrice: ETH_PRICE,
      toTokenDecimals: 18,
      isLong: true,
      longLiquidity: undefined,
      shortLiquidity: undefined,
    });

    expect(result).toBeDefined();
    // Default is 100x. Without fees: 1000 * 100 = 100000 USD.
    // With fees it's slightly less. Just verify it's reasonable.
    const sizeDeltaUsd = tokenAmountToUsd(result!, 18, ETH_PRICE);
    expect(sizeDeltaUsd).toBeLessThan(expandDecimals(100000, USD_DECIMALS));
    expect(sizeDeltaUsd).toBeGreaterThan(expandDecimals(90000, USD_DECIMALS));
  });
});

describe("calcSizePercentage", () => {
  it("returns 0 when maxSize is undefined", () => {
    expect(calcSizePercentage(1000n, undefined)).toBe(0);
  });

  it("returns 0 when maxSize is 0", () => {
    expect(calcSizePercentage(1000n, 0n)).toBe(0);
  });

  it("returns 0 when currentSize is 0", () => {
    expect(calcSizePercentage(0n, 1000n)).toBe(0);
  });

  it("returns 100 when currentSize equals maxSize", () => {
    expect(calcSizePercentage(1000n, 1000n)).toBe(100);
  });

  it("returns ~50 when currentSize is half of maxSize", () => {
    const result = calcSizePercentage(500n, 1000n);
    expect(result).toBe(50);
  });

  it("clamps to 100 when currentSize exceeds maxSize", () => {
    expect(calcSizePercentage(1500n, 1000n)).toBe(100);
  });

  it("handles large BigInt values correctly", () => {
    const max = expandDecimals(1, 30);
    const current = max / 4n;
    expect(calcSizePercentage(current, max)).toBe(25);
  });
});

describe("calcSizeAmountByPercentage", () => {
  it("returns undefined when maxSize is undefined", () => {
    expect(calcSizeAmountByPercentage(50, undefined)).toBeUndefined();
  });

  it("returns undefined when maxSize is 0", () => {
    expect(calcSizeAmountByPercentage(50, 0n)).toBeUndefined();
  });

  it("returns exact maxSize at 100%", () => {
    const maxSize = 123456789n;
    expect(calcSizeAmountByPercentage(100, maxSize)).toBe(maxSize);
  });

  it("returns half at 50%", () => {
    const maxSize = 1000n;
    expect(calcSizeAmountByPercentage(50, maxSize)).toBe(500n);
  });

  it("returns 0 at 0%", () => {
    expect(calcSizeAmountByPercentage(0, 1000n)).toBe(0n);
  });

  it("rounds percentage to nearest integer", () => {
    const maxSize = 1000n;
    // 33.7% rounds to 34%
    expect(calcSizeAmountByPercentage(33.7, maxSize)).toBe(340n);
  });

  it("clamps negative percentage to 0", () => {
    expect(calcSizeAmountByPercentage(-10, 1000n)).toBe(0n);
  });

  it("clamps percentage above 100 to return maxSize", () => {
    const maxSize = 1000n;
    expect(calcSizeAmountByPercentage(150, maxSize)).toBe(maxSize);
  });
});

describe("calcMarginPercentage", () => {
  it("returns 0 when balance is undefined", () => {
    expect(calcMarginPercentage("100", undefined, 6)).toBe(0);
  });

  it("returns 0 when balance is 0", () => {
    expect(calcMarginPercentage("100", 0n, 6)).toBe(0);
  });

  it("returns 0 for empty input string", () => {
    expect(calcMarginPercentage("", 1000000n, 6)).toBe(0);
  });

  it("returns 0 for '0' input", () => {
    expect(calcMarginPercentage("0", 1000000n, 6)).toBe(0);
  });

  it("returns 100 when input equals full balance", () => {
    // USDC: 6 decimals, balance = 1000 USDC = 1_000_000_000 (10^9 / 10^3... wait)
    // Actually 1000 USDC = 1000 * 10^6 = 1_000_000_000
    const balance = 1000000000n; // 1000 USDC
    expect(calcMarginPercentage("1000", balance, 6)).toBe(100);
  });

  it("returns ~50 for half balance", () => {
    const balance = 1000000000n; // 1000 USDC
    expect(calcMarginPercentage("500", balance, 6)).toBe(50);
  });

  it("clamps to 100 when input exceeds balance", () => {
    const balance = 1000000000n; // 1000 USDC
    expect(calcMarginPercentage("2000", balance, 6)).toBe(100);
  });

  it("handles ETH decimals (18)", () => {
    const balance = expandDecimals(10, 18); // 10 ETH
    expect(calcMarginPercentage("5", balance, 18)).toBe(50);
  });
});

describe("calcMarginAmountByPercentage", () => {
  it("returns full balance at 100% (no decimal truncation)", () => {
    // 1000.123456 USDC
    const balance = 1000123456n;
    const result = calcMarginAmountByPercentage(100, balance, 6, undefined, true);
    expect(result).toBe("1000.123456");
  });

  it("returns zero amount at 0%", () => {
    const balance = 1000000000n; // 1000 USDC
    const result = calcMarginAmountByPercentage(0, balance, 6, undefined, true);
    expect(result).toBe("0");
  });

  it("returns half balance at 50%", () => {
    const balance = 1000000000n; // 1000 USDC
    const result = calcMarginAmountByPercentage(50, balance, 6, undefined, true);
    // 50% of 1000 USDC = 500 USDC = 500000000
    expect(result).toBe("500");
  });

  it("handles ETH decimals (18) at 100%", () => {
    const balance = expandDecimals(10, 18); // 10 ETH
    const result = calcMarginAmountByPercentage(100, balance, 18, undefined, false);
    expect(result).toBe("10");
  });

  it("formats partial percentages with limited decimals", () => {
    const balance = 1000000000n; // 1000 USDC
    const result = calcMarginAmountByPercentage(33, balance, 6, undefined, true);
    // 33% of 1000 USDC = 330 USDC
    expect(result).toBe("330");
  });

  it("does not throw on NaN percentage", () => {
    const balance = 1000000000n;
    expect(() => calcMarginAmountByPercentage(NaN, balance, 6, undefined, true)).not.toThrow();
    expect(calcMarginAmountByPercentage(NaN, balance, 6, undefined, true)).toBe("0");
  });

  it("does not throw on Infinity percentage", () => {
    const balance = 1000000000n;
    expect(() => calcMarginAmountByPercentage(Infinity, balance, 6, undefined, true)).not.toThrow();
  });

  it("does not throw on fractional percentage", () => {
    const balance = 1000000000n;
    expect(() => calcMarginAmountByPercentage(33.7, balance, 6, undefined, true)).not.toThrow();
    // 33.7 rounds to 34 → 34% of 1000 = 340
    expect(calcMarginAmountByPercentage(33.7, balance, 6, undefined, true)).toBe("340");
  });

  it("clamps negative percentage to 0", () => {
    const balance = 1000000000n;
    expect(calcMarginAmountByPercentage(-10, balance, 6, undefined, true)).toBe("0");
  });

  it("clamps percentage above 100 to full balance", () => {
    const balance = 1000000000n;
    const result = calcMarginAmountByPercentage(150, balance, 6, undefined, true);
    expect(result).toBe("1000");
  });
});

describe("calcMaxSizeDeltaInUsdByLeverage — resulting position margin cap", () => {
  const usdc = tokensData.USDC;

  // impact off and a single fee factor, so the check reduces to collateral vs pnl vs fees
  const marketInfo = makeMarketInfo({
    positionFeeFactorForBalanceWasImproved: FEE_FACTOR_007,
    positionFeeFactorForBalanceWasNotImproved: FEE_FACTOR_007,
    minCollateralFactorForOpenInterestLong: 0n,
    minCollateralFactorForOpenInterestShort: 0n,
    positionImpactFactorPositive: 0n,
    positionImpactFactorNegative: 0n,
    maxPositionImpactFactorPositive: 0n,
    maxPositionImpactFactorNegative: 0n,
    maxPositionImpactFactorForLiquidations: 0n,
    longInterestUsd: 0n,
    shortInterestUsd: 0n,
    longInterestInTokens: 0n,
    shortInterestInTokens: 0n,
  });

  const initialCollateralUsd = expandDecimals(1000, USD_DECIMALS);
  const minCollateralUsd = expandDecimals(1, USD_DECIMALS);

  /** 10 000 of size worth 7 000 at the oracle price → 3 000 of unrealized loss. */
  const losingPosition = {
    sizeInUsd: expandDecimals(10_000, USD_DECIMALS),
    collateralUsd: expandDecimals(4000, USD_DECIMALS),
    pendingBorrowingFeesUsd: 0n,
    pendingFundingFeesUsd: 0n,
    sizeInTokens: convertToTokenAmount(expandDecimals(7000, USD_DECIMALS), 18, ETH_PRICE)!,
    collateralAmount: expandDecimals(4000, usdc.decimals),
    pendingImpactAmount: 0n,
  };

  const baseParams = {
    marketInfo,
    initialCollateralUsd,
    markPrice: ETH_PRICE,
    toTokenDecimals: 18,
    isLong: true,
    longLiquidity: expandDecimals(100_000_000, USD_DECIMALS),
    shortLiquidity: expandDecimals(100_000_000, USD_DECIMALS),
    existingPosition: losingPosition,
    collateralToken: usdc,
    minCollateralUsd,
    userReferralInfo: undefined,
  };

  /**
   * Independent re-check of the contract predicate for a candidate size, mirroring the fee model
   * the control uses (impact off in this market) and the price the order would be evaluated at.
   */
  function isSizeDeltaAccepted(sizeDeltaUsd: bigint, params: CalcMaxSizeDeltaParams) {
    const evaluationPrice = params.indexPriceForEvaluation ?? ETH_PRICE;
    const sizeDeltaInTokens = convertToTokenAmountForIncrease(sizeDeltaUsd, 18, evaluationPrice, params.isLong)!;
    const { positionFeeUsd } = getPositionFee(
      marketInfo,
      sizeDeltaUsd,
      false,
      undefined,
      undefined,
      params.proDiscountFactor
    );
    const uiFeeUsd = applyFactor(sizeDeltaUsd, params.uiFeeFactor ?? 0n);
    const collateralDeltaUsd = (params.baseCollateralUsd ?? params.initialCollateralUsd) - positionFeeUsd - uiFeeUsd;
    const collateralDeltaAmount = convertToTokenAmount(collateralDeltaUsd, usdc.decimals, usdc.prices.minPrice)!;

    const state = getIncreaseResultingPositionMarginState({
      marketInfo,
      collateralToken: usdc,
      isLong: params.isLong,
      existingPosition: params.existingPosition && {
        sizeInUsd: params.existingPosition.sizeInUsd,
        sizeInTokens: params.existingPosition.sizeInTokens!,
        collateralAmount: params.existingPosition.collateralAmount!,
        pendingImpactAmount: params.existingPosition.pendingImpactAmount!,
      },
      sizeDeltaUsd,
      sizeDeltaInTokens,
      collateralDeltaAmount,
      minCollateralUsd,
      userReferralInfo: undefined,
      proDiscountFactor: params.proDiscountFactor,
      indexPriceForEvaluation: params.indexPriceForEvaluation,
    });

    return !state?.isLiquidatable;
  }

  function structuralOnlyBound(params: CalcMaxSizeDeltaParams) {
    return calcMaxSizeDeltaInUsdByLeverage({ ...params, collateralToken: undefined, minCollateralUsd: undefined });
  }

  function boundUsd(params: CalcMaxSizeDeltaParams) {
    const amount = calcMaxSizeDeltaInUsdByLeverage(params);
    return amount === undefined ? undefined : tokenAmountToUsd(amount, 18, params.indexPriceForEvaluation ?? ETH_PRICE);
  }

  it("lowers the structural bound when the existing loss makes it unreachable", () => {
    const capped = boundUsd(baseParams)!;
    const structural = tokenAmountToUsd(structuralOnlyBound(baseParams)!, 18, ETH_PRICE);

    expect(capped).toBeGreaterThan(0n);
    expect(capped).toBeLessThan(structural);
  });

  it("returns a size the contract check accepts, while a size just above it fails", () => {
    const capped = boundUsd(baseParams)!;

    expect(isSizeDeltaAccepted(capped, baseParams)).toBe(true);
    // 24 bisection steps resolve the cliff far finer than 1%
    expect(isSizeDeltaAccepted((capped * 101n) / 100n, baseParams)).toBe(false);
  });

  it("caps a TWAP at the size whose every part passes the sequential check PRO-4134", () => {
    const twap = {
      numberOfParts: 4,
      partDelaysSeconds: [0, 12_000, 24_000, 36_000],
      partGrossCollateralUsds: Array.from({ length: 4 }, () => initialCollateralUsd / 4n),
    };
    const capped = boundUsd({ ...baseParams, twap })!;

    const isSequenceAccepted = (sizeDeltaUsd: bigint) =>
      getIsTwapIncreaseSequenceSafe(
        getTwapIncreaseSequentialMarginState({
          ...twap,
          ...getTwapIncreasePartAmounts({ sizeDeltaUsd, pendingFeesUsd: 0n }, twap.numberOfParts),
          marketInfo,
          collateralToken: usdc,
          isLong: true,
          existingPosition: losingPosition,
          uiFeeFactor: 0n,
          minCollateralUsd,
          userReferralInfo: undefined,
        })
      );

    expect(capped).toBeGreaterThan(0n);
    expect(isSequenceAccepted(capped)).toBe(true);
    expect(isSequenceAccepted((capped * 101n) / 100n)).toBe(false);
  });

  it("returns undefined instead of the liquidity bound when no size passes the margin check", () => {
    // 10 000 of size worth 2 000 → 8 000 of unrealized loss eats the collateral entirely,
    // so the resulting position fails the margin check at any added size
    const doomedPosition = {
      ...losingPosition,
      sizeInTokens: convertToTokenAmount(expandDecimals(2000, USD_DECIMALS), 18, ETH_PRICE)!,
    };
    const params = {
      ...baseParams,
      existingPosition: doomedPosition,
      initialCollateralUsd: expandDecimals(100, USD_DECIMALS),
    };

    expect(structuralOnlyBound(params)).not.toBeUndefined();
    expect(calcMaxSizeDeltaInUsdByLeverage(params)).toBeUndefined();
  });

  it("leaves the structural bound untouched when the resulting position is healthy", () => {
    // no existing position → nothing but the fresh order's own leverage constrains the size
    const params = { ...baseParams, existingPosition: undefined };

    expect(boundUsd(params)).toBe(tokenAmountToUsd(structuralOnlyBound(params)!, 18, ETH_PRICE));
  });

  it("is monotone in the added margin", () => {
    const small = boundUsd(baseParams)!;
    const large = boundUsd({ ...baseParams, initialCollateralUsd: initialCollateralUsd * 2n })!;

    expect(large).toBeGreaterThan(small);
  });

  it("falls back to the structural bound without the full position state", () => {
    const structural = structuralOnlyBound(baseParams);

    for (const missing of ["sizeInTokens", "collateralAmount", "pendingImpactAmount"] as const) {
      const params = { ...baseParams, existingPosition: { ...losingPosition, [missing]: undefined } };

      expect(calcMaxSizeDeltaInUsdByLeverage(params)).toBe(structural);
    }
  });

  it("does not book a phantom loss on a limit resting below the market", () => {
    // the order is sized at its trigger, so evaluating it there leaves the fresh position flat;
    // converting at the mark instead would hand every candidate an instant 10% loss
    const triggerPrice = (ETH_PRICE * 90n) / 100n;
    const asMarket = { ...baseParams, existingPosition: undefined };
    const asLimit = { ...asMarket, indexPriceForEvaluation: triggerPrice };

    const marketCap = boundUsd(asMarket)!;
    const limitCap = boundUsd(asLimit)!;

    expect(limitCap).toBeGreaterThan((marketCap * 99n) / 100n);
    expect(limitCap).toBeLessThan((marketCap * 101n) / 100n);
  });

  it("keeps a stop resting above the market within the validation", () => {
    const triggerPrice = (ETH_PRICE * 110n) / 100n;
    const params = { ...baseParams, indexPriceForEvaluation: triggerPrice };

    const capped = boundUsd(params)!;

    expect(capped).toBeGreaterThan(0n);
    expect(isSizeDeltaAccepted(capped, params)).toBe(true);
    expect(isSizeDeltaAccepted((capped * 101n) / 100n, params)).toBe(false);
  });

  it("caps against the base collateral it is given, not the raw deposit", () => {
    // what the swap, the swap ui fee and the pending fees leave for the position
    const params = {
      ...baseParams,
      baseCollateralUsd: initialCollateralUsd - expandDecimals(300, USD_DECIMALS),
    };

    const capped = boundUsd(params)!;

    expect(capped).toBeLessThan(boundUsd(baseParams)!);
    expect(isSizeDeltaAccepted(capped, params)).toBe(true);
    expect(isSizeDeltaAccepted((capped * 101n) / 100n, params)).toBe(false);
  });

  it("charges the ui fee on every candidate size", () => {
    const params = { ...baseParams, uiFeeFactor: expandDecimals(1, 27) };

    const capped = boundUsd(params)!;

    expect(capped).toBeLessThan(boundUsd(baseParams)!);
    expect(isSizeDeltaAccepted(capped, params)).toBe(true);
    expect(isSizeDeltaAccepted((capped * 101n) / 100n, params)).toBe(false);
  });

  it("leaves more room to a pro tier account", () => {
    const params = { ...baseParams, proDiscountFactor: expandDecimals(5, 29) };

    const capped = boundUsd(params)!;

    expect(capped).toBeGreaterThan(boundUsd(baseParams)!);
    expect(isSizeDeltaAccepted(capped, params)).toBe(true);
  });

  it("caps a short position the same way", () => {
    const params = {
      ...baseParams,
      isLong: false,
      // a short holding more tokens than it sold is losing at the oracle price
      existingPosition: {
        ...losingPosition,
        sizeInTokens: convertToTokenAmount(expandDecimals(13_000, USD_DECIMALS), 18, ETH_PRICE)!,
      },
    };

    const capped = boundUsd(params)!;

    expect(capped).toBeGreaterThan(0n);
    expect(capped).toBeLessThan(tokenAmountToUsd(structuralOnlyBound(params)!, 18, ETH_PRICE));
    expect(isSizeDeltaAccepted(capped, params)).toBe(true);
  });
});
