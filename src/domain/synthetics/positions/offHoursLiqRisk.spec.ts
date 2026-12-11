// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import { mockPositionInfo } from "domain/synthetics/testUtils/mocks";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { USDC_ADDRESS } from "domain/testUtils/mockTokens";
import { expandDecimals } from "lib/numbers";

import { getPositionOffHoursLiqRisk, isTradeboxOffHoursLiqRisk } from "./offHoursLiqRisk";
import { getEstimatedLiquidationTimeInHours } from "./utils";

const GOLD = "0x0Df2BE76F517BCF0000AbfFcB6344B3b2aC4Cc4f";
const ACCOUNT = "0x1111111111111111111111111111111111111111";
const MIN_COLLATERAL_USD = expandDecimals(1, 30); // $1
const SIZE_USD = expandDecimals(20_000, 30); // $20k @ $2000 mark
const SIZE_IN_TOKENS = expandDecimals(10, 18);
const SOFT_LIQUIDATION_HOURS = 24 * 7;

function offHoursMarket() {
  return {
    ...createMockMarketInfo(),
    marketTokenAddress: GOLD,
    borrowingFactorPerSecondForLongs: expandDecimals(14, 21),
    borrowingFactorPerSecondForShorts: expandDecimals(14, 21),
  };
}

function nonOffHoursMarket() {
  return {
    ...createMockMarketInfo(),
    borrowingFactorPerSecondForLongs: expandDecimals(14, 21),
    borrowingFactorPerSecondForShorts: expandDecimals(14, 21),
  };
}

function zeroFeeOffHoursMarket() {
  return { ...createMockMarketInfo(), marketTokenAddress: GOLD };
}

function goldLong(marketInfo: ReturnType<typeof offHoursMarket>, collateralUsd: bigint) {
  return mockPositionInfo(
    {
      marketInfo,
      collateralTokenAddress: USDC_ADDRESS,
      account: ACCOUNT,
      isLong: true,
      sizeInUsd: SIZE_USD,
      collateralUsd,
    },
    { netValue: collateralUsd, sizeInTokens: SIZE_IN_TOKENS }
  );
}

describe("getPositionOffHoursLiqRisk", () => {
  it("does not warn for a well-collateralized position (still safe off-hours)", () => {
    const { showWarning } = getPositionOffHoursLiqRisk({
      chainId: ARBITRUM,
      position: goldLong(offHoursMarket(), expandDecimals(10_000, 30)),
      minCollateralUsd: MIN_COLLATERAL_USD,
      userReferralInfo: undefined,
      proDiscountFactor: undefined,
    });
    expect(showWarning).toBe(false);
  });

  it("warns when the off-hours config pushes time-to-liquidation into the zone while on-hours is safe", () => {
    const position = goldLong(offHoursMarket(), expandDecimals(350, 30));

    expect(getEstimatedLiquidationTimeInHours(position, MIN_COLLATERAL_USD)).toBeGreaterThanOrEqual(
      SOFT_LIQUIDATION_HOURS
    );

    const result = getPositionOffHoursLiqRisk({
      chainId: ARBITRUM,
      position,
      minCollateralUsd: MIN_COLLATERAL_USD,
      userReferralInfo: undefined,
      proDiscountFactor: undefined,
    });
    expect(result.showWarning).toBe(true);
    expect(result.offHoursLiqPrice).toBeDefined();
  });

  it("warns at high leverage even when the on-hours config is already at risk", () => {
    const position = goldLong(offHoursMarket(), expandDecimals(250, 30));

    expect(getEstimatedLiquidationTimeInHours(position, MIN_COLLATERAL_USD)).toBeLessThan(SOFT_LIQUIDATION_HOURS);

    const { showWarning } = getPositionOffHoursLiqRisk({
      chainId: ARBITRUM,
      position,
      minCollateralUsd: MIN_COLLATERAL_USD,
      userReferralInfo: undefined,
      proDiscountFactor: undefined,
    });
    expect(showWarning).toBe(true);
  });

  it("warns when off-hours under-collateralizes the position even with zero fees (criterion a)", () => {
    const undercollateralized = getPositionOffHoursLiqRisk({
      chainId: ARBITRUM,
      position: goldLong(zeroFeeOffHoursMarket(), expandDecimals(400, 30)),
      minCollateralUsd: MIN_COLLATERAL_USD,
      userReferralInfo: undefined,
      proDiscountFactor: undefined,
    });
    expect(undercollateralized.showWarning).toBe(true);

    const safe = getPositionOffHoursLiqRisk({
      chainId: ARBITRUM,
      position: goldLong(zeroFeeOffHoursMarket(), expandDecimals(10_000, 30)),
      minCollateralUsd: MIN_COLLATERAL_USD,
      userReferralInfo: undefined,
      proDiscountFactor: undefined,
    });
    expect(safe.showWarning).toBe(false);
  });

  it("returns no warning for non-off-hours markets", () => {
    const { showWarning } = getPositionOffHoursLiqRisk({
      chainId: ARBITRUM,
      position: goldLong(nonOffHoursMarket(), expandDecimals(800, 30)),
      minCollateralUsd: MIN_COLLATERAL_USD,
      userReferralInfo: undefined,
      proDiscountFactor: undefined,
    });
    expect(showWarning).toBe(false);
  });
});

