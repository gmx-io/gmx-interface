import { describe, expect, it } from "vitest";

import { mockMarketsInfoData, mockTokensData } from "test/mock";
import { expandDecimals, USD_DECIMALS } from "utils/numbers";
import { OrderType } from "utils/orders/types";
import {
  getDecreaseExecutionPrice,
  getIncreaseEvaluationIndexPrice,
  getIncreaseExecutionPrice,
  getIsIncreaseOrderExecutableNow,
  getMarkPrice,
  getOrderThresholdType,
  getShouldUseMaxPrice,
} from "utils/prices";
import { TokenPrices } from "utils/tokens/types";
import { TriggerThresholdType } from "utils/trade/types";

describe("getMarkPrice", () => {
  it("returns maxPrice if getShouldUseMaxPrice => true", () => {
    const prices: TokenPrices = { minPrice: 1000n, maxPrice: 1500n };
    // isIncrease=true, isLong=true => getShouldUseMaxPrice => true
    const result = getMarkPrice({ prices, isIncrease: true, isLong: true });
    expect(result).toBe(1500n);
  });

  it("returns minPrice if getShouldUseMaxPrice => false", () => {
    const prices: TokenPrices = { minPrice: 1000n, maxPrice: 1500n };
    // isIncrease=false, isLong=true => getShouldUseMaxPrice => false
    const result = getMarkPrice({ prices, isIncrease: false, isLong: true });
    expect(result).toBe(1000n);
  });
});

describe("getShouldUseMaxPrice", () => {
  it("returns isLong if isIncrease=true", () => {
    // isIncrease=true => return isLong
    expect(getShouldUseMaxPrice(true, true)).toBe(true);
    expect(getShouldUseMaxPrice(true, false)).toBe(false);
  });

  it("returns !isLong if isIncrease=false", () => {
    // isIncrease=false => return !isLong
    expect(getShouldUseMaxPrice(false, true)).toBe(false);
    expect(getShouldUseMaxPrice(false, false)).toBe(true);
  });
});

describe("getTriggerThresholdType", () => {
  it("returns Below for LimitIncrease when isLong=true", () => {
    const result = getOrderThresholdType(OrderType.LimitIncrease, true);
    expect(result).toBe(TriggerThresholdType.Below);
  });

  it("returns Above for LimitIncrease when isLong=false", () => {
    const result = getOrderThresholdType(OrderType.LimitIncrease, false);
    expect(result).toBe(TriggerThresholdType.Above);
  });

  it("returns Above for LimitDecrease when isLong=true", () => {
    const result = getOrderThresholdType(OrderType.LimitDecrease, true);
    expect(result).toBe(TriggerThresholdType.Above);
  });

  it("returns Below for LimitDecrease when isLong=false", () => {
    const result = getOrderThresholdType(OrderType.LimitDecrease, false);
    expect(result).toBe(TriggerThresholdType.Below);
  });

  it("returns Below for StopLossDecrease when isLong=true", () => {
    const result = getOrderThresholdType(OrderType.StopLossDecrease, true);
    expect(result).toBe(TriggerThresholdType.Below);
  });

  it("returns Above for StopLossDecrease when isLong=false", () => {
    const result = getOrderThresholdType(OrderType.StopLossDecrease, false);
    expect(result).toBe(TriggerThresholdType.Above);
  });

  it("returns Above for StopMarketIncrease when isLong=true", () => {
    const result = getOrderThresholdType(OrderType.StopIncrease, true);
    expect(result).toBe(TriggerThresholdType.Above);
  });

  it("returns Below for StopMarketIncrease when isLong=false", () => {
    const result = getOrderThresholdType(OrderType.StopIncrease, false);
    expect(result).toBe(TriggerThresholdType.Below);
  });

  it("returns undefined for invalid order type", () => {
    const result = getOrderThresholdType("SomeInvalidType" as unknown as OrderType, true);
    expect(result).toBeUndefined();
  });
});

describe("getIsIncreaseOrderExecutableNow", () => {
  const prices: TokenPrices = { minPrice: 1000n, maxPrice: 1100n };

  it("is always true for a market increase, regardless of the trigger price", () => {
    expect(
      getIsIncreaseOrderExecutableNow({
        orderType: OrderType.MarketIncrease,
        isLong: true,
        triggerPrice: undefined,
        indexTokenPrices: prices,
      })
    ).toBe(true);
  });

  it("is false without a usable trigger price", () => {
    for (const triggerPrice of [undefined, 0n, -1n]) {
      expect(
        getIsIncreaseOrderExecutableNow({
          orderType: OrderType.LimitIncrease,
          isLong: true,
          triggerPrice,
          indexTokenPrices: prices,
        })
      ).toBe(false);
    }
  });

  it("is false for order types that are not increases", () => {
    expect(
      getIsIncreaseOrderExecutableNow({
        orderType: OrderType.LimitDecrease,
        isLong: true,
        triggerPrice: 5000n,
        indexTokenPrices: prices,
      })
    ).toBe(false);

    expect(
      getIsIncreaseOrderExecutableNow({
        orderType: undefined,
        isLong: true,
        triggerPrice: 5000n,
        indexTokenPrices: prices,
      })
    ).toBe(false);
  });

  // a long limit increase buys at maxPrice, so it triggers once the max price falls to the trigger
  it.each([
    ["long, max above the trigger", true, 1099n, false],
    ["long, max exactly at the trigger", true, 1100n, true],
    ["long, max below the trigger", true, 1101n, true],
    // a short limit increase sells at minPrice, so it triggers once the min price rises to the trigger
    ["short, min below the trigger", false, 1001n, false],
    ["short, min exactly at the trigger", false, 1000n, true],
    ["short, min above the trigger", false, 999n, true],
  ])("LimitIncrease — %s", (_name, isLong, triggerPrice, expected) => {
    expect(
      getIsIncreaseOrderExecutableNow({
        orderType: OrderType.LimitIncrease,
        isLong,
        triggerPrice,
        indexTokenPrices: prices,
      })
    ).toBe(expected);
  });

  it.each([
    ["long, max below the trigger", true, 1101n, false],
    ["long, max exactly at the trigger", true, 1100n, true],
    ["long, max above the trigger", true, 1099n, true],
    ["short, min above the trigger", false, 999n, false],
    ["short, min exactly at the trigger", false, 1000n, true],
    ["short, min below the trigger", false, 1001n, true],
  ])("StopIncrease — %s", (_name, isLong, triggerPrice, expected) => {
    expect(
      getIsIncreaseOrderExecutableNow({
        orderType: OrderType.StopIncrease,
        isLong,
        triggerPrice,
        indexTokenPrices: prices,
      })
    ).toBe(expected);
  });
});

