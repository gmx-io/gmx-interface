import { USD_DECIMALS } from "config/factors";
import { calculateDisplayDecimals, formatAmount } from "lib/numbers";
import { isPositionOrder } from "sdk/utils/orders";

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

// the price field shows the stored trigger rounded, so while it still shows it the exact stored trigger is kept
export function getStoredTriggerPrice(
  order: OrderInfo | undefined,
  triggerPriceInputValue: string
): bigint | undefined {
  if (
    !order ||
    !isPositionOrder(order) ||
    triggerPriceInputValue !== formatTriggerPriceInputValue(order.triggerPrice, order.indexToken?.visualMultiplier)
  ) {
    return undefined;
  }

  return order.triggerPrice;
}
