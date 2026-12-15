import { plural, t } from "@lingui/macro";
import { isToday } from "date-fns";

import { formatDateTime, formatTimeOfDay } from "lib/dates";
import { calculateDisplayDecimals, formatUsd, MaxUint256 } from "lib/numbers";
import { PendingOrderChangeKind, PendingOrderChangeStatus } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange } from "sdk/utils/orderChanges/types";
import { isSwapOrderType, isTwapOrder } from "sdk/utils/orders";
import type { OrderInfo, PositionOrderInfo } from "sdk/utils/orders/types";
import { parseContractPrice } from "sdk/utils/tokens/utils";

/** The format of "Cancellable in" */
function formatOrderChangeCountdown(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const minutesText = minutes > 0 ? `${minutes}m ` : "";

  return `${minutesText}${total % 60}s`;
}

// one state from the request until a keeper completes it, no countdown: the effective time is in the description
export function getPendingOrderChangeLabel({
  kind,
  status,
}: {
  kind: PendingOrderChange["kind"];
  status: PendingOrderChangeStatus;
}) {
  if (kind === PendingOrderChangeKind.Unknown) {
    return t`Pending`;
  }

  const isCancel = kind === PendingOrderChangeKind.Cancel;

  if (status === PendingOrderChangeStatus.Ready) {
    return isCancel ? t`Cancel ready` : t`Edit ready`;
  }

  return isCancel ? t`Canceling...` : t`Updating...`;
}

/** "After 5m" before a request, from the chain's delay */
export function formatOrderChangeDelay(delay: bigint) {
  const seconds = Number(delay);

  return seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60}m` : formatOrderChangeCountdown(seconds);
}

export function getFinishOrderChangeLabel(kind: PendingOrderChange["kind"]) {
  return kind === PendingOrderChangeKind.Cancel ? t`Finish cancel` : t`Finish edit`;
}

// the decimals of the order rows, so a low-priced token like DOGE isn't rounded to cents
function formatOrderPrice(order: PositionOrderInfo, price: bigint) {
  const { prices, visualMultiplier } = order.indexToken;

  return formatUsd(price, {
    displayDecimals: calculateDisplayDecimals(prices?.minPrice, undefined, visualMultiplier),
    visualMultiplier,
  });
}

function formatTriggerPrice(order: PositionOrderInfo, price: bigint) {
  return `${order.triggerThresholdType} ${formatOrderPrice(order, price)}`;
}

export function getPendingOrderChangeDescription({
  order,
  change,
  status,
  finishTime,
}: {
  order: OrderInfo;
  change: PendingOrderChange;
  status: PendingOrderChangeStatus;
  // when the owner can finish the change without a keeper
  finishTime?: bigint;
}) {
  if (change.kind === PendingOrderChangeKind.Unknown) {
    return getOrderChangePendingMessage();
  }

  const isCancel = change.kind === PendingOrderChangeKind.Cancel;

  if (status === PendingOrderChangeStatus.Ready) {
    return isCancel
      ? t`No keeper completed the cancel. Finish it to get your collateral back. Needs a signature and gas.`
      : t`No keeper completed the edit. Finish it to apply the new values. Needs a signature and gas.`;
  }

  if (status === PendingOrderChangeStatus.Completing) {
    if (finishTime !== undefined) {
      const finishAt = Number(finishTime);
      // the store's oracle_max_age can move it past midnight
      const time = isToday(finishAt * 1000) ? formatTimeOfDay(finishAt) : formatDateTime(finishAt);

      return isCancel
        ? t`Cancel took effect. Waiting for a keeper. If none completes it, you can finish it at ${time}.`
        : t`Edit took effect. Waiting for a keeper. If none completes it, you can finish it at ${time}.`;
    }

    return isCancel ? t`Cancel took effect. Waiting for a keeper` : t`Edit took effect. Waiting for a keeper`;
  }

  // the effective time comes from the chain, so it is shown only for a confirmed request
  const time = formatTimeOfDay(Number(change.effectiveTime));

  if (isCancel) {
    return t`Cancel takes effect at ${time}. Until then, the order can still fill.`;
  }

  if (!isTwapOrder(order) && !isSwapOrderType(order.orderType)) {
    const positionOrder = order as PositionOrderInfo;
    const requestedTriggerPrice = parseContractPrice(change.triggerPrice, positionOrder.indexToken.decimals);
    const isPriceChanged = requestedTriggerPrice !== positionOrder.triggerPrice;
    const isSizeChanged = change.sizeDeltaUsd !== positionOrder.sizeDeltaUsd;
    const requested = formatTriggerPrice(positionOrder, requestedTriggerPrice);
    const active = formatTriggerPrice(positionOrder, positionOrder.triggerPrice);
    // a full-close order stores MaxUint256 as its size
    const isRequestedFullClose = change.sizeDeltaUsd === MaxUint256;
    const isActiveFullClose = positionOrder.sizeDeltaUsd === MaxUint256;
    const requestedSize = formatUsd(change.sizeDeltaUsd);
    const activeSize = formatUsd(positionOrder.sizeDeltaUsd);

    if (isPriceChanged && isSizeChanged) {
      if (isActiveFullClose) {
        return t`Edit takes effect at ${time}. Then the size is ${requestedSize} and the trigger price is ${requested}. Until then, the order can still fill as a full close at ${active}.`;
      }

      if (isRequestedFullClose) {
        return t`Edit takes effect at ${time}. Then the order is a full close and the trigger price is ${requested}. Until then, the order can still fill with size ${activeSize} at ${active}.`;
      }

      return t`Edit takes effect at ${time}. Then the size is ${requestedSize} and the trigger price is ${requested}. Until then, the order can still fill with size ${activeSize} at ${active}.`;
    }

    if (isSizeChanged) {
      if (isActiveFullClose) {
        return t`Edit takes effect at ${time}. Then the size is ${requestedSize}. Until then, the order can still fill as a full close.`;
      }

      if (isRequestedFullClose) {
        return t`Edit takes effect at ${time}. Then the order is a full close. Until then, the order can still fill with size ${activeSize}.`;
      }

      return t`Edit takes effect at ${time}. Then the size is ${requestedSize}. Until then, the order can still fill with size ${activeSize}.`;
    }

    if (isPriceChanged) {
      return t`Edit takes effect at ${time}. Then the trigger price is ${requested}. Until then, the order can still fill at ${active}.`;
    }
  }

  return t`Edit takes effect at ${time}. Until then, the order can still fill.`;
}

export function getOrderChangePendingMessage() {
  return t`A change is already pending for this order`;
}

export function getOrderChangePausedMessage({
  kind,
  orderTypeName,
}: {
  kind: PendingOrderChange["kind"];
  orderTypeName: string;
}) {
  return kind === PendingOrderChangeKind.Cancel
    ? t`Cancels of ${orderTypeName} orders are paused`
    : t`Edits of ${orderTypeName} orders are paused`;
}

/** One pending order makes a whole cancel batch fail on chain, so bulk cancels skip them */
export function getPendingOrdersExcludedMessage(count: number) {
  return plural(count, {
    one: "# order with a pending change is not included.",
    other: "# orders with a pending change are not included.",
  });
}

/** Under "Takes effect" before a request: the active values can still fill during the delay */
export function getOrderChangeFillRiskMessage(order: OrderInfo) {
  if (isTwapOrder(order) || isSwapOrderType(order.orderType)) {
    return t`Until then, the order can still fill.`;
  }

  const positionOrder = order as PositionOrderInfo;
  const price = formatOrderPrice(positionOrder, positionOrder.triggerPrice);

  return t`Until then, the order can still fill at ${price}.`;
}
