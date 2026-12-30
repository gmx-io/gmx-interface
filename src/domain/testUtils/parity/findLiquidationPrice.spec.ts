import { expect, it } from "vitest";

import { findLiquidationPrice } from "./findLiquidationPrice";

const usd = (value: number) => BigInt(value) * 10n ** 30n;

const find = (p: { isLong: boolean; appPrice: number; isLiquidatableAt: (indexPrice: bigint) => boolean }) =>
  findLiquidationPrice({
    appPrice: usd(p.appPrice),
    markPrice: usd(2_000),
    maxDistanceBps: 5_000n,
    isLong: p.isLong,
    isLiquidatableAt: async (indexPrice) => p.isLiquidatableAt(indexPrice),
  });

it.each([
  { isLong: true, truePrice: 2_160 },
  { isLong: true, truePrice: 2_990 },
  { isLong: false, truePrice: 1_840 },
  { isLong: false, truePrice: 1_010 },
])("doesn't confirm the mark when the true price is $truePrice, long: $isLong", async ({ isLong, truePrice }) => {
  const isLiquidatableAt = (price: bigint) => (isLong ? price < usd(truePrice) : price > usd(truePrice));

  expect(await find({ isLong, appPrice: 2_000, isLiquidatableAt })).toBeUndefined();
});

it.each([true, false])("gives the mark for a position liquidatable at every price, long: %s", async (isLong) => {
  expect(await find({ isLong, appPrice: 2_000, isLiquidatableAt: () => true })).toBe(usd(2_000));
});

it("bisects the price inside the bracket", async () => {
  const price = await find({
    isLong: true,
    appPrice: 2_000,
    isLiquidatableAt: (indexPrice) => indexPrice < usd(2_060),
  });

  expect(Number(price! / 10n ** 24n) / 1e6).toBeCloseTo(2_060, 2);
});
