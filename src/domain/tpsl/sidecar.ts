import { UI_FEE_RECEIVER_ACCOUNT } from "config/ui";
import type { selectUserReferralInfo } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { getIsGmxAccountOrder } from "domain/synthetics/express/feeBalance";
import type { MarketInfo } from "domain/synthetics/markets";
import { getMarketIndexName, getMarketPoolName } from "domain/synthetics/markets";
import { DecreasePositionSwapType, OrderType, PositionOrderInfo } from "domain/synthetics/orders";
import {
  OrderBatchEntryList,
  type OrderBatchEntryRef,
  type OrderBatchUpdateParams,
} from "domain/synthetics/orders/orderBatch";
import { getOrderBatchUpdateInitial } from "domain/synthetics/orders/orderBatchUpdateInitial";
import type { PositionInfo, PositionInfoLoaded } from "domain/synthetics/positions";
import { getPendingMockPosition } from "domain/synthetics/positions/usePositions";
import type { TokenData } from "domain/synthetics/tokens";
import { getDecreasePositionAmounts } from "domain/synthetics/trade";
import type { DecreasePositionAmounts } from "domain/synthetics/trade";
import { bigMath } from "sdk/utils/bigmath";
import { isDelayedOrderType } from "sdk/utils/orderChanges/utils";
import {
  CancelOrderTxnParams,
  DecreasePositionOrderParams,
  getCancelOrderParams,
  getOrderPayoutAddresses,
  UpdateOrderParams,
} from "sdk/utils/orderTransactions";
import { getCollateralAmountInIndexTokens } from "sdk/utils/positions";
import { getDecreasePositionSizeDeltaInTokens } from "sdk/utils/trade/decrease";

import {
  FULL_POSITION_CLOSE_SIZE_DELTA_USD,
  getPositionCloseSizeDeltaUsdForDisplay,
  isFullPositionCloseSizeDeltaUsd,
} from "./utils";

export type BuildTpSlPositionInfoParams = {
  positionKey?: string;
  marketInfo?: MarketInfo;
  collateralToken?: TokenData;
  isLong?: boolean;
  isIncrease: boolean;
  sizeDeltaUsd?: bigint;
  sizeDeltaInTokens?: bigint;
  collateralDeltaAmount?: bigint;
  markPrice?: bigint;
  entryPrice?: bigint;
  liquidationPrice?: bigint;
  collateralUsd?: bigint;
  remainingCollateralUsd?: bigint;
  remainingCollateralAmount?: bigint;
  netValue?: bigint;
  leverage?: bigint;
  leverageWithPnl?: bigint;
  leverageWithoutPnl?: bigint;
  existingPosition?: PositionInfo;
  includeExistingFees?: boolean;
  requirePositiveSizes?: boolean;
};

export type TpSlInputPositionData = {
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  positionSizeInTokens: bigint;
  collateralUsd: bigint;
  collateralAmountInIndexTokens?: bigint;
  entryPrice: bigint;
  referencePrice?: bigint;
  liquidationPrice?: bigint;
  isLong: boolean;
  indexTokenDecimals: number;
  visualMultiplier?: number;
};

export function buildTpSlInputPositionData(p: {
  position?: Pick<
    PositionInfo,
    "sizeInUsd" | "sizeInTokens" | "collateralUsd" | "collateralAmount" | "entryPrice" | "liquidationPrice" | "isLong"
  >;
  closeSizeUsd: bigint | undefined;
  collateralUsd?: bigint;
  collateralToken?: TokenData;
  indexToken?: TokenData;
  indexTokenDecimals: number;
  visualMultiplier?: number;
  referencePrice?: bigint;
}): TpSlInputPositionData | undefined {
  if (!p.position) {
    return undefined;
  }

  const { sizeInUsd } = p.position;

  return {
    sizeInUsd,
    sizeInTokens: getDecreasePositionSizeDeltaInTokens({
      ...p.position,
      sizeDeltaUsd: getPositionCloseSizeDeltaUsdForDisplay(p.closeSizeUsd ?? sizeInUsd, sizeInUsd),
    }),
    positionSizeInTokens: p.position.sizeInTokens,
    collateralUsd: p.collateralUsd ?? p.position.collateralUsd ?? 0n,
    collateralAmountInIndexTokens:
      p.collateralToken && p.indexToken
        ? getCollateralAmountInIndexTokens({
            collateralToken: p.collateralToken,
            indexToken: p.indexToken,
            collateralAmount: p.position.collateralAmount,
            isLong: p.position.isLong,
          })
        : undefined,
    entryPrice: p.position.entryPrice ?? 0n,
    referencePrice: p.referencePrice,
    liquidationPrice: p.position.liquidationPrice,
    isLong: p.position.isLong,
    indexTokenDecimals: p.indexTokenDecimals,
    visualMultiplier: p.visualMultiplier,
  };
}

