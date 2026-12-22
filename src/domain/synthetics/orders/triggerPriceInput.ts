import { USD_DECIMALS } from "config/factors";
import { calculateDisplayDecimals, formatAmount } from "lib/numbers";
import { isLimitIncreaseOrderType, isPositionOrder, isTriggerDecreaseOrderType } from "sdk/utils/orders";

import type { OrderInfo } from "./types";

export function formatTriggerPriceInputValue(price: bigint, visualMultiplier: number | undefined): string {
  return formatAmount(
    price,
    USD_DECIMALS,
    calculateDisplayDecimals(price, USD_DECIMALS, visualMultiplier),
    undefined,
    undefined,
    visualMultiplier
  );
}

export function usesStoredTriggerPrice(order: OrderInfo): boolean {
  return (
    isPositionOrder(order) &&
    (order.marketInfo.tradeMath !== "gmsol" ||
      isTriggerDecreaseOrderType(order.orderType) ||
      isLimitIncreaseOrderType(order.orderType))
  );
}

export function getStoredTriggerPrice(
  order: OrderInfo | undefined,
  input: string,
  isEdited: boolean,
  openedTriggerPrice: bigint | undefined
): bigint | undefined {
  if (isEdited || !input || !order || !isPositionOrder(order) || !usesStoredTriggerPrice(order)) {
    return undefined;
  }
  if (openedTriggerPrice !== undefined) return openedTriggerPrice;
  return input === formatTriggerPriceInputValue(order.triggerPrice, order.indexToken?.visualMultiplier)
    ? order.triggerPrice
    : undefined;
}
