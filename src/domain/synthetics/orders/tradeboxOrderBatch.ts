import { getAttachedTriggerAmounts, isActiveAttachedTrigger } from "domain/synthetics/sidecarOrders/attachedTriggers";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { MAX_PERCENTAGE } from "domain/synthetics/sidecarOrders/utils";
import { buildTpSlCreateParams, type TpSlCreatePayloadEntry } from "domain/tpsl/sidecar";
import { getPositionCloseSizeDeltaUsdForPayload } from "domain/tpsl/utils";
import type { MarketInfo } from "sdk/utils/markets/types";
import { OrderType } from "sdk/utils/orders/types";
import type { BatchOrderTxnParams, CommonOrderParams, DecreasePositionOrderParams } from "sdk/utils/orderTransactions";
import type { DecreasePositionAmounts, IncreasePositionAmounts } from "sdk/utils/trade/types";

import { OrderTxnOrigin, type OrderBatch, type OrderBatchIncreaseParams } from "./orderBatch";
import { orderBatchFromEvmParams } from "./positionOrderBatches";

// The ExchangeRouter encoder and the protocol-specific sender consume the same form-derived params.
export function buildTradeboxIncreaseParams(p: {
  commonParams: CommonOrderParams;
  marketAddress: string;
  indexTokenAddress: string;
  collateralTokenAddress: string;
  fromTokenAddress: string;
  increaseAmounts: IncreasePositionAmounts;
  isLong: boolean;
  isLimit: boolean;
  triggerPrice: bigint | undefined;
}): OrderBatchIncreaseParams {
  const amounts = p.increaseAmounts;
  return {
    ...p.commonParams,
    payTokenAddress: p.fromTokenAddress,
    payTokenAmount: amounts.initialCollateralAmount,
    collateralTokenAddress: p.collateralTokenAddress,
    collateralDeltaAmount: amounts.collateralDeltaAmount,
    swapPath: amounts.swapStrategy.swapPathStats?.swapPath ?? [],
    externalSwapQuote: amounts.swapStrategy.externalSwapQuote,
    sizeDeltaUsd: amounts.sizeDeltaUsd,
    sizeDeltaInTokens: amounts.sizeDeltaInTokens,
    acceptablePrice: amounts.acceptablePrice,
    triggerPrice: p.isLimit ? p.triggerPrice : undefined,
    orderType: amounts.limitOrderType ?? OrderType.MarketIncrease,
    isLong: p.isLong,
    marketAddress: p.marketAddress,
    indexTokenAddress: p.indexTokenAddress,
  };
}

export function buildTradeboxTriggerParams(p: {
  tradeMath: MarketInfo["tradeMath"];
  commonParams: CommonOrderParams;
  marketAddress: string;
  indexTokenAddress: string;
  collateralTokenAddress: string;
  decreaseAmounts: DecreasePositionAmounts;
  isLong: boolean;
  autoCancel: boolean;
}): DecreasePositionOrderParams | undefined {
  const amounts = p.decreaseAmounts;
  if (amounts.triggerOrderType === undefined) return undefined;
  return {
    ...p.commonParams,
    allowedSlippage: 0,
    orderType: amounts.triggerOrderType,
    marketAddress: p.marketAddress,
    indexTokenAddress: p.indexTokenAddress,
    collateralTokenAddress: p.collateralTokenAddress,
    collateralDeltaAmount: amounts.collateralDeltaAmount ?? 0n,
    receiveTokenAddress: p.collateralTokenAddress,
    swapPath: [],
    sizeDeltaUsd: getPositionCloseSizeDeltaUsdForPayload(
      amounts.sizeDeltaUsd,
      p.tradeMath === "gmsol" && amounts.isFullClose
    ),
    sizeDeltaInTokens: amounts.sizeDeltaInTokens,
    triggerPrice: amounts.triggerPrice,
    acceptablePrice: amounts.acceptablePrice,
    decreasePositionSwapType: amounts.decreaseSwapType,
    externalSwapQuote: undefined,
    minOutputUsd: 0n,
    isLong: p.isLong,
    autoCancel: p.autoCancel,
  };
}

