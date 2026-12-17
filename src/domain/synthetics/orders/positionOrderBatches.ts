import { zeroAddress } from "viem";

import { UI_FEE_RECEIVER_ACCOUNT } from "config/ui";
import { buildTpSlBatchParams, type TpSlBatchInputs } from "domain/tpsl/sidecar";
import { getPositionCloseSizeDeltaUsdForUpdate } from "domain/tpsl/utils";
import type { ExecutionFee } from "sdk/utils/fees/types";
import { isTriggerDecreaseOrderType } from "sdk/utils/orders";
import { DecreasePositionSwapType, OrderType, type OrderInfo } from "sdk/utils/orders/types";
import {
  buildDecreaseOrderPayload,
  buildIncreaseOrderPayload,
  buildTwapOrdersPayloads,
  buildUpdateOrderPayload,
  getCancelOrderParams,
  getOrderPayoutAddresses,
  type BatchOrderTxnParams,
  type CancelOrderTxnParams,
  type CommonOrderParams,
  type DecreasePositionOrderParams,
  type IncreasePositionOrderParams,
  type UpdateOrderParams,
} from "sdk/utils/orderTransactions";
import type { PositionInfo } from "sdk/utils/positions/types";
import type { TokenData } from "sdk/utils/tokens/types";
import { applySlippageToMinOut } from "sdk/utils/trade/trade";
import type { DecreasePositionAmounts, SwapAmounts } from "sdk/utils/trade/types";
import { getIsValidTwapParams } from "sdk/utils/twap";
import type { TwapDuration } from "sdk/utils/twap/types";

import { OrderTxnOrigin, type OrderBatch, type OrderBatchUpdateParams, type OrderTxnTarget } from "./orderBatch";
import { withTwapCloseAutoCancel } from "./utils";

export function orderBatchFromEvmParams({
  origin,
  target,
  evmTxnParams,
}: {
  origin: OrderTxnOrigin;
  target: OrderTxnTarget;
  evmTxnParams: BatchOrderTxnParams;
}): OrderBatch {
  return {
    origin,
    target,
    evmTxnParams,
    createOrderParams: evmTxnParams.createOrderParams.map(({ params }) => params),
    updateOrderParams: evmTxnParams.updateOrderParams.map(({ params }) => params),
    cancelOrderParams: evmTxnParams.cancelOrderParams,
  };
}

type PositionForm = {
  chainId: CommonOrderParams["chainId"];
  account: string | undefined;
  position: PositionInfo | undefined;
  executionFee: Pick<ExecutionFee, "feeTokenAmount" | "gasLimit"> | undefined;
  allowedSlippage: number;
  referralCode: string | undefined;
};

function getPositionOrderParams(p: PositionForm): CommonOrderParams | undefined {
  if (!p.account || !p.position?.marketInfo) return undefined;
  const gmsol = p.position.marketInfo.tradeMath === "gmsol";
  if (!gmsol && !p.executionFee) return undefined;
  return {
    chainId: p.chainId,
    receiver: p.account,
    executionFeeAmount: gmsol ? 0n : p.executionFee!.feeTokenAmount,
    executionGasLimit: gmsol ? 0n : p.executionFee!.gasLimit,
    allowedSlippage: p.allowedSlippage,
    referralCode: gmsol ? undefined : p.referralCode,
    uiFeeReceiver: gmsol ? undefined : UI_FEE_RECEIVER_ACCOUNT,
    autoCancel: false,
    validFromTime: 0n,
  };
}

