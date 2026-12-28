import type { OrderStatuses, PendingOrderData, PositionDecreaseEvent } from "context/SyntheticsEvents/types";
import { OrderType } from "sdk/utils/orders/types";

export function getClosedPositionTwapParts({
  pendingOrder,
  submissionTxnHash,
  orderStatuses,
  positionDecreaseEvents,
  chainId,
}: {
  pendingOrder: PendingOrderData | undefined;
  submissionTxnHash: string | undefined;
  orderStatuses: OrderStatuses;
  positionDecreaseEvents: PositionDecreaseEvent[] | undefined;
  chainId: number;
}) {
  const cleanup = pendingOrder?.twapExitCleanup;
  if (!pendingOrder || !cleanup || cleanup.chainId !== chainId || !submissionTxnHash) return undefined;

  const closed = positionDecreaseEvents?.some(
    (event) =>
      event.orderType === OrderType.MarketDecrease &&
      event.account === pendingOrder.account &&
      event.marketAddress === pendingOrder.marketAddress &&
      event.collateralTokenAddress === pendingOrder.initialCollateralTokenAddress &&
      event.isLong === pendingOrder.isLong &&
      event.sizeInUsd === 0n &&
      orderStatuses[event.orderKey]?.createdTxnHash === submissionTxnHash
  );
  if (!closed) return undefined;

  return {
    account: pendingOrder.account,
    orders: cleanup.orderKeys
      .filter((key) => !orderStatuses[key]?.cancelledTxnHash && !orderStatuses[key]?.executedTxnHash)
      .map((key) => ({ key, isTwap: false as const, orderType: OrderType.LimitDecrease })),
  };
}