export function buildTpSlPositionInfo(p: BuildTpSlPositionInfoParams): PositionInfoLoaded | undefined {
  if (!p.positionKey || !p.marketInfo || !p.collateralToken) {
    return undefined;
  }

  const sizeDeltaUsd = p.sizeDeltaUsd ?? 0n;
  const sizeDeltaInTokens = p.sizeDeltaInTokens ?? 0n;
  const collateralDeltaAmount = p.collateralDeltaAmount ?? 0n;

  if (p.requirePositiveSizes && (sizeDeltaUsd <= 0n || sizeDeltaInTokens <= 0n)) {
    return undefined;
  }

  // A Solana preview has no position account until one is returned by the API.
  // Keep that identity absent instead of hashing base58 addresses as EVM addresses.
  const contractKey = p.marketInfo.tradeMath === "gmsol" ? p.existingPosition?.contractKey ?? "" : undefined;
  const pending = getPendingMockPosition(
    {
      isIncrease: p.isIncrease,
      positionKey: p.positionKey,
      sizeDeltaUsd,
      sizeDeltaInTokens,
      collateralDeltaAmount,
      updatedAt: Date.now(),
      updatedAtBlock: 0n,
    },
    contractKey
  );

  const indexName = getMarketIndexName(p.marketInfo);
  const poolName = getMarketPoolName(p.marketInfo);
  const feeSource = p.includeExistingFees ? p.existingPosition : undefined;
  const isLong = p.isLong ?? pending.isLong;

  const markPrice = p.markPrice ?? feeSource?.markPrice ?? 0n;
  const entryPrice = p.entryPrice ?? feeSource?.entryPrice;
  const liquidationPrice = p.liquidationPrice ?? feeSource?.liquidationPrice;

  const leverage = p.leverage ?? feeSource?.leverage;
  const leverageWithPnl = p.leverageWithPnl ?? feeSource?.leverageWithPnl ?? leverage;
  const leverageWithoutPnl = p.leverageWithoutPnl ?? feeSource?.leverageWithoutPnl ?? leverage;

  return {
    ...pending,
    marketInfo: p.marketInfo,
    market: p.marketInfo,
    indexToken: p.marketInfo.indexToken,
    indexName,
    poolName,
    longToken: p.marketInfo.longToken,
    shortToken: p.marketInfo.shortToken,
    collateralToken: p.collateralToken,
    pnlToken: isLong ? p.marketInfo.longToken : p.marketInfo.shortToken,
    markPrice,
    entryPrice,
    liquidationPrice,
    collateralUsd: p.collateralUsd ?? feeSource?.collateralUsd ?? 0n,
    remainingCollateralUsd: p.remainingCollateralUsd ?? feeSource?.remainingCollateralUsd ?? 0n,
    remainingCollateralAmount: p.remainingCollateralAmount ?? feeSource?.remainingCollateralAmount ?? 0n,
    netValue: p.netValue ?? feeSource?.netValue ?? 0n,
    hasLowCollateral: false,
    leverage,
    leverageWithPnl,
    leverageWithoutPnl,
    pnl: 0n,
    pnlPercentage: 0n,
    pnlAfterFees: 0n,
    pnlAfterFeesPercentage: 0n,
    netValueAfterAllFees: feeSource?.netValueAfterAllFees ?? 0n,
    pnlAfterAllFees: 0n,
    pnlAfterAllFeesPercentage: 0n,
    closingFeeUsd: 0n,
    uiFeeUsd: 0n,
    pendingFundingFeesUsd: feeSource?.pendingFundingFeesUsd ?? 0n,
    pendingBorrowingFeesUsd: feeSource?.pendingBorrowingFeesUsd ?? 0n,
    pendingClaimableFundingFeesUsd: feeSource?.pendingClaimableFundingFeesUsd ?? 0n,
    pendingImpactAmount: feeSource?.pendingImpactAmount ?? 0n,
    positionFeeAmount: feeSource?.positionFeeAmount ?? 0n,
    netPriceImapctDeltaUsd: feeSource?.netPriceImapctDeltaUsd ?? 0n,
    priceImpactDiffUsd: feeSource?.priceImpactDiffUsd ?? 0n,
    traderDiscountAmount: feeSource?.traderDiscountAmount ?? 0n,
    uiFeeAmount: feeSource?.uiFeeAmount ?? 0n,
    pendingImpactUsd: feeSource?.pendingImpactUsd ?? 0n,
    closePriceImpactDeltaUsd: feeSource?.closePriceImpactDeltaUsd ?? 0n,
  };
}

