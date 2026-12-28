import { isIncreaseOrderType } from "sdk/utils/orders";
import type { OrderInfo, PositionOrderInfo } from "sdk/utils/orders/types";
import { getPositionKey } from "sdk/utils/positions";

import { isMarginDepositOrder } from "./marginDeposit";

export function canOpenPosition(order: OrderInfo) {
  return isIncreaseOrderType(order.orderType) && !isMarginDepositOrder(order);
}

export function getEntryCollateralAddress({ targetCollateralToken }: PositionOrderInfo) {
  return targetCollateralToken.isNative && targetCollateralToken.wrappedAddress
    ? targetCollateralToken.wrappedAddress
    : targetCollateralToken.address;
}

export function getEntryPositionKey(order: PositionOrderInfo) {
  return getPositionKey(order.account, order.marketAddress, getEntryCollateralAddress(order), order.isLong);
}

// not isOrderForPosition: it skips the collateral of market orders
export function isEntryOrderForPosition(order: OrderInfo, positionKey: string) {
  return canOpenPosition(order) && getEntryPositionKey(order as PositionOrderInfo) === positionKey;
}
