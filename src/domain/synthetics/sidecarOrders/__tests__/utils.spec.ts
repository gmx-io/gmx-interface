// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import { USD_DECIMALS } from "config/factors";
import { DecreasePositionSwapType, type PositionOrderInfo } from "domain/synthetics/orders";
import type { PositionInfo } from "domain/synthetics/positions";
import { expandDecimals, MaxUint256 } from "lib/numbers";

import type { SidecarSlTpOrderEntry } from "../types";
import {
  getDefaultEntryField,
  getInlineDecreaseSwapType,
  handleEntryError,
  MAX_PERCENTAGE,
  PERCENTAGE_DECIMALS,
  prepareInitialEntries,
} from "../utils";

describe("prepareInitialEntries", () => {
  const positionSizeUsd = expandDecimals(1000, 30);
  const triggerPrice = expandDecimals(5000, 30);

  function makeOrder(sizeDeltaUsd: bigint) {
    return {
      sizeDeltaUsd,
      triggerPrice,
    } as unknown as PositionOrderInfo;
  }

  it("keeps only full-close orders when requested", () => {
    const entries = prepareInitialEntries({
      positionOrders: [makeOrder(expandDecimals(500, 30)), makeOrder(MaxUint256)],
      sort: "desc",
      positionSizeUsd,
      onlyFullPositionClose: true,
    });

    expect(entries).toHaveLength(1);
    expect(entries?.[0].sizeUsd.value).toBe(positionSizeUsd);
    expect(entries?.[0].percentage?.value).toBe(MAX_PERCENTAGE);
    expect(entries?.[0].mode).toBe("keepPercentage");
  });

  it("keeps the fixed order size when a position grows SEC-51", () => {
    const entries = prepareInitialEntries({
      positionOrders: [makeOrder(positionSizeUsd)],
      sort: "desc",
      positionSizeUsd,
      onlyFullPositionClose: true,
    });

    expect(entries).toHaveLength(1);
    expect(entries?.[0].sizeUsd.value).toBe(positionSizeUsd);
    expect(entries?.[0].mode).toBe("keepSize");
  });
});

describe("getInlineDecreaseSwapType", () => {
  const tokenA = { address: "0x0000000000000000000000000000000000000001", symbol: "A" };
  const tokenB = { address: "0x0000000000000000000000000000000000000002", symbol: "B" };
  const splitablePosition = { pnlToken: tokenA, collateralToken: tokenB } as unknown as PositionInfo;
  const sameTokenPosition = { pnlToken: tokenA, collateralToken: tokenA } as unknown as PositionInfo;

  it("returns NoSwap when PnL and collateral tokens differ", () => {
    expect(getInlineDecreaseSwapType(splitablePosition)).toBe(DecreasePositionSwapType.NoSwap);
  });

  it("returns undefined when PnL and collateral tokens are equivalent", () => {
    expect(getInlineDecreaseSwapType(sameTokenPosition)).toBeUndefined();
  });

  it("returns undefined when the position is undefined", () => {
    expect(getInlineDecreaseSwapType(undefined)).toBeUndefined();
  });
});

describe("handleEntryError liquidation-price warning", () => {
  const markPrice = expandDecimals(74, 30);
  const longLiq = expandDecimals(63, 30);
  const shortLiq = expandDecimals(80, 30);

  function makeSlTpEntry(priceValue: bigint): SidecarSlTpOrderEntry {
    return {
      id: "test",
      price: getDefaultEntryField(USD_DECIMALS, { value: priceValue }),
      sizeUsd: getDefaultEntryField(USD_DECIMALS, { value: expandDecimals(1000, 30) }),
      percentage: getDefaultEntryField(PERCENTAGE_DECIMALS, { value: MAX_PERCENTAGE }),
      mode: "keepPercentage",
      order: null,
      txnType: "create",
      increaseAmounts: undefined,
      decreaseAmounts: undefined,
    };
  }

  it("sets a non-blocking warning for a long SL trigger at or below the liquidation price", () => {
    const result = handleEntryError(makeSlTpEntry(expandDecimals(60, 30)), "sl", {
      liqPrice: longLiq,
      markPrice,
      isLong: true,
      isLimit: false,
      isExistingPosition: true,
    });

    expect(result.price.warning).toBeTruthy();
    expect(result.price.error).toBeNull();
  });

  it("sets a non-blocking warning for a short SL trigger at or above the liquidation price", () => {
    const result = handleEntryError(makeSlTpEntry(expandDecimals(85, 30)), "sl", {
      liqPrice: shortLiq,
      markPrice,
      isLong: false,
      isLimit: false,
      isExistingPosition: true,
    });

    expect(result.price.warning).toBeTruthy();
    expect(result.price.error).toBeNull();
  });

  it("does not warn for a long SL trigger between the liquidation and mark price", () => {
    const result = handleEntryError(makeSlTpEntry(expandDecimals(70, 30)), "sl", {
      liqPrice: longLiq,
      markPrice,
      isLong: true,
      isLimit: false,
      isExistingPosition: true,
    });

    expect(result.price.warning).toBeFalsy();
    expect(result.price.error).toBeNull();
  });

  it("suppresses the warning when a blocking price error already applies (long TP below mark and below liq)", () => {
    const result = handleEntryError(makeSlTpEntry(expandDecimals(60, 30)), "tp", {
      liqPrice: longLiq,
      markPrice,
      isLong: true,
      isLimit: false,
      isExistingPosition: true,
    });

    expect(result.price.error).toBeTruthy();
    expect(result.price.warning).toBeFalsy();
  });

  it.each([
    { input: "", error: "Max loss exceeded" },
    { input: "0", error: "Enter a price" },
    { input: "70", error: null },
  ])("keeps the error of the row only while the entry has no price: '$input' TRD-445", ({ input, error }) => {
    const price = getDefaultEntryField(USD_DECIMALS, { input, error: "Max loss exceeded" });
    const result = handleEntryError({ ...makeSlTpEntry(0n), price }, "sl", {
      liqPrice: longLiq,
      markPrice,
      isLong: true,
      isLimit: false,
      isExistingPosition: true,
    });

    expect(result.price.error).toBe(error);
  });
});