export function getTpSlDecreaseAmounts(p: {
  position: PositionInfoLoaded | undefined;
  closeSizeUsd: bigint | null | undefined;
  triggerPrice: bigint | null | undefined;
  triggerOrderType: OrderType.LimitDecrease | OrderType.StopLossDecrease | undefined;
  keepLeverage?: boolean;
  isLimit: boolean;
  limitPrice: bigint | undefined;
  minCollateralUsd: bigint | undefined;
  minPositionSizeUsd: bigint | undefined;
  uiFeeFactor: bigint | undefined;
  userReferralInfo: ReturnType<typeof selectUserReferralInfo> | undefined;
  isSetAcceptablePriceImpactEnabled: boolean;
  forceDecreaseSwapType?: DecreasePositionSwapType;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
}): DecreasePositionAmounts | undefined {
  if (
    !p.position ||
    p.closeSizeUsd === undefined ||
    p.closeSizeUsd === null ||
    p.triggerPrice === undefined ||
    p.triggerPrice === null ||
    p.minCollateralUsd === undefined ||
    p.minPositionSizeUsd === undefined ||
    p.uiFeeFactor === undefined ||
    !p.triggerOrderType
  ) {
    return undefined;
  }

  const params = {
    marketInfo: p.position.marketInfo,
    collateralToken: p.position.collateralToken,
    isLong: p.position.isLong,
    position: p.position,
    closeSizeUsd: p.closeSizeUsd,
    triggerPrice: p.triggerPrice,
    userReferralInfo: p.userReferralInfo,
    minCollateralUsd: p.minCollateralUsd,
    minPositionSizeUsd: p.minPositionSizeUsd,
    uiFeeFactor: p.uiFeeFactor,
    isLimit: p.isLimit,
    limitPrice: p.limitPrice,
    triggerOrderType: p.triggerOrderType,
    isSetAcceptablePriceImpactEnabled: p.isSetAcceptablePriceImpactEnabled,
    forceDecreaseSwapType: p.forceDecreaseSwapType,
    proDiscountFactor: p.proDiscountFactor,
    feeDiscountFactor: p.feeDiscountFactor,
  };
  const amounts = getDecreasePositionAmounts({ ...params, keepLeverage: p.keepLeverage ?? true });
  const isPartialQuotedAsFull =
    amounts.isFullClose && !isFullPositionCloseSizeDeltaUsd(p.closeSizeUsd, p.position.sizeInUsd);

  return isPartialQuotedAsFull ? getDecreasePositionAmounts({ ...params, keepLeverage: false }) : amounts;
}

/** A trigger quote may predict a full liquidation; the order must still preserve the requested partial size. */
export function getTpSlOrderAmounts({
  amounts,
  position,
  closeSizeUsd,
}: {
  amounts: DecreasePositionAmounts | undefined;
  position: PositionInfo;
  closeSizeUsd: bigint;
}): DecreasePositionAmounts | undefined {
  if (
    !amounts?.isFullClose ||
    position.sizeInUsd <= 0n ||
    isFullPositionCloseSizeDeltaUsd(closeSizeUsd, position.sizeInUsd)
  )
    return amounts;

  return {
    ...amounts,
    isFullClose: false,
    sizeDeltaUsd: closeSizeUsd,
    sizeDeltaInTokens: getDecreasePositionSizeDeltaInTokens({ ...position, sizeDeltaUsd: closeSizeUsd }),
    collateralDeltaAmount: 0n,
  };
}

