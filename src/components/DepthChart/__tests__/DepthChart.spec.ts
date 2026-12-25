import { describe, expect, it } from "vitest";

import { USD_DECIMALS } from "config/factors";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { expandDecimals } from "lib/numbers";
import { GMSOL_PRECISION_SCALE } from "sdk/utils/gmsol/constants";

import { getDepthChartData } from "../DepthChart";

const BTC_PRICE = expandDecimals(90_000n, USD_DECIMALS);
const ONE_MILLION_USD = expandDecimals(1_000_000n, USD_DECIMALS);
const IMPACT_FACTOR = 10n ** 22n; // aligned to GMSOL_PRECISION_SCALE (10^10)
const IMPACT_EXPONENT = 2n * 10n ** 30n;

function createGmsolBtcMarketInfo(overrides: { longInterestUsd?: bigint; shortInterestUsd?: bigint } = {}) {
  const btcIndexToken = {
    address: "BtcTQYRj7HRRk7MwnWiTFj8rWqN2ALt2QYig4cSWqTbv",
    symbol: "BTC",
    name: "Bitcoin",
    decimals: 8,
    prices: {
      minPrice: BTC_PRICE,
      maxPrice: BTC_PRICE,
    },
  };

  return createMockMarketInfo(btcIndexToken, {
    tradeMath: "gmsol",
    marketTokenAddress: "Dqq58gS1TgRMDouUbdvhhzc51XXTNHG921WLxH9X2eB8",
    name: "BTC/USD [USDC-USDC]",
    longPoolAmount: expandDecimals(2_000_000n, 6),
    shortPoolAmount: expandDecimals(2_000_000n, 6),
    longInterestUsd: overrides.longInterestUsd ?? 0n,
    shortInterestUsd: overrides.shortInterestUsd ?? 0n,
    maxOpenInterestLong: ONE_MILLION_USD,
    maxOpenInterestShort: ONE_MILLION_USD,
    reserveFactorLong: 8n * 10n ** 29n,
    reserveFactorShort: 8n * 10n ** 29n,
    openInterestReserveFactorLong: 8n * 10n ** 29n,
    openInterestReserveFactorShort: 8n * 10n ** 29n,
    positionImpactFactorPositive: IMPACT_FACTOR - (IMPACT_FACTOR % GMSOL_PRECISION_SCALE),
    positionImpactFactorNegative: IMPACT_FACTOR - (IMPACT_FACTOR % GMSOL_PRECISION_SCALE),
    positionImpactExponentFactorPositive: IMPACT_EXPONENT,
    positionImpactExponentFactorNegative: IMPACT_EXPONENT,
    maxPositionImpactFactorPositive: 10n ** 28n,
    maxPositionImpactFactorNegative: 10n ** 28n,
    maxPositionImpactFactorForLiquidations: 10n ** 28n,
  });
}

describe("DepthChart", () => {
  describe("getDepthChartData", () => {
    it("keeps Solana BTC/USD execution prices smooth at $1 and within the x-axis domain", () => {
      const marketInfo = createGmsolBtcMarketInfo();
      const chartData = getDepthChartData(marketInfo, 1, false);

      expect(chartData).toBeDefined();
      const { data, leftMaxExecutionPrice, rightMaxExecutionPrice } = chartData!;
      expect(data.length).toBeGreaterThan(2);

      // Before the fix, integer-satoshi rounding at $1 of BTC ($90k, 8 decimals) shifted
      // the short execution price to ~$89,928.06 (-$71.94) and the long execution price to
      // ~$90,009.00 (+$9.00), expanding Recharts' X axis domain while leaving ticks bunched
      // near the junction. With continuous ratio math, $1 deviates only by its tiny real impact.
      const dollarPoints = data.filter((point) => point.sizeBigInt === expandDecimals(1n, USD_DECIMALS));
      expect(dollarPoints).toHaveLength(2);
      const maxOneDollarDeviation = expandDecimals(1n, USD_DECIMALS);
      for (const point of dollarPoints) {
        const deviation =
          point.executionPriceBigInt > BTC_PRICE
            ? point.executionPriceBigInt - BTC_PRICE
            : BTC_PRICE - point.executionPriceBigInt;
        expect(deviation).toBeLessThan(maxOneDollarDeviation);
      }

      for (const point of data) {
        expect(point.executionPriceBigInt).toBeGreaterThanOrEqual(leftMaxExecutionPrice);
        expect(point.executionPriceBigInt).toBeLessThanOrEqual(rightMaxExecutionPrice);
      }
    });

    it.each([
      {
        label: "short-heavy OI (both curves left of oracle price)",
        longInterestUsd: expandDecimals(180_000n, USD_DECIMALS),
        shortInterestUsd: expandDecimals(820_000n, USD_DECIMALS),
        expectedSide: "left" as const,
      },
      {
        label: "long-heavy OI (both curves right of oracle price)",
        longInterestUsd: expandDecimals(820_000n, USD_DECIMALS),
        shortInterestUsd: expandDecimals(180_000n, USD_DECIMALS),
        expectedSide: "right" as const,
      },
    ])(
      "keeps the oracle price inside bounds with padding for $label",
      ({ longInterestUsd, shortInterestUsd, expectedSide }) => {
        const marketInfo = createGmsolBtcMarketInfo({ longInterestUsd, shortInterestUsd });
        const chartData = getDepthChartData(marketInfo, 20, false);

        expect(chartData).toBeDefined();
        const { data, leftMaxExecutionPrice, rightMaxExecutionPrice } = chartData!;
        expect(data.length).toBeGreaterThan(2);

        let minPointPrice = data[0].executionPriceBigInt;
        let maxPointPrice = data[0].executionPriceBigInt;
        for (const point of data) {
          if (point.executionPriceBigInt < minPointPrice) minPointPrice = point.executionPriceBigInt;
          if (point.executionPriceBigInt > maxPointPrice) maxPointPrice = point.executionPriceBigInt;
        }

        if (expectedSide === "right") {
          expect(minPointPrice).toBeGreaterThan(BTC_PRICE);
          expect(leftMaxExecutionPrice).toBeLessThan(BTC_PRICE);
          expect(BTC_PRICE - leftMaxExecutionPrice).toBeGreaterThanOrEqual((maxPointPrice - BTC_PRICE) / 10n);
        } else {
          expect(maxPointPrice).toBeLessThan(BTC_PRICE);
          expect(rightMaxExecutionPrice).toBeGreaterThan(BTC_PRICE);
          expect(rightMaxExecutionPrice - BTC_PRICE).toBeGreaterThanOrEqual((BTC_PRICE - minPointPrice) / 10n);
        }
      }
    );
  });
});