describe("getIncreaseEvaluationIndexPrice", () => {
  it("keeps current prices for a market increase", () => {
    expect(
      getIncreaseEvaluationIndexPrice({
        orderType: OrderType.MarketIncrease,
        triggerPrice: undefined,
      })
    ).toBeUndefined();

    expect(
      getIncreaseEvaluationIndexPrice({
        orderType: OrderType.MarketIncrease,
        triggerPrice: 1000n,
      })
    ).toBeUndefined();
  });

  it("keeps current prices without a usable trigger price", () => {
    for (const triggerPrice of [undefined, 0n, -1n]) {
      expect(
        getIncreaseEvaluationIndexPrice({
          orderType: OrderType.LimitIncrease,
          triggerPrice,
        })
      ).toBeUndefined();
    }
  });

  it.each([
    // amounts are always sized at the trigger price, so the evaluation stays there as well —
    // including the window where the order is already executable (prices 1000 / 1100)
    [OrderType.LimitIncrease, 900n, 900n],
    [OrderType.LimitIncrease, 1200n, 1200n],
    [OrderType.StopIncrease, 1200n, 1200n],
    [OrderType.StopIncrease, 900n, 900n],
  ])("orderType=%s trigger=%s → %s", (orderType, triggerPrice, expected) => {
    expect(getIncreaseEvaluationIndexPrice({ orderType, triggerPrice })).toBe(expected);
  });
});

describe("execution price", () => {
  const usd = (value: number) => expandDecimals(value, USD_DECIMALS);
  const tokensData = mockTokensData({ ETH: { prices: { minPrice: usd(1990), maxPrice: usd(2000) } } });
  const marketInfo = mockMarketsInfoData(tokensData, ["ETH-ETH-USDC"])["ETH-ETH-USDC"];
  // contract prices are per wei, so whole USD prices carry 18 more decimals here
  const perWei = (price: bigint) => price * 10n ** 18n;

  // PositionUtils.getExecutionPriceForIncrease by hand for a $5,000 increase: tokens at the max (long) or min (short)
  // price, a positive impact in tokens at the max price rounded down, a negative one at the min price rounded up
  it.each([
    { isLong: true, indexPrice: usd(2000), impactUsd: -usd(1000), expected: perWei(2503144654088050n) },
    { isLong: false, indexPrice: usd(1990), impactUsd: usd(100), expected: perWei(2030405060708091n) },
    { isLong: false, indexPrice: usd(1990), impactUsd: -usd(100), expected: perWei(1950980392156862n) },
    { isLong: true, indexPrice: usd(2000), impactUsd: -usd(5000), expected: undefined },
  ])("increase, long $isLong, impact $impactUsd", ({ isLong, indexPrice, impactUsd, expected }) => {
    expect(
      getIncreaseExecutionPrice({
        marketInfo,
        isLimit: false,
        isLong,
        indexPrice,
        sizeDeltaUsd: usd(5000),
        priceImpactDeltaUsd: impactUsd,
      })
    ).toBe(expected);
  });

  // BaseOrderUtils.getExecutionPriceForDecrease: $10,000 / 4 ETH is an entry price of $2,500, so a -$100 impact on a
  // $5,000 close moves the price by 100 / 5,000 × 2,500 = $50
  it.each([
    { isLong: true, indexPrice: usd(1990), impactUsd: -usd(100), position: true, expected: usd(1940) },
    { isLong: false, indexPrice: usd(2000), impactUsd: -usd(100), position: true, expected: usd(2050) },
    { isLong: true, indexPrice: usd(1990), impactUsd: -usd(6000), position: true, expected: undefined },
    { isLong: true, indexPrice: usd(1990), impactUsd: -usd(100), position: false, expected: undefined },
  ])("decrease, long $isLong, impact $impactUsd", ({ isLong, indexPrice, impactUsd, position, expected }) => {
    expect(
      getDecreaseExecutionPrice({
        marketInfo,
        isLong,
        indexPrice,
        sizeDeltaUsd: usd(5000),
        positionSizeInUsd: position ? usd(10_000) : undefined,
        positionSizeInTokens: position ? expandDecimals(4, 18) : undefined,
        priceImpactDeltaUsd: impactUsd,
      })
    ).toBe(expected);
  });
});