export type TpSlCreatePayloadEntry = {
  amounts?: DecreasePositionAmounts;
  executionFeeAmount?: bigint;
  executionGasLimit?: bigint;
  sizeDeltaUsd?: bigint;
};

export type TpSlPayloadEntry = TpSlCreatePayloadEntry & {
  existingFullCloseOrder?: PositionOrderInfo;
};

type TpSlCreateInputs = {
  autoCancelOrdersLimit: number;
  chainId: number;
  account: string | undefined;
  marketAddress: string | undefined;
  indexTokenAddress: string | undefined;
  collateralTokenAddress: string | undefined;
  isLong: boolean | undefined;
  entries: TpSlCreatePayloadEntry[];
  userReferralCode: string | undefined;
};

export function buildTpSlCreateParams(
  p: TpSlCreateInputs & { tradeMath: MarketInfo["tradeMath"] }
): DecreasePositionOrderParams[] {
  if (
    !p.account ||
    !p.marketAddress ||
    !p.indexTokenAddress ||
    !p.collateralTokenAddress ||
    typeof p.isLong !== "boolean"
  ) {
    return [];
  }

  const { account, marketAddress, indexTokenAddress, collateralTokenAddress, isLong } = p;

  const validEntries = p.entries.filter((item): item is TpSlCreatePayloadEntry & { amounts: DecreasePositionAmounts } =>
    Boolean(item.amounts)
  );

  const isGmsol = p.tradeMath === "gmsol";
  if (
    isGmsol &&
    validEntries.some(
      ({ amounts }) =>
        amounts.triggerOrderType !== OrderType.LimitDecrease && amounts.triggerOrderType !== OrderType.StopLossDecrease
    )
  )
    return [];
  return validEntries.map((item, i): DecreasePositionOrderParams => {
    const amounts = item.amounts;

    return {
      chainId: p.chainId as DecreasePositionOrderParams["chainId"],
      receiver: account,
      collateralDeltaAmount: amounts.collateralDeltaAmount ?? 0n,
      collateralTokenAddress,
      sizeDeltaUsd: item.sizeDeltaUsd ?? amounts.sizeDeltaUsd,
      sizeDeltaInTokens: amounts.sizeDeltaInTokens,
      referralCode: isGmsol ? undefined : p.userReferralCode,
      uiFeeReceiver: isGmsol ? undefined : UI_FEE_RECEIVER_ACCOUNT,
      allowedSlippage: 0,
      orderType: amounts.triggerOrderType ?? OrderType.LimitDecrease,
      autoCancel: !isGmsol && i < p.autoCancelOrdersLimit,
      swapPath: [],
      externalSwapQuote: undefined,
      marketAddress,
      indexTokenAddress,
      isLong,
      acceptablePrice: amounts.acceptablePrice ?? 0n,
      triggerPrice: amounts.triggerPrice ?? 0n,
      receiveTokenAddress: collateralTokenAddress,
      minOutputUsd: 0n,
      decreasePositionSwapType: amounts.decreaseSwapType ?? DecreasePositionSwapType.NoSwap,
      executionFeeAmount: isGmsol ? 0n : item.executionFeeAmount ?? 0n,
      executionGasLimit: isGmsol ? 0n : item.executionGasLimit ?? 0n,
      validFromTime: 0n,
    };
  });
}

export type TpSlBatchInputs = {
  autoCancelOrdersLimit: number;
  chainId: number;
  account: string | undefined;
  marketAddress: string | undefined;
  indexTokenAddress: string | undefined;
  collateralTokenAddress: string | undefined;
  isLong: boolean | undefined;
  isGmxAccount: boolean;
  isGmxAccountPosition: boolean | undefined;
  isOrdersLoading: boolean;
  entries: TpSlPayloadEntry[];
  userReferralCode: string | undefined;
  /** selectOrderChangeApplyFee */
  orderChangeApplyFee: bigint | undefined;
};