export function buildClosePositionOrderBatch(
  p: PositionForm & {
    decreaseAmounts: DecreasePositionAmounts | undefined;
    receiveToken: TokenData | undefined;
    receiveUsd: bigint | undefined;
    swapPath: string[];
    isMarket: boolean;
    isTwap: boolean;
    duration: TwapDuration;
    numberOfParts: number;
    marginDepositCancelParams: CancelOrderTxnParams[];
    twapCloseAutoCancelSlots?: number;
  }
): OrderBatch | undefined {
  const common = getPositionOrderParams(p);
  const { position, decreaseAmounts, receiveToken } = p;
  if (!common || !position || !decreaseAmounts || !receiveToken) return undefined;
  const gmsol = position.marketInfo?.tradeMath === "gmsol";
  if (gmsol ? !p.isMarket || p.isTwap : p.receiveUsd === undefined) return undefined;
  const params: DecreasePositionOrderParams = {
    ...common,
    allowedSlippage: p.isMarket ? p.allowedSlippage : 0,
    orderType: p.isTwap ? OrderType.LimitDecrease : OrderType.MarketDecrease,
    marketAddress: position.marketAddress,
    indexTokenAddress: position.indexToken.address,
    isLong: position.isLong,
    collateralTokenAddress: position.collateralTokenAddress,
    collateralDeltaAmount: p.isTwap ? 0n : decreaseAmounts.collateralDeltaAmount ?? 0n,
    receiveTokenAddress: receiveToken.address,
    minOutputUsd: 0n,
    sizeDeltaUsd: decreaseAmounts.sizeDeltaUsd,
    sizeDeltaInTokens: decreaseAmounts.sizeDeltaInTokens,
    triggerPrice: undefined,
    acceptablePrice: decreaseAmounts.acceptablePrice,
    decreasePositionSwapType: decreaseAmounts.decreaseSwapType,
    swapPath: p.swapPath,
    externalSwapQuote: undefined,
  };
  const origin = OrderTxnOrigin.Close;
  const target = { positionKey: position.key, orderKey: undefined };
  if (gmsol) {
    // Only the EVM close cancels pending margin deposits. Do not silently add a second Solana prompt.
    return {
      origin,
      target,
      createOrderParams: [params],
      updateOrderParams: [],
      cancelOrderParams: [],
      evmTxnParams: undefined,
    };
  }
  return orderBatchFromEvmParams({
    origin,
    target,
    evmTxnParams: {
      createOrderParams:
        p.isTwap && getIsValidTwapParams(p.duration, p.numberOfParts)
          ? withTwapCloseAutoCancel(
              buildTwapOrdersPayloads(params, { duration: p.duration, numberOfParts: p.numberOfParts }),
              p.twapCloseAutoCancelSlots ?? 0
            )
          : [buildDecreaseOrderPayload(params)],
      updateOrderParams: [],
      cancelOrderParams: p.marginDepositCancelParams,
    },
  });
}

/** An immediate collateral edit. Conditional EVM deposits retain their separate margin-deposit encoder. */
export function buildEditCollateralOrderBatch(
  p: PositionForm & {
    selectedCollateralToken: TokenData | undefined;
    collateralDeltaAmount: bigint | undefined;
    isDeposit: boolean;
    depositSwapAmounts: Pick<SwapAmounts, "amountOut" | "minOutputAmount" | "swapStrategy"> | undefined;
    receiveUsd: bigint | undefined;
    markPrice: bigint | undefined;
  }
): OrderBatch | undefined {
  const common = getPositionOrderParams(p);
  const { position, selectedCollateralToken: token, collateralDeltaAmount: amount, depositSwapAmounts: swap } = p;
  if (!common || !position || !token || amount === undefined) return undefined;
  const gmsol = position.marketInfo?.tradeMath === "gmsol";
  const acceptablePrice = gmsol ? position.markPrice : p.markPrice;
  if (acceptablePrice === undefined || (!p.isDeposit && !gmsol && p.receiveUsd === undefined)) return undefined;
  const swapPath = swap?.swapStrategy.swapPathStats?.swapPath;
  if (p.isDeposit && swap && (gmsol || !swapPath)) return undefined;
  const base = {
    ...common,
    marketAddress: position.marketAddress,
    indexTokenAddress: position.indexToken.address,
    isLong: position.isLong,
    sizeDeltaUsd: 0n,
    sizeDeltaInTokens: 0n,
    acceptablePrice,
    triggerPrice: undefined,
    externalSwapQuote: undefined,
  };
  const params: IncreasePositionOrderParams | DecreasePositionOrderParams = p.isDeposit
    ? {
        ...base,
        orderType: OrderType.MarketIncrease,
        payTokenAddress: token.address,
        payTokenAmount: amount,
        collateralTokenAddress: gmsol || swap ? position.collateralTokenAddress : token.address,
        collateralDeltaAmount: swap?.amountOut ?? amount,
        swapPath: swapPath ?? [],
      }
    : {
        ...base,
        orderType: OrderType.MarketDecrease,
        collateralTokenAddress: gmsol ? position.collateralTokenAddress : token.address,
        collateralDeltaAmount: amount,
        receiveTokenAddress: token.address,
        minOutputUsd: gmsol ? 0n : p.receiveUsd!,
        decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
        swapPath: [],
      };
  const origin = OrderTxnOrigin.EditCollateral;
  const target = { positionKey: position.key, orderKey: undefined };
  if (gmsol)
    return {
      origin,
      target,
      createOrderParams: [params],
      updateOrderParams: [],
      cancelOrderParams: [],
      evmTxnParams: undefined,
    };
  const create = "payTokenAddress" in params ? buildIncreaseOrderPayload(params) : buildDecreaseOrderPayload(params);
  if (p.isDeposit && swap)
    create.orderPayload.numbers.minOutputAmount = applySlippageToMinOut(p.allowedSlippage, swap.minOutputAmount);
  return orderBatchFromEvmParams({
    origin,
    target,
    evmTxnParams: { createOrderParams: [create], updateOrderParams: [], cancelOrderParams: [] },
  });
}

