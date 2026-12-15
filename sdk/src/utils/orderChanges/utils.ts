import type { ContractName } from "configs/contracts";
import { OrderType } from "utils/orders/types";
import type { BatchOrderTxnParams } from "utils/orderTransactions";

import {
  OrderChangeBatchRoute,
  PendingOrderChangeKind,
  PendingOrderChangeStatus,
  type OrderChangeConfig,
  type PendingOrderChange,
} from "./types";

// OrderChangeHandler.isDelayedOrderType
export const DELAYED_ORDER_TYPES: readonly OrderType[] = [
  OrderType.LimitSwap,
  OrderType.LimitIncrease,
  OrderType.StopIncrease,
  OrderType.LimitDecrease,
  OrderType.StopLossDecrease,
];

// applyOrderUpdate pays its keeper from the order's execution fee and can leave it below the minimum,
// so an edit tops up this much on top of it; ~391k gas measured on Arbitrum Sepolia
export const ORDER_CHANGE_APPLY_GAS_LIMIT = 500_000n;

export function isDelayedOrderType(orderType: OrderType): boolean {
  return DELAYED_ORDER_TYPES.includes(orderType);
}

// the handler reverts every request while the delay is 0, so 0 keeps cancels and edits on the routers of 2.2.1
export function getIsOrderChangeEnabled(config: OrderChangeConfig | undefined): boolean {
  return config !== undefined && config.delay > 0n;
}

/** A cancel or edit of this order type goes to the order change routers */
export function getIsDelayedOrderChange({
  isOrderChangeEnabled,
  orderType,
}: {
  isOrderChangeEnabled: boolean;
  orderType: OrderType;
}): boolean {
  return isOrderChangeEnabled && isDelayedOrderType(orderType);
}

export function getIsOrderChangePaused({
  config,
  orderType,
  kind,
}: {
  config: OrderChangeConfig | undefined;
  orderType: OrderType;
  kind: PendingOrderChangeKind.Cancel | PendingOrderChangeKind.Update;
}): boolean {
  if (!getIsOrderChangeEnabled(config) || !isDelayedOrderType(orderType)) {
    return false;
  }

  const paused =
    kind === PendingOrderChangeKind.Cancel ? config!.pausedCancelOrderTypes : config!.pausedUpdateOrderTypes;

  return paused.includes(orderType);
}

export function parsePendingOrderChange(
  orderKey: string,
  raw: { kind: bigint; effectiveTime: bigint; sizeDeltaUsd: bigint; triggerPrice: bigint }
): PendingOrderChange | undefined {
  if (raw.kind === BigInt(PendingOrderChangeKind.None)) {
    return undefined;
  }

  const kind = Number(raw.kind);

  if (kind !== PendingOrderChangeKind.Cancel && kind !== PendingOrderChangeKind.Update) {
    // a newer handler's change the app does not know: the handler refuses another change while it is pending
    return {
      orderKey,
      kind: PendingOrderChangeKind.Unknown,
      effectiveTime: raw.effectiveTime,
      sizeDeltaUsd: 0n,
      triggerPrice: 0n,
    };
  }

  return {
    orderKey,
    kind,
    effectiveTime: raw.effectiveTime,
    sizeDeltaUsd: raw.sizeDeltaUsd,
    triggerPrice: raw.triggerPrice,
  };
}

/** From effectiveTime + MAX_ORACLE_PRICE_AGE anyone can complete the change, before it only an order keeper */
export function getPendingOrderChangeStatus({
  effectiveTime,
  maxOraclePriceAge,
  nowInSeconds,
}: {
  effectiveTime: bigint;
  maxOraclePriceAge: bigint;
  nowInSeconds: number;
}): PendingOrderChangeStatus {
  const now = BigInt(Math.floor(nowInSeconds));

  if (now < effectiveTime) {
    return PendingOrderChangeStatus.Pending;
  }

  if (now < effectiveTime + maxOraclePriceAge) {
    return PendingOrderChangeStatus.Completing;
  }

  return PendingOrderChangeStatus.Ready;
}

/**
 * The order change routers take only changes of the delayed order types, and a batch is atomic: one other
 * change reverts all of it. OrderChangeRouter, the wallet router, can't create orders, the relay routers can.
 * A cancel without an order type can go to neither router safely, so it makes the batch unsupported.
 */
export function getOrderChangeBatchRoute({
  batchParams,
  isOrderChangeEnabled,
  canCreateOrders,
}: {
  batchParams: BatchOrderTxnParams;
  isOrderChangeEnabled: boolean;
  canCreateOrders: boolean;
}): OrderChangeBatchRoute {
  if (!isOrderChangeEnabled) {
    return OrderChangeBatchRoute.Default;
  }

  const changeOrderTypes = [
    ...batchParams.updateOrderParams.map((update) => update.params.orderType),
    ...batchParams.cancelOrderParams.map((cancel) => cancel.orderType),
  ];
  const knownOrderTypes = changeOrderTypes.filter((orderType): orderType is OrderType => orderType !== undefined);

  if (knownOrderTypes.length !== changeOrderTypes.length) {
    return OrderChangeBatchRoute.Unsupported;
  }

  const delayedCount = knownOrderTypes.filter((orderType) =>
    getIsDelayedOrderChange({ isOrderChangeEnabled, orderType })
  ).length;

  if (delayedCount === 0) {
    return OrderChangeBatchRoute.Default;
  }

  if (delayedCount !== changeOrderTypes.length) {
    return OrderChangeBatchRoute.Unsupported;
  }

  if (batchParams.createOrderParams.length > 0 && !canCreateOrders) {
    return OrderChangeBatchRoute.Unsupported;
  }

  return OrderChangeBatchRoute.OrderChange;
}

export function getOrderChangeRouterContractName({
  isRelay,
  isSubaccount,
  isMultichain,
}: {
  isRelay: boolean;
  isSubaccount: boolean;
  isMultichain: boolean;
}): ContractName {
  if (!isRelay) {
    return "OrderChangeRouter";
  }

  if (isMultichain) {
    return isSubaccount ? "MultichainSubaccountOrderChangeRouter" : "MultichainOrderChangeRouter";
  }

  return isSubaccount ? "SubaccountGelatoRelayOrderChangeRouter" : "GelatoRelayOrderChangeRouter";
}
