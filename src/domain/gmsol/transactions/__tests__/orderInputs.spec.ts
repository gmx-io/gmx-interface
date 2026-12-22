import { maxUint256 } from "viem";
import { describe, expect, it } from "vitest";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";

import { assertGmsolTokenSwapPath, toGmsolOrderParams, toGmsolUpdateParams } from "../orderInputs";
import { order } from "./orderFixtures";

describe("orderInputs", () => {
  describe("increase swap routes", () => {
    const wbtc = "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh";
    const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const wsol = GMSOL_NATIVE_TOKEN.wrappedAddress!;
    const wsolUsdc = GMSOL_MARKETS.find((item) => item.longTokenAddress === wsol && item.shortTokenAddress === usdc)!;
    const wbtcUsdc = GMSOL_MARKETS.find(
      (item) =>
        [item.longTokenAddress, item.shortTokenAddress].includes(wbtc) &&
        [item.longTokenAddress, item.shortTokenAddress].includes(usdc)
    )!;

    it("accepts connected one- and two-market pay-token routes", () => {
      expect(
        assertGmsolTokenSwapPath({ payToken: usdc, outToken: wbtc, swapPath: [wbtcUsdc.marketTokenAddress] })
      ).toEqual([wbtcUsdc]);
      expect(
        assertGmsolTokenSwapPath({
          payToken: wsol,
          outToken: wbtc,
          swapPath: [wsolUsdc.marketTokenAddress, wbtcUsdc.marketTokenAddress],
        })
      ).toEqual([wsolUsdc, wbtcUsdc]);
    });

    it("rejects disconnected routes and routes that end in a different collateral", () => {
      expect(() =>
        assertGmsolTokenSwapPath({
          payToken: wsol,
          outToken: wbtc,
          swapPath: [wbtcUsdc.marketTokenAddress],
        })
      ).toThrow(/connected/);
      expect(() =>
        assertGmsolTokenSwapPath({
          payToken: usdc,
          outToken: wbtc,
          swapPath: [wbtcUsdc.marketTokenAddress, wsolUsdc.marketTokenAddress],
        })
      ).toThrow(/connected|output/);
    });
  });

  describe("create order inputs", () => {
    it.each([
      ["MarketIncrease", 0n, 0n],
      ["MarketDecrease", 0n, 0n],
      ["LimitIncrease", 0n, 1000000n],
      ["LimitDecrease", 0n, 1000000n],
      ["StopLossDecrease", 0n, 1000000n],
    ] as const)("rejects %s with size %s and collateral %s TRD-83", (kind, sizeDeltaUsd, collateralDeltaAmount) => {
      expect(() => toGmsolOrderParams({ ...order(kind), sizeDeltaUsd, collateralDeltaAmount })).toThrow(
        "Order size or collateral must be positive"
      );
    });

    it.each([true, false])("omits an unlimited limit increase bound (isLong=%s) FESOL-56", (isLong) => {
      expect(
        toGmsolOrderParams({ ...order("LimitIncrease", isLong), acceptablePrice: isLong ? maxUint256 : 0n })
          .acceptable_price
      ).toBeUndefined();
    });

    it.each([true, false])("requires a finite positive market increase bound (isLong=%s) FESOL-56", (isLong) => {
      expect(() => toGmsolOrderParams({ ...order("MarketIncrease", isLong), acceptablePrice: 0n })).toThrow(
        /finite positive/
      );
    });
  });

  describe("update order inputs", () => {
    const changes = {
      kind: "LimitIncrease" as const,
      indexTokenDecimals: 8,
      isLong: true,
      sizeDeltaUsd: undefined,
      acceptablePrice: undefined,
      triggerPrice: undefined,
      minOutput: 1234567n,
      validFromTs: undefined,
    };

    it("preserves token versus USD minimum-output units FESOL-56", () => {
      expect(toGmsolUpdateParams(changes).min_output).toBe(1234567n);
      expect(toGmsolUpdateParams({ ...changes, kind: "LimitDecrease", minOutput: 10n ** 30n }).min_output).toBe(
        10n ** 20n
      );
    });

    it("rejects a size edit below the smallest gmsol unit FESOL-56", () => {
      expect(() => toGmsolUpdateParams({ ...changes, sizeDeltaUsd: 1n })).toThrow(/smallest gmsol unit/);
    });

    it.each([
      ["MarketIncrease", true, 100_000_000_000_000_000n, 90_000_000_000_000_000n],
      ["MarketIncrease", false, 100_000_000_000_000_001n, 90_000_000_000_000_001n],
      ["LimitIncrease", true, 100_000_000_000_000_000n, 90_000_000_000_000_000n],
      ["LimitIncrease", false, 100_000_000_000_000_001n, 90_000_000_000_000_001n],
      ["MarketDecrease", true, 100_000_000_000_000_001n, 90_000_000_000_000_000n],
      ["MarketDecrease", false, 100_000_000_000_000_000n, 90_000_000_000_000_001n],
      ["LimitDecrease", true, 100_000_000_000_000_001n, 90_000_000_000_000_001n],
      ["LimitDecrease", false, 100_000_000_000_000_000n, 90_000_000_000_000_000n],
      ["StopLossDecrease", true, 100_000_000_000_000_001n, 90_000_000_000_000_000n],
      ["StopLossDecrease", false, 100_000_000_000_000_000n, 90_000_000_000_000_001n],
    ] as const)(
      "rounds edited acceptable and trigger prices for %s (isLong=%s) FESOL-56",
      (kind, isLong, acceptable, trigger) => {
        // At 8 decimals a gmsol unit price is the app price divided by 10^18; both prices leave a remainder.
        const acceptablePrice = 100_000n * 10n ** 30n + 3n * 10n ** 17n;
        const triggerPrice = 90_000n * 10n ** 30n + 7n * 10n ** 17n;
        const params = toGmsolUpdateParams({
          kind,
          indexTokenDecimals: 8,
          isLong,
          sizeDeltaUsd: undefined,
          acceptablePrice,
          triggerPrice,
          minOutput: undefined,
          validFromTs: undefined,
        });
        expect([params.acceptable_price, params.trigger_price], `${kind} ${isLong ? "long" : "short"}`).toEqual([
          acceptable,
          trigger,
        ]);
      }
    );
  });
});
