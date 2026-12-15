import { t } from "@lingui/macro";
import partition from "lodash/partition";

import { getNameByOrderType } from "domain/synthetics/positions/utils";
import { OrderChangeBatchRoute, PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { OrderChangeConfig, PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import {
  getIsOrderChangeEnabled,
  getIsOrderChangePaused,
  getOrderChangeBatchRoute,
  isDelayedOrderType,
} from "sdk/utils/orderChanges/utils";
import { isTwapOrder } from "sdk/utils/orders";
import type { OrderInfo, OrderType } from "sdk/utils/orders/types";
import type { BatchOrderTxnParams } from "sdk/utils/orderTransactions";

import { getOrderChangePausedMessage, getOrderChangePendingMessage } from "./orderChangeTexts";

export type OrderChangeBatchRouting = {
  batchParams: BatchOrderTxnParams;
  route: OrderChangeBatchRoute;
  // Classic only: the delayed changes that follow the rest of the batch in a second transaction
  delayedChangesBatchParams: BatchOrderTxnParams | undefined;
};

export function routeOrderChangeBatch({
  batchParams,
  config,
  canCreateOrders,
}: {
  batchParams: BatchOrderTxnParams;
  config: OrderChangeConfig | undefined;
  canCreateOrders: boolean;
}): OrderChangeBatchRouting {
  const route = getOrderChangeBatchRoute({
    batchParams,
    isOrderChangeEnabled: getIsOrderChangeEnabled(config),
    canCreateOrders,
  });

  if (route === OrderChangeBatchRoute.OrderChange) {
    return { batchParams: { ...batchParams, isDelayedOrderChange: true }, route, delayedChangesBatchParams: undefined };
  }

  // OrderChangeRouter, the wallet router, can't create orders or take other changes
  if (route === OrderChangeBatchRoute.Unsupported && !canCreateOrders) {
    const isDelayed = (orderType: OrderType | undefined) => orderType !== undefined && isDelayedOrderType(orderType);
    const [delayedUpdates, otherUpdates] = partition(batchParams.updateOrderParams, (update) =>
      isDelayed(update.params.orderType)
    );
    const [delayedCancels, otherCancels] = partition(batchParams.cancelOrderParams, (cancel) =>
      isDelayed(cancel.orderType)
    );

    return {
      batchParams: { ...batchParams, updateOrderParams: otherUpdates, cancelOrderParams: otherCancels },
      route: OrderChangeBatchRoute.Default,
      delayedChangesBatchParams: {
        createOrderParams: [],
        updateOrderParams: delayedUpdates,
        cancelOrderParams: delayedCancels,
        isDelayedOrderChange: true,
      },
    };
  }

  return { batchParams, route, delayedChangesBatchParams: undefined };
}

export function getOrderChangeBatchError({
  batchParams,
  config,
  isOrderChangeAvailable,
  pendingOrderChanges,
  canCreateOrders,
}: {
  batchParams: BatchOrderTxnParams;
  config: OrderChangeConfig | undefined;
  // the chain has the order change contracts
  isOrderChangeAvailable: boolean;
  pendingOrderChanges: PendingOrderChangesData;
  canCreateOrders: boolean;
}): string | undefined {
  const changes = [
    ...batchParams.updateOrderParams.map((update) => ({
      orderKey: update.params.orderKey,
      orderType: update.params.orderType,
      kind: PendingOrderChangeKind.Update as const,
    })),
    ...batchParams.cancelOrderParams.map((cancel) => ({
      orderKey: cancel.orderKey,
      orderType: cancel.orderType,
      kind: PendingOrderChangeKind.Cancel as const,
    })),
  ];

  if (changes.length === 0 || !isOrderChangeAvailable) {
    return undefined;
  }

  // until the delay is known a change could go to a router that no longer takes it
  if (!config) {
    return t`Loading...`;
  }

  // a change requested while the delay was above 0 still blocks the order after the delay is set back to 0
  if (changes.some((change) => pendingOrderChanges[change.orderKey] !== undefined)) {
    return getOrderChangePendingMessage();
  }

  if (!getIsOrderChangeEnabled(config)) {
    return undefined;
  }

  for (const change of changes) {
    if (
      change.orderType !== undefined &&
      getIsOrderChangePaused({ config, orderType: change.orderType, kind: change.kind })
    ) {
      return getOrderChangePausedMessage({
        kind: change.kind,
        orderTypeName: getNameByOrderType(change.orderType, false),
      });
    }
  }

  // the new order is created at once while the old one can still fill until the cancel takes effect
  const replacedCancel = batchParams.cancelOrderParams.find(
    (cancel) =>
      cancel.orderType !== undefined &&
      isDelayedOrderType(cancel.orderType) &&
      batchParams.createOrderParams.some((create) => create.orderPayload.orderType === cancel.orderType)
  );

  if (replacedCancel?.orderType !== undefined) {
    const orderTypeName = getNameByOrderType(replacedCancel.orderType, false);

    return t`Cancel current ${orderTypeName} first`;
  }

  if (routeOrderChangeBatch({ batchParams, config, canCreateOrders }).route === OrderChangeBatchRoute.Unsupported) {
    return t`Change these orders one at a time`;
  }

  return undefined;
}

/** A TWAP counts as pending when any of its parts is */
export function getIsOrderChangePending(order: OrderInfo, pendingOrderChanges: PendingOrderChangesData) {
  const keys = isTwapOrder(order) ? order.orders.map((part) => part.key) : [order.key];

  return keys.some((key) => pendingOrderChanges[key] !== undefined);
}

/** Select all skips the orders whose checkbox is disabled by this rule */
export function getIsOrderCancelBlocked({
  order,
  pendingOrderChanges,
  config,
}: {
  order: OrderInfo;
  pendingOrderChanges: PendingOrderChangesData;
  config: OrderChangeConfig | undefined;
}) {
  const orderTypes = isTwapOrder(order) ? order.orders.map((part) => part.orderType) : [order.orderType];

  return (
    getIsOrderChangePending(order, pendingOrderChanges) ||
    orderTypes.some((orderType) => getIsOrderChangePaused({ config, orderType, kind: PendingOrderChangeKind.Cancel }))
  );
}