export function buildTriggerOrdersBatch(p: TpSlBatchInputs & { position: PositionInfo }) {
  const tradeMath = p.position.marketInfo?.tradeMath;
  const { createOrderParams, updateOrderParams, cancelOrderParams, rowEntries } = buildTpSlBatchParams({
    ...p,
    tradeMath,
  });
  const orderBatch: OrderBatch = {
    origin: OrderTxnOrigin.Triggers,
    target: { positionKey: p.position.key, orderKey: undefined },
    createOrderParams,
    updateOrderParams,
    cancelOrderParams,
    evmTxnParams:
      tradeMath === "gmsol"
        ? undefined
        : {
            createOrderParams: createOrderParams.map(buildDecreaseOrderPayload),
            updateOrderParams: updateOrderParams.map(buildUpdateOrderPayload),
            cancelOrderParams,
          },
  };
  return { orderBatch, rowEntries };
}

export function buildUpdateOrderBatch(p: {
  chainId: UpdateOrderParams["chainId"];
  order: OrderInfo;
  // The order when editing began, not the current query result when the form rerenders.
  initial: OrderBatchUpdateParams["initial"];
  existingPosition: PositionInfo | undefined;
  sizeDeltaUsd: bigint | undefined;
  triggerPrice: bigint | undefined;
  swapTriggerPrice: bigint | undefined;
  acceptablePrice: bigint | undefined;
  minOutputAmount: bigint | undefined;
  decreasePositionSwapType: DecreasePositionSwapType | undefined;
  executionFeeTopUp: bigint;
  executionGasLimit: bigint | undefined;
  isMarginDeposit: boolean;
  // A swap order has no position market to tell its protocol; the network does.
  isEvmNetwork: boolean;
}): OrderBatch | undefined {
  const { order } = p;
  // TWAP editing has a separate form: a TWAP aggregate is never a single editable order account.
  if (order.isTwap) return undefined;
  const gmsol = order.isSwap ? !p.isEvmNetwork : order.marketInfo.tradeMath === "gmsol";
  const isTrigger = isTriggerDecreaseOrderType(order.orderType);
  const proposedSize = p.sizeDeltaUsd ?? order.sizeDeltaUsd;
  const params: OrderBatchUpdateParams = {
    ...(gmsol && !order.isSwap && p.initial !== undefined ? { initial: p.initial } : {}),
    ...getOrderPayoutAddresses(order),
    chainId: p.chainId,
    orderKey: order.key,
    orderType: order.orderType,
    indexTokenAddress: order.isSwap ? zeroAddress : order.indexToken.address,
    sizeDeltaUsd:
      order.isSwap || p.isMarginDeposit
        ? 0n
        : gmsol && isTrigger
          ? getPositionCloseSizeDeltaUsdForUpdate({
              inputSizeDeltaUsd: proposedSize,
              storedSizeDeltaUsd: order.sizeDeltaUsd,
              positionSizeUsd: p.existingPosition?.sizeInUsd,
            })
          : proposedSize,
    triggerPrice: (order.isSwap ? p.swapTriggerPrice : p.triggerPrice) ?? order.triggerPrice,
    acceptablePrice: order.isSwap ? 0n : p.acceptablePrice ?? order.acceptablePrice,
    minOutputAmount: p.minOutputAmount ?? order.minOutputAmount,
    decreasePositionSwapType: order.isSwap
      ? order.decreasePositionSwapType
      : p.decreasePositionSwapType ?? order.decreasePositionSwapType,
    autoCancel: gmsol ? false : order.autoCancel,
    validFromTime: !gmsol && isTrigger ? order.validFromTime : 0n,
    executionFeeTopUp: gmsol ? 0n : p.executionFeeTopUp,
    executionGasLimit: gmsol ? 0n : p.executionGasLimit,
  };
  return {
    origin: OrderTxnOrigin.Update,
    target: { orderKey: order.key, positionKey: undefined },
    createOrderParams: [],
    updateOrderParams: [params],
    cancelOrderParams: [],
    evmTxnParams: gmsol
      ? undefined
      : { createOrderParams: [], updateOrderParams: [buildUpdateOrderPayload(params)], cancelOrderParams: [] },
  };
}

export function buildCancelOrdersBatch({
  orders,
  isEvm,
}: {
  orders: readonly OrderInfo[];
  isEvm: boolean;
}): OrderBatch {
  // An EVM TWAP expands into its parts. Keep the unsupported Solana aggregate as one refused row.
  const cancelOrderParams = orders.flatMap((order) =>
    isEvm || !order.isTwap ? getCancelOrderParams(order) : [{ orderKey: order.key, ...getOrderPayoutAddresses(order) }]
  );
  return {
    origin: OrderTxnOrigin.Cancel,
    target: { orderKey: orders.length === 1 ? orders[0].key : undefined, positionKey: undefined },
    createOrderParams: [],
    updateOrderParams: [],
    cancelOrderParams,
    evmTxnParams: isEvm ? { createOrderParams: [], updateOrderParams: [], cancelOrderParams } : undefined,
  };
}
