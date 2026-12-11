import { GMSOL_ORDER_TYPES } from "domain/gmsol/transactions/orderKinds";
import type { PendingGmsolSubmission } from "domain/gmsol/transactions/pendingSubmission";
import type { GmsolOrderAction } from "domain/gmsol/transactions/types";
import type { OrderStatusTitleData } from "domain/synthetics/orders/getOrderStatusTitle";
import type { MarketInfo } from "sdk/utils/markets/types";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo } from "sdk/utils/orders/types";
import type { TokenData } from "sdk/utils/tokens/types";

export function getGmsolCreateOrderTitles(
  action: GmsolOrderAction,
  {
    marketInfo,
    collateralToken,
    payToken,
  }: { marketInfo: MarketInfo | undefined; collateralToken: TokenData | undefined; payToken: TokenData | undefined }
): OrderStatusTitleData[] {
  if (action.type !== "create") return [];
  return action.orders.map((order) => ({
    txnType: "create",
    orderType: GMSOL_ORDER_TYPES[order.kind],
    isLong: order.isLong,
    isTwap: false,
    sizeDeltaUsd: order.sizeDeltaUsd,
    initialCollateralDeltaAmount: order.collateralDeltaAmount,
    minOutputAmount: order.minOutput,
    shouldUnwrapNativeToken: order.unwrapNative,
    marketInfo,
    initialCollateralToken: order.payToken === undefined ? collateralToken : payToken,
    targetCollateralToken: collateralToken,
  }));
}

// The fields getPendingUpdateOrder and getPendingCancelOrder give an EVM toast for the same order.
export function getGmsolOrderTitle(order: OrderInfo, txnType: "update" | "cancel"): OrderStatusTitleData {
  return {
    txnType,
    orderType: order.orderType,
    isLong: order.isLong,
    isTwap: order.isTwap,
    sizeDeltaUsd: order.sizeDeltaUsd,
    initialCollateralDeltaAmount: order.initialCollateralDeltaAmount,
    minOutputAmount: txnType === "update" ? order.minOutputAmount : 0n,
    shouldUnwrapNativeToken: false,
    marketInfo: "marketInfo" in order ? order.marketInfo : undefined,
    initialCollateralToken: order.initialCollateralToken,
    targetCollateralToken: order.targetCollateralToken,
  };
}

// Swaps, wraps and unwraps create no position order; their toast reads as a swap of the pay token for the out token.
export function getGmsolSwapOrderTitles(
  action: GmsolOrderAction,
  {
    fromToken,
    toToken,
    expectedOutputAmount,
  }: { fromToken: TokenData | undefined; toToken: TokenData | undefined; expectedOutputAmount: bigint | undefined }
): OrderStatusTitleData[] {
  if (action.type !== "swap" && action.type !== "wrap" && action.type !== "unwrapAll") return [];
  const amountIn =
    action.type === "swap"
      ? action.order.amountIn
      : action.type === "wrap"
        ? action.lamports
        : fromToken?.balance ?? 0n;
  return [
    {
      txnType: "create",
      orderType:
        action.type === "swap" && action.order.kind === "LimitSwap" ? OrderType.LimitSwap : OrderType.MarketSwap,
      isLong: false,
      isTwap: false,
      sizeDeltaUsd: 0n,
      initialCollateralDeltaAmount: amountIn,
      // Wrapping and unwrapping are 1:1 in lamports.
      minOutputAmount: action.type === "swap" ? action.order.minOutput : amountIn,
      // A swap toast shows the expected output, as the EVM one does; a wrap or unwrap has none.
      expectedOutputAmount: action.type === "swap" ? expectedOutputAmount : undefined,
      shouldUnwrapNativeToken: action.type === "swap" ? action.order.unwrapNative : action.type === "unwrapAll",
      marketInfo: undefined,
      initialCollateralToken: fromToken,
      targetCollateralToken: toToken,
    },
  ];
}

// Swaps, wraps and unwraps show under the create toast, which has no operation of its own for them.
export function getGmsolNotificationOperation(operation: PendingGmsolSubmission["operation"]) {
  return operation === "update" || operation === "cancel" || operation === "prepare" ? operation : "create";
}

export function getIsGmsolSwapOperation(operation: PendingGmsolSubmission["operation"]) {
  return operation === "swap" || operation === "wrap" || operation === "unwrapAll";
}
