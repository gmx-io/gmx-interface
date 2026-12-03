import type { CreateOrderParams, UpdateOrderParams } from "@gmsol-labs/gmsol-sdk";
import { maxUint256 } from "viem";

import { GMSOL_MAX_SWAP_PATH_LENGTH } from "config/gmsol/markets";
import { appTokenPriceToGmsolUnitPrice, appUsdToGmsolUsd, toGmsolTokenAmount } from "sdk/utils/gmsol";

import { isGmsolIncreaseKind, isGmsolMarketKind } from "./orderKinds";
import type { GmsolCreateOrder, GmsolOrderUpdate, GmsolSwapOrder } from "./types";

type PriceInput = { price: bigint; decimals: number; isLong: boolean };

function getGmsolAcceptablePrice({ price, decimals, isLong, isIncrease }: PriceInput & { isIncrease: boolean }) {
  return appTokenPriceToGmsolUnitPrice({
    price,
    decimals,
    rounding: isLong === isIncrease ? "floor" : "ceil",
  });
}

function getGmsolTriggerPrice({ price, decimals, isLong, kind }: PriceInput & Pick<GmsolCreateOrder, "kind">) {
  return appTokenPriceToGmsolUnitPrice({
    price,
    decimals,
    rounding: (kind === "LimitDecrease" ? isLong : !isLong) ? "ceil" : "floor",
  });
}

export function toGmsolOrderParams(order: GmsolCreateOrder): CreateOrderParams {
  const isIncrease = isGmsolIncreaseKind(order.kind);
  const isMarket = isGmsolMarketKind(order.kind);
  // A market order with no size only deposits or withdraws collateral; gmsol accepts it when the amount is positive.
  const isCollateralOnly = isMarket && order.sizeDeltaUsd === 0n;
  if (isCollateralOnly ? order.collateralDeltaAmount <= 0n : order.sizeDeltaUsd <= 0n) {
    throw new Error("Order size or collateral must be positive");
  }
  if (isIncrease && order.collateralDeltaAmount <= 0n) {
    throw new Error("Increase collateral must be positive");
  }
  if (
    isMarket &&
    (order.acceptablePrice === undefined || order.acceptablePrice === maxUint256 || order.acceptablePrice <= 0n)
  ) {
    throw new Error("Market orders require a finite positive acceptable price");
  }
  if (!isMarket && (order.triggerPrice === undefined || order.triggerPrice <= 0n)) {
    throw new Error("Trigger orders require a positive trigger price");
  }
  // The Rust ABI uses None for an unlimited bound. Do not convert the EVM u256 sentinel to u128.
  const unlimited = order.acceptablePrice === maxUint256 || order.acceptablePrice === 0n;
  if (unlimited && (order.acceptablePrice === maxUint256) !== (order.isLong === isIncrease)) {
    throw new Error("Invalid unlimited acceptable price direction");
  }
  const size = appUsdToGmsolUsd(order.sizeDeltaUsd, "floor");
  if (size === 0n && !isCollateralOnly) throw new Error("Order size rounds to zero");
  return {
    market_token: order.market.marketTokenAddress,
    is_long: order.isLong,
    size,
    amount: toGmsolTokenAmount(order.collateralDeltaAmount),
    min_output: isIncrease ? toGmsolTokenAmount(order.minOutput) : appUsdToGmsolUsd(order.minOutput, "ceil"),
    acceptable_price:
      order.acceptablePrice === undefined || unlimited
        ? undefined
        : getGmsolAcceptablePrice({
            price: order.acceptablePrice,
            decimals: order.indexTokenDecimals,
            isLong: order.isLong,
            isIncrease,
          }),
    trigger_price:
      order.triggerPrice === undefined
        ? undefined
        : getGmsolTriggerPrice({
            price: order.triggerPrice,
            decimals: order.indexTokenDecimals,
            isLong: order.isLong,
            kind: order.kind,
          }),
    decrease_position_swap_type: order.decreaseSwapType,
    valid_from_ts: order.validFromTs,
  };
}

/** gmsol takes 1 to GMSOL_MAX_SWAP_PATH_LENGTH distinct markets; the order market is the last one. */
export function assertGmsolSwapPath(order: Pick<GmsolSwapOrder, "swapPath" | "market">) {
  const { swapPath } = order;
  if (swapPath.length < 1 || swapPath.length > GMSOL_MAX_SWAP_PATH_LENGTH)
    throw new Error(`Swap path must contain 1 to ${GMSOL_MAX_SWAP_PATH_LENGTH} markets`);
  if (swapPath[swapPath.length - 1] !== order.market.marketTokenAddress)
    throw new Error("Swap path must end with the order market");
  if (new Set(swapPath).size !== swapPath.length) throw new Error("Swap path repeats a market");
}

/** Swap orders encode the pay amount and the out-token bound; size stays zero, which gmsol ignores for swaps. */
export function toGmsolSwapParams(order: GmsolSwapOrder): CreateOrderParams {
  if (order.amountIn <= 0n) throw new Error("Swap amount must be positive");
  if (order.minOutput <= 0n) throw new Error("Swap minimum output must be positive");
  assertGmsolSwapPath(order);
  return {
    market_token: order.market.marketTokenAddress,
    is_long: order.outToken === order.market.longTokenAddress,
    size: 0n,
    amount: toGmsolTokenAmount(order.amountIn),
    min_output: toGmsolTokenAmount(order.minOutput),
  };
}

export function toGmsolUpdateParams(p: GmsolOrderUpdate): UpdateOrderParams {
  const isIncrease = isGmsolIncreaseKind(p.kind);
  if (p.validFromTs !== undefined && (!Number.isSafeInteger(p.validFromTs) || p.validFromTs < 0))
    throw new Error("Invalid order timestamp");
  if (p.triggerPrice !== undefined && p.triggerPrice <= 0n) throw new Error("Trigger price must be positive");
  if (p.sizeDeltaUsd !== undefined && p.sizeDeltaUsd <= 0n) throw new Error("Updated size must be positive");
  if (p.acceptablePrice !== undefined && (p.acceptablePrice <= 0n || p.acceptablePrice === maxUint256)) {
    // This ABI's Option cannot distinguish "leave unchanged" from "clear the existing price".
    throw new Error("Updating an unlimited price is not supported by the pinned SDK");
  }
  if (p.sizeDeltaUsd !== undefined && appUsdToGmsolUsd(p.sizeDeltaUsd, "floor") === 0n)
    throw new Error("Updated size rounds to zero");
  return {
    size_delta_value: p.sizeDeltaUsd === undefined ? undefined : appUsdToGmsolUsd(p.sizeDeltaUsd, "floor"),
    acceptable_price:
      p.acceptablePrice === undefined
        ? undefined
        : getGmsolAcceptablePrice({
            price: p.acceptablePrice,
            decimals: p.indexTokenDecimals,
            isLong: p.isLong,
            isIncrease,
          }),
    trigger_price:
      p.triggerPrice === undefined
        ? undefined
        : getGmsolTriggerPrice({
            price: p.triggerPrice,
            decimals: p.indexTokenDecimals,
            isLong: p.isLong,
            kind: p.kind,
          }),
    min_output:
      p.minOutput === undefined
        ? undefined
        : isIncrease
          ? toGmsolTokenAmount(p.minOutput)
          : appUsdToGmsolUsd(p.minOutput, "ceil"),
    valid_from_ts: p.validFromTs,
  };
}
