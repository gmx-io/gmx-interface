import type {
  OrderCreatedEventData,
  OrderStatuses,
  PendingOrderData,
  RelayTaskStatus,
} from "context/SyntheticsEvents/types";
import { getPendingOrderKey } from "context/SyntheticsEvents/utils";
import { getPositionKey } from "domain/synthetics/positions";
import { StatusCode } from "sdk/utils/express";
import { absDiffBps } from "sdk/utils/numbers";
import type { OrderInfo, OrdersInfoData } from "sdk/utils/orders/types";

import type { PendingTpSlOrder, PendingTpSlOrderBatch } from "./types";

const RESUBMITTED_ORDER_MAX_DIFF_BPS = 20n;

export function getPendingTpSlOrders({
  batches,
  chainId,
  positionKey,
  ordersInfoData,
  orderStatuses,
  relayTaskStatuses,
  relayOutcomeUnknownTaskIds,
}: {
  batches: PendingTpSlOrderBatch[];
  chainId: number;
  positionKey: string | undefined;
  ordersInfoData: OrdersInfoData | undefined;
  orderStatuses: OrderStatuses;
  relayTaskStatuses: Record<string, RelayTaskStatus>;
  relayOutcomeUnknownTaskIds?: Set<string>;
}) {
  const pendingOrders: PendingTpSlOrder[] = [];
  const completedBatchIds: string[] = [];
  const completedOrderKeys: string[] = [];
  const batchUpdates: Record<string, PendingTpSlOrderBatch["orders"]> = {};
  const usedOrderKeys = new Set(
    batches
      .filter((batch) => batch.chainId === chainId)
      .flatMap((batch) => {
        const transactionHash =
          batch.transactionHash ??
          (batch.relayTaskId ? relayTaskStatuses[batch.relayTaskId]?.transactionHash : undefined);

        return batch.orders.flatMap((order) =>
          order.orderKey &&
          !hasConflictingCreationTransaction(transactionHash, orderStatuses[order.orderKey]?.createdTxnHash)
            ? [order.orderKey]
            : []
        );
      })
  );
  const orders = Object.values(ordersInfoData ?? {});
  const statuses = Object.values(orderStatuses);
  const lostOrders = batches.flatMap((batch) => (batch.isNotFound ? batch.orders : []));

  for (const batch of batches) {
    if (batch.chainId !== chainId || batch.isNotFound) continue;

    const relayStatus = batch.relayTaskId ? relayTaskStatuses[batch.relayTaskId] : undefined;
    const transactionHash = batch.transactionHash ?? relayStatus?.transactionHash;
    const isFailed =
      relayStatus?.statusCode === StatusCode.Rejected ||
      relayStatus?.statusCode === StatusCode.Reverted ||
      Boolean(batch.relayTaskId && relayOutcomeUnknownTaskIds?.has(batch.relayTaskId));
    const existingOrderKeys = new Set(batch.existingOrderKeys);
    const batchPendingOrders: PendingTpSlOrder[] = [];
    const batchOrderKeys: string[] = [];
    let hasSettledOrder = false;

    const updatedOrders = batch.orders.map((pendingOrder, index) => {
      if (!batch.transactionHash && !batch.relayTaskId) {
        batchPendingOrders.push({ ...pendingOrder, id: `${batch.id}-${index}` });
        return pendingOrder;
      }

      const hasConflictingOrderKey =
        pendingOrder.orderKey !== undefined &&
        hasConflictingCreationTransaction(transactionHash, orderStatuses[pendingOrder.orderKey]?.createdTxnHash);
      const assignedOrderKey = hasConflictingOrderKey ? undefined : pendingOrder.orderKey;
      const status = assignedOrderKey
        ? orderStatuses[assignedOrderKey]
        : statuses.find(
            (status) =>
              !existingOrderKeys.has(status.key) &&
              !usedOrderKeys.has(status.key) &&
              (!transactionHash || status.createdTxnHash === transactionHash) &&
              status.data &&
              isMatchingOrder(pendingOrder, status.data)
          );
      const knownOrderKey = assignedOrderKey ?? status?.key;
      const order = knownOrderKey
        ? ordersInfoData?.[knownOrderKey]
        : orders.find(
            (order) =>
              !existingOrderKeys.has(order.key) &&
              !usedOrderKeys.has(order.key) &&
              !hasConflictingCreationTransaction(transactionHash, orderStatuses[order.key]?.createdTxnHash) &&
              order.updatedAtTime >= BigInt(Math.floor(pendingOrder.createdAt / 1000)) &&
              isMatchingOrder(pendingOrder, order) &&
              !lostOrders.some((lostOrder) => isMatchingOrder(lostOrder, order))
          );

      const orderKey = knownOrderKey ?? order?.key;
      if (orderKey) {
        usedOrderKeys.add(orderKey);
        batchOrderKeys.push(orderKey);
      }

      const isConfirmed = Boolean(
        (!hasConflictingOrderKey && pendingOrder.isConfirmed) ||
          order ||
          status?.executedTxnHash ||
          status?.cancelledTxnHash
      );
      hasSettledOrder = hasSettledOrder || isConfirmed || Boolean(status?.createdTxnHash);

      // A creation event can arrive before the order is available to the normal list.
      if (!isConfirmed) {
        batchPendingOrders.push({ ...pendingOrder, id: `${batch.id}-${index}` });
      }

      return orderKey !== pendingOrder.orderKey || isConfirmed !== Boolean(pendingOrder.isConfirmed)
        ? { ...pendingOrder, orderKey, isConfirmed }
        : pendingOrder;
    });

    if ((isFailed && !hasSettledOrder) || batchPendingOrders.length === 0) {
      completedBatchIds.push(batch.id);
      completedOrderKeys.push(...batchOrderKeys);
      continue;
    }

    if (updatedOrders.some((order, index) => order !== batch.orders[index])) {
      batchUpdates[batch.id] = updatedOrders;
    }

    pendingOrders.push(
      ...batchPendingOrders.filter(
        (order) =>
          getPositionKey(order.account, order.marketAddress, order.initialCollateralTokenAddress, order.isLong) ===
          positionKey
      )
    );
  }

  return { pendingOrders, completedBatchIds, completedOrderKeys, batchUpdates };
}

