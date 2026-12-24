import { maxUint256 } from "viem";

import { PendingOrderChangeKind, type PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import {
  getOrderPayoutAddresses,
  type CancelOrderTxnParams,
  type OrderPayoutAddresses,
} from "sdk/utils/orderTransactions";
import { getCollateralPriceAtIndexPrice } from "sdk/utils/positions";
import type { UserReferralInfo } from "sdk/utils/referrals/types";

import { OrderType } from "./types";
import { PositionInfo, getLeverage, getLiquidationPrice, getPositionPnlUsd } from "../positions";
import { TokenData, convertToTokenAmount, convertToUsd } from "../tokens";

/** `isTwap` is optional: trade actions lack it and must pass it explicitly. */
export type MarginDepositOrderLike = {
  orderType: OrderType;
  sizeDeltaUsd: bigint;
  initialCollateralDeltaAmount: bigint;
  isTwap?: boolean;
};

/** Adds collateral to an existing position at a trigger price without changing its size. */
export function isMarginDepositOrder(order: MarginDepositOrderLike): boolean {
  if (order.isTwap === true) {
    return false;
  }

  return (
    order.orderType === OrderType.LimitIncrease && order.sizeDeltaUsd === 0n && order.initialCollateralDeltaAmount > 0n
  );
}

/** Contracts auto-cancel only decrease orders, so a full close cancels margin deposits in the same batch. */
export function getMarginDepositCancelOrderParams(
  positionOrders: (MarginDepositOrderLike & OrderPayoutAddresses & { key: string })[],
  pendingOrderChanges: PendingOrderChangesData
): CancelOrderTxnParams[] {
  // a deposit with a pending cancel is cancelled already, and a second cancel request would revert
  const isCancelPending = (orderKey: string) => pendingOrderChanges[orderKey]?.kind === PendingOrderChangeKind.Cancel;

  return positionOrders
    .filter((order) => isMarginDepositOrder(order) && !isCancelPending(order.key))
    .map((order) => ({ orderKey: order.key, orderType: order.orderType, ...getOrderPayoutAddresses(order) }));
}

/** Collateral that follows the index is repriced with it at execution, so the deposit is valued there. */
export function getMarginDepositValuationPrice(p: {
  collateralToken: TokenData;
  indexToken: TokenData;
  triggerPrice: bigint | undefined;
  isLong: boolean;
}): bigint {
  const { collateralToken, indexToken, triggerPrice, isLong } = p;

  if (triggerPrice === undefined || triggerPrice <= 0n) {
    return collateralToken.prices.minPrice;
  }

  return getCollateralPriceAtIndexPrice({ collateralToken, indexToken, indexPrice: triggerPrice, isLong });
}

export type MarginDepositProjections = {
  depositUsdAtTrigger: bigint;
  nextCollateralUsd: bigint;
  nextCollateralAmount: bigint;
  nextLeverage: bigint | undefined;
  nextLiqPrice: bigint | undefined;
};

/** Mirrors usePositionEditorData: pending fees are folded into the collateral, 0n fees passed down. */
export function getMarginDepositProjections(p: {
  position: PositionInfo;
  depositAmount: bigint;
  triggerPrice: bigint | undefined;
  minCollateralUsd: bigint | undefined;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor: bigint | undefined;
  feeDiscountFactor?: bigint;
  pendingFeesUsd: bigint;
  isPnlInLeverage?: boolean;
}): MarginDepositProjections | undefined {
  const { position, depositAmount, triggerPrice, minCollateralUsd, userReferralInfo, pendingFeesUsd, isPnlInLeverage } =
    p;
  const { marketInfo, collateralToken } = position;

  if (!marketInfo || minCollateralUsd === undefined) {
    return undefined;
  }

  const valuationPrice = getMarginDepositValuationPrice({
    collateralToken,
    indexToken: marketInfo.indexToken,
    triggerPrice,
    isLong: position.isLong,
  });

  const depositUsdAtTrigger = convertToUsd(depositAmount, collateralToken.decimals, valuationPrice)!;

  const nextCollateralUsd = position.collateralUsd - pendingFeesUsd + depositUsdAtTrigger;
  // derived in token units so the index-token-collateral branch of getLiquidationPrice stays exact
  const nextCollateralAmount =
    position.collateralAmount +
    convertToTokenAmount(depositUsdAtTrigger - pendingFeesUsd, collateralToken.decimals, valuationPrice)!;

  const pnlAtTrigger =
    triggerPrice !== undefined && triggerPrice > 0n
      ? getPositionPnlUsd({
          marketInfo,
          sizeInUsd: position.sizeInUsd,
          sizeInTokens: position.sizeInTokens,
          markPrice: triggerPrice,
          isLong: position.isLong,
          cappedPnlHistory: position,
        })
      : position.pnl;

  const nextLeverage = getLeverage({
    sizeInUsd: position.sizeInUsd,
    collateralUsd: nextCollateralUsd,
    pendingBorrowingFeesUsd: 0n,
    pendingFundingFeesUsd: 0n,
    pnl: isPnlInLeverage === true ? pnlAtTrigger : 0n,
  });

  const nextLiqPrice = getLiquidationPrice({
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    collateralUsd: nextCollateralUsd,
    collateralAmount: nextCollateralAmount,
    collateralToken,
    marketInfo,
    pendingImpactAmount: position.pendingImpactAmount,
    userReferralInfo,
    proDiscountFactor: p.proDiscountFactor,
    feeDiscountFactor: p.feeDiscountFactor,
    pendingFundingFeesUsd: 0n,
    pendingBorrowingFeesUsd: 0n,
    isLong: position.isLong,
    minCollateralUsd,
    cappedPnlHistory: position,
  });

  return {
    depositUsdAtTrigger,
    nextCollateralUsd,
    nextCollateralAmount,
    nextLeverage,
    nextLiqPrice,
  };
}

export type MarginDepositRiskLevel = "insufficient" | "beyondCurrentLiq";

function getIsComparableLiqPrice(liqPrice: bigint | undefined): liqPrice is bigint {
  return liqPrice !== undefined && liqPrice > 0n && liqPrice < maxUint256;
}

/** "insufficient" — still liquidatable at the trigger after the deposit; "beyondCurrentLiq" — trigger at or past the current liq price. */
export function getMarginDepositRiskLevel(p: {
  isLong: boolean;
  triggerPrice: bigint | undefined;
  currentLiqPrice: bigint | undefined;
  nextLiqPrice: bigint | undefined;
}): MarginDepositRiskLevel | undefined {
  const { isLong, triggerPrice, currentLiqPrice, nextLiqPrice } = p;

  if (triggerPrice === undefined || triggerPrice <= 0n) {
    return undefined;
  }

  if (getIsComparableLiqPrice(nextLiqPrice)) {
    const isStillLiquidatable = isLong ? triggerPrice <= nextLiqPrice : triggerPrice >= nextLiqPrice;

    if (isStillLiquidatable) {
      return "insufficient";
    }
  }

  if (getIsComparableLiqPrice(currentLiqPrice)) {
    const isBeyondCurrentLiq = isLong ? triggerPrice <= currentLiqPrice : triggerPrice >= currentLiqPrice;

    if (isBeyondCurrentLiq) {
      return "beyondCurrentLiq";
    }
  }

  return undefined;
}