describe("isTradeboxOffHoursLiqRisk", () => {
  it("warns when the resulting off-hours position enters the liquidation-risk zone", () => {
    expect(
      isTradeboxOffHoursLiqRisk({
        chainId: ARBITRUM,
        marketInfo: offHoursMarket(),
        isLong: true,
        nextSizeInUsd: SIZE_USD,
        nextSizeInTokens: SIZE_IN_TOKENS,
        nextCollateralUsd: expandDecimals(350, 30),
        minCollateralUsd: MIN_COLLATERAL_USD,
      })
    ).toBe(true);
  });

  it("warns at high leverage where the on-hours config is also at risk", () => {
    expect(
      isTradeboxOffHoursLiqRisk({
        chainId: ARBITRUM,
        marketInfo: offHoursMarket(),
        isLong: true,
        nextSizeInUsd: SIZE_USD,
        nextSizeInTokens: SIZE_IN_TOKENS,
        nextCollateralUsd: expandDecimals(250, 30),
        minCollateralUsd: MIN_COLLATERAL_USD,
      })
    ).toBe(true);
  });

  it("warns when off-hours under-collateralizes a zero-fee market (criterion a)", () => {
    expect(
      isTradeboxOffHoursLiqRisk({
        chainId: ARBITRUM,
        marketInfo: zeroFeeOffHoursMarket(),
        isLong: true,
        nextSizeInUsd: SIZE_USD,
        nextSizeInTokens: SIZE_IN_TOKENS,
        nextCollateralUsd: expandDecimals(400, 30),
        minCollateralUsd: MIN_COLLATERAL_USD,
      })
    ).toBe(true);
  });

  it("does not warn for a well-collateralized resulting position", () => {
    expect(
      isTradeboxOffHoursLiqRisk({
        chainId: ARBITRUM,
        marketInfo: offHoursMarket(),
        isLong: true,
        nextSizeInUsd: SIZE_USD,
        nextSizeInTokens: SIZE_IN_TOKENS,
        nextCollateralUsd: expandDecimals(10_000, 30),
        minCollateralUsd: MIN_COLLATERAL_USD,
      })
    ).toBe(false);
  });

  it("does not warn for non-off-hours markets", () => {
    expect(
      isTradeboxOffHoursLiqRisk({
        chainId: ARBITRUM,
        marketInfo: nonOffHoursMarket(),
        isLong: true,
        nextSizeInUsd: SIZE_USD,
        nextSizeInTokens: SIZE_IN_TOKENS,
        nextCollateralUsd: expandDecimals(800, 30),
        minCollateralUsd: MIN_COLLATERAL_USD,
      })
    ).toBe(false);
  });
});