export function getLostTpSlBatches(batches: PendingTpSlOrderBatch[], orderStatuses: OrderStatuses) {
  const statuses = Object.values(orderStatuses);
  const usedOrderKeys = new Set<string>();

  return batches.filter((batch) => {
    if (!batch.isNotFound) return false;

    const isSameOrder = batch.isNoticeClosed ? isMatchingOrder : isResubmittedOrder;
    let hasCreatedOrder = statuses.some(({ createdTxnHash }) => createdTxnHash === batch.transactionHash);

    for (const order of batch.orders) {
      const status = statuses.find(
        (status) =>
          !usedOrderKeys.has(status.key) &&
          status.data &&
          status.createdAt >= order.createdAt &&
          isSameOrder(order, status.data)
      );
      if (!status) continue;

      usedOrderKeys.add(status.key);
      hasCreatedOrder = true;
    }

    return !hasCreatedOrder && !batch.isNoticeClosed;
  });
}

export function closeLostTpSlNotice(batches: PendingTpSlOrderBatch[]) {
  return batches.map((batch) => (batch.isNotFound ? { ...batch, isNoticeClosed: true } : batch));
}

function hasConflictingCreationTransaction(transactionHash: string | undefined, createdTxnHash: string | undefined) {
  return Boolean(transactionHash && createdTxnHash && transactionHash !== createdTxnHash);
}

function isMatchingOrder(pending: PendingOrderData, order: OrderCreatedEventData | OrderInfo) {
  return (
    isSameTpSl(pending, order) &&
    pending.triggerPrice === order.contractTriggerPrice &&
    pending.sizeDeltaUsd === order.sizeDeltaUsd &&
    pending.initialCollateralDeltaAmount === order.initialCollateralDeltaAmount
  );
}

function isResubmittedOrder(pending: PendingOrderData, order: OrderCreatedEventData) {
  return (
    isSameTpSl(pending, order) &&
    absDiffBps(order.contractTriggerPrice, pending.triggerPrice) <= RESUBMITTED_ORDER_MAX_DIFF_BPS &&
    absDiffBps(order.sizeDeltaUsd, pending.sizeDeltaUsd) <= RESUBMITTED_ORDER_MAX_DIFF_BPS
  );
}

function isSameTpSl(pending: PendingOrderData, order: OrderCreatedEventData | OrderInfo) {
  return !order.isTwap && getPendingOrderKey(pending) === getPendingOrderKey({ ...pending, ...order });
}