/** A cleared new row is absent. An invalid or edited visible row invalidates the whole increase. */
function getTradeboxGmsolSidecarEntries(p: {
  isTpSlEnabled: boolean;
  isLimit: boolean;
  hasSidecarError: boolean;
  entries: readonly SidecarOrderEntry[];
}): TpSlCreatePayloadEntry[] | undefined {
  if (!p.isTpSlEnabled || p.isLimit) return [];
  if (p.hasSidecarError) return undefined;
  const entries: TpSlCreatePayloadEntry[] = [];
  for (const entry of p.entries) {
    if (!isActiveAttachedTrigger(entry)) continue;
    const amounts = getAttachedTriggerAmounts(entry);
    if (typeof amounts === "string") return undefined;
    entries.push({
      amounts,
      sizeDeltaUsd: getPositionCloseSizeDeltaUsdForPayload(
        amounts.sizeDeltaUsd,
        entry.percentage?.value === MAX_PERCENTAGE
      ),
    });
  }
  return entries;
}

export function buildTradeboxOrderBatch(p: {
  primary: OrderBatch["createOrderParams"][number];
  sidecars: Pick<OrderBatch, "createOrderParams" | "updateOrderParams" | "cancelOrderParams">;
  evmTxnParams: BatchOrderTxnParams | undefined;
  positionKey: string | undefined;
}): OrderBatch {
  const origin = OrderTxnOrigin.Tradebox;
  const target = { positionKey: p.positionKey, orderKey: undefined };
  if (p.evmTxnParams) return orderBatchFromEvmParams({ origin, target, evmTxnParams: p.evmTxnParams });
  return {
    origin,
    target,
    evmTxnParams: undefined,
    createOrderParams: [p.primary, ...p.sidecars.createOrderParams],
    updateOrderParams: p.sidecars.updateOrderParams,
    cancelOrderParams: p.sidecars.cancelOrderParams,
  };
}

/** Both the TradeBox and its non-serving shadow compose the same primary selector with the full visible form rows. */
export function buildTradeboxGmsolBatch(p: {
  primary: OrderBatch["createOrderParams"][number] | undefined;
  positionKey: string | undefined;
  marketInfo: MarketInfo | undefined;
  account: string | undefined;
  collateralAddress: string | undefined;
  chainId: number;
  isLong: boolean;
  isIncrease: boolean;
  isLimit: boolean;
  isTpSlEnabled: boolean;
  entries: readonly SidecarOrderEntry[];
  hasSidecarError: boolean;
}): OrderBatch | undefined {
  const { primary, marketInfo, account, collateralAddress } = p;
  if (
    !primary ||
    !marketInfo ||
    marketInfo.tradeMath !== "gmsol" ||
    !account ||
    !collateralAddress ||
    !("marketAddress" in primary) ||
    primary.marketAddress !== marketInfo.marketTokenAddress ||
    primary.indexTokenAddress !== marketInfo.indexToken.address ||
    primary.receiver !== account ||
    primary.collateralTokenAddress !== collateralAddress ||
    primary.isLong !== p.isLong
  )
    return undefined;
  if (p.isIncrease) {
    if (primary.orderType !== (p.isLimit ? OrderType.LimitIncrease : OrderType.MarketIncrease)) return undefined;
  } else if (
    !p.positionKey ||
    (primary.orderType !== OrderType.LimitDecrease && primary.orderType !== OrderType.StopLossDecrease)
  )
    return undefined;

  const eligible = p.isIncrease ? getTradeboxGmsolSidecarEntries(p) : [];
  if (!eligible) return undefined;
  const creates = buildTpSlCreateParams({
    tradeMath: marketInfo.tradeMath,
    autoCancelOrdersLimit: 0,
    chainId: p.chainId,
    account,
    marketAddress: marketInfo.marketTokenAddress,
    indexTokenAddress: marketInfo.indexToken.address,
    collateralTokenAddress: collateralAddress,
    isLong: p.isLong,
    entries: eligible,
    userReferralCode: undefined,
  });
  if (creates.length !== eligible.length) return undefined;
  return buildTradeboxOrderBatch({
    primary,
    sidecars: { createOrderParams: creates, updateOrderParams: [], cancelOrderParams: [] },
    positionKey: p.positionKey,
    evmTxnParams: undefined,
  });
}