export function buildTpSlBatchParams(p: TpSlBatchInputs & { tradeMath: MarketInfo["tradeMath"] }) {
  const rowEntries: (OrderBatchEntryRef | undefined)[] = new Array(p.entries.length).fill(undefined);
  const isGmsol = p.tradeMath === "gmsol";
  if ((!isGmsol && p.isGmxAccountPosition === undefined) || p.isOrdersLoading) {
    return { createOrderParams: [], updateOrderParams: [], cancelOrderParams: [], rowEntries };
  }

  const updateOrderParams: OrderBatchUpdateParams[] = [];
  const cancelOrderParams: CancelOrderTxnParams[] = [];
  const createEntries: TpSlCreatePayloadEntry[] = [];

  for (const [index, entry] of p.entries.entries()) {
    if (!entry.amounts) continue;
    if (entry.amounts.isFullClose && entry.existingFullCloseOrder) {
      const order = entry.existingFullCloseOrder;
      const nextSwapType = entry.amounts.decreaseSwapType ?? DecreasePositionSwapType.NoSwap;
      const movesPayoutToPositionBalance =
        !isGmsol && getIsGmxAccountOrder(order) !== p.isGmxAccountPosition && p.isGmxAccount === p.isGmxAccountPosition;

      // updateOrder before 2.2.1 can't change decreasePositionSwapType, so cancel + recreate when it differs.
      if (nextSwapType === order.decreasePositionSwapType && !movesPayoutToPositionBalance) {
        rowEntries[index] = { list: OrderBatchEntryList.Update, index: updateOrderParams.length };
        updateOrderParams.push({
          ...(isGmsol ? { initial: getOrderBatchUpdateInitial(order) } : {}),
          chainId: p.chainId as UpdateOrderParams["chainId"],
          indexTokenAddress: order.indexToken.address,
          orderKey: order.key,
          orderType: order.orderType,
          sizeDeltaUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD,
          triggerPrice: entry.amounts.triggerPrice ?? 0n,
          acceptablePrice: entry.amounts.acceptablePrice ?? 0n,
          minOutputAmount: order.minOutputAmount,
          autoCancel: isGmsol ? false : order.autoCancel,
          validFromTime: 0n,
          decreasePositionSwapType: order.decreasePositionSwapType,
          executionFeeTopUp: isGmsol
            ? 0n
            : bigMath.max(
                0n,
                (entry.executionFeeAmount ?? 0n) +
                  (isDelayedOrderType(order.orderType) ? p.orderChangeApplyFee ?? 0n : 0n) -
                  order.executionFee
              ),
          executionGasLimit: isGmsol ? 0n : entry.executionGasLimit,
          ...getOrderPayoutAddresses(order),
        });
        continue;
      }
      cancelOrderParams.push(...getCancelOrderParams(order));
    }

    rowEntries[index] = { list: OrderBatchEntryList.Create, index: createEntries.length };
    createEntries.push(entry);
  }

  const createOrderParams = buildTpSlCreateParams({
    tradeMath: p.tradeMath,
    autoCancelOrdersLimit: p.autoCancelOrdersLimit,
    chainId: p.chainId,
    account: p.account,
    marketAddress: p.marketAddress,
    indexTokenAddress: p.indexTokenAddress,
    collateralTokenAddress: p.collateralTokenAddress,
    isLong: p.isLong,
    entries: createEntries,
    userReferralCode: p.userReferralCode,
  });
  if (createOrderParams.length !== createEntries.length) {
    if (isGmsol) {
      return {
        createOrderParams: [],
        updateOrderParams: [],
        cancelOrderParams: [],
        rowEntries: rowEntries.fill(undefined),
      };
    }
    // The EVM encoder historically omits creates when their shared target is missing, but still allows updates.
    for (const [index, ref] of rowEntries.entries())
      if (ref?.list === OrderBatchEntryList.Create) rowEntries[index] = undefined;
  }

  return { createOrderParams, updateOrderParams, cancelOrderParams, rowEntries };
}
