import { t } from "@lingui/macro";

import type { OrderInfo, PositionOrderInfo } from "domain/synthetics/orders";
import { isTriggerDecreaseOrderType, isTwapOrder } from "domain/synthetics/orders";
import { getIsPositionInfoLoaded, type PositionInfo } from "domain/synthetics/positions";
import { convertToTokenAmount, convertToUsd } from "domain/synthetics/tokens";
import type { TokenData } from "domain/synthetics/tokens";
import type { DecreasePositionAmounts } from "domain/synthetics/trade";
import { DUST_USD } from "lib/legacy";
import { expandDecimals, MaxUint256 } from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";
import type { UserReferralInfo } from "sdk/utils/referrals/types";
import { getTriggerDecreaseRemainingPositionMarginState } from "sdk/utils/trade/decreaseMarginCheck";

export const FULL_POSITION_CLOSE_SIZE_DELTA_USD = MaxUint256;

export function isFullPositionCloseSizeDeltaUsd(sizeDeltaUsd: bigint | undefined, positionSizeUsd?: bigint) {
  if (sizeDeltaUsd === undefined) {
    return false;
  }

  if (sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD) {
    return true;
  }

  if (positionSizeUsd === undefined || positionSizeUsd <= 0n) {
    return false;
  }

  return sizeDeltaUsd >= positionSizeUsd || positionSizeUsd - sizeDeltaUsd < DUST_USD;
}

export function isFullClosePositionOrder(order: OrderInfo, positionSizeUsd?: bigint) {
  if (isTwapOrder(order)) {
    return false;
  }

  return (
    isTriggerDecreaseOrderType(order.orderType) && isFullPositionCloseSizeDeltaUsd(order.sizeDeltaUsd, positionSizeUsd)
  );
}

/** Fixed Solana orders can cover today's position without covering a later increase. */
export function isFullClosePositionOrderForDisplay(order: OrderInfo, positionSizeUsd?: bigint) {
  return isFullClosePositionOrder(
    order,
    !isTwapOrder(order) && !order.isSwap && order.marketInfo.tradeMath === "gmsol" ? undefined : positionSizeUsd
  );
}

export function getPositionCloseSizeDeltaUsdForDisplay(sizeDeltaUsd: bigint, positionSizeUsd?: bigint) {
  if (sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD) {
    return positionSizeUsd ?? 0n;
  }

  return isFullPositionCloseSizeDeltaUsd(sizeDeltaUsd, positionSizeUsd) && positionSizeUsd !== undefined
    ? positionSizeUsd
    : sizeDeltaUsd;
}

export function getPositionCloseSizeDeltaUsdForUpdate({
  inputSizeDeltaUsd,
  storedSizeDeltaUsd,
  positionSizeUsd,
}: {
  inputSizeDeltaUsd: bigint;
  storedSizeDeltaUsd: bigint;
  positionSizeUsd: bigint | undefined;
}) {
  return inputSizeDeltaUsd === getPositionCloseSizeDeltaUsdForDisplay(storedSizeDeltaUsd, positionSizeUsd)
    ? storedSizeDeltaUsd
    : inputSizeDeltaUsd;
}

export function getPositionCloseSizeDeltaUsdForPayload(sizeDeltaUsd: bigint, isFullClose: boolean) {
  return isFullClose ? FULL_POSITION_CLOSE_SIZE_DELTA_USD : sizeDeltaUsd;
}

export function getEditedOrderSizeDeltaUsd({
  order,
  inputSizeUsd,
  positionSizeUsd,
  isMaxSelected,
}: {
  order: Pick<OrderInfo, "orderType" | "sizeDeltaUsd">;
  inputSizeUsd: bigint;
  positionSizeUsd: bigint | undefined;
  isMaxSelected: boolean;
}) {
  if (!isTriggerDecreaseOrderType(order.orderType)) return inputSizeUsd;

  if (isMaxSelected && inputSizeUsd > 0n && isFullPositionCloseSizeDeltaUsd(inputSizeUsd, positionSizeUsd)) {
    return FULL_POSITION_CLOSE_SIZE_DELTA_USD;
  }

  return getPositionCloseSizeDeltaUsdForUpdate({
    inputSizeDeltaUsd: inputSizeUsd,
    storedSizeDeltaUsd: order.sizeDeltaUsd,
    positionSizeUsd,
  });
}

export function isTriggerBeyondLiquidation({
  triggerPrice,
  liquidationPrice,
  isLong,
}: {
  triggerPrice: bigint | undefined;
  liquidationPrice: bigint | undefined;
  isLong: boolean;
}): boolean {
  if (triggerPrice === undefined || triggerPrice <= 0n) {
    return false;
  }

  if (liquidationPrice === undefined || liquidationPrice <= 0n || liquidationPrice === MaxUint256) {
    return false;
  }

  return isLong ? triggerPrice <= liquidationPrice : triggerPrice >= liquidationPrice;
}

export function getTpSlLiqPriceWarning({
  triggerPrice,
  liquidationPrice,
  isLong,
}: {
  triggerPrice: bigint | undefined;
  liquidationPrice: bigint | undefined;
  isLong: boolean;
}): string | undefined {
  if (!isTriggerBeyondLiquidation({ triggerPrice, liquidationPrice, isLong })) {
    return undefined;
  }

  return t`This trigger price is beyond the current liquidation price. Your position may be liquidated before this TP/SL order can execute.`;
}

export type TpSlRemainingPositionEntry = {
  decreaseAmounts: DecreasePositionAmounts | undefined;
  getDecreaseAmountsWithoutKeepLeverage: () => DecreasePositionAmounts | undefined;
};

// like Close: the contract reverts a partial close whose costs exceed both the collateral and the profit
export function getIsTpSlCostUnpayable(decreaseAmounts: DecreasePositionAmounts | undefined) {
  return decreaseAmounts !== undefined && !decreaseAmounts.isFullClose && decreaseAmounts.unpaidCostUsd > 0n;
}

export type TpSlRemainingPositionWarning = {
  isTakeProfitAboveMaxLeverage: boolean;
  isStopLossAboveMaxLeverage: boolean;
  isKeepLeverageFix: boolean;
};

export function getTpSlRemainingPositionWarning(p: {
  position: PositionInfo;
  takeProfit: TpSlRemainingPositionEntry | undefined;
  stopLoss: TpSlRemainingPositionEntry | undefined;
  keepLeverage: boolean;
  minCollateralUsd: bigint | undefined;
  minPositionSizeUsd: bigint | undefined;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
}): TpSlRemainingPositionWarning | undefined {
  const { position, minCollateralUsd, minPositionSizeUsd } = p;

  if (!getIsPositionInfoLoaded(position) || minCollateralUsd === undefined || minPositionSizeUsd === undefined) {
    return undefined;
  }

  const getIsAboveMaxLeverage = (decreaseAmounts: DecreasePositionAmounts | undefined) => {
    if (
      !decreaseAmounts ||
      isTriggerBeyondLiquidation({
        triggerPrice: decreaseAmounts.triggerPrice,
        liquidationPrice: position.liquidationPrice,
        isLong: position.isLong,
      })
    ) {
      return false;
    }

    const marginState = getTriggerDecreaseRemainingPositionMarginState({
      marketInfo: position.marketInfo,
      collateralToken: position.collateralToken,
      isLong: position.isLong,
      position,
      decreaseAmounts,
      collateralDeltaAmount: decreaseAmounts.collateralDeltaAmount,
      minCollateralUsd,
      minPositionSizeUsd,
      userReferralInfo: p.userReferralInfo,
      proDiscountFactor: p.proDiscountFactor,
      feeDiscountFactor: p.feeDiscountFactor,
    });

    return marginState?.isLiquidatable === true;
  };

  const isTakeProfitAboveMaxLeverage = getIsAboveMaxLeverage(p.takeProfit?.decreaseAmounts);
  const isStopLossAboveMaxLeverage = getIsAboveMaxLeverage(p.stopLoss?.decreaseAmounts);

  if (!isTakeProfitAboveMaxLeverage && !isStopLossAboveMaxLeverage) {
    return undefined;
  }

  const isKeepLeverageFix =
    p.keepLeverage &&
    !getIsAboveMaxLeverage(p.takeProfit?.getDecreaseAmountsWithoutKeepLeverage()) &&
    !getIsAboveMaxLeverage(p.stopLoss?.getDecreaseAmountsWithoutKeepLeverage());

  return { isTakeProfitAboveMaxLeverage, isStopLossAboveMaxLeverage, isKeepLeverageFix };
}

// You can't lose more than your collateral, so floor a displayed loss at -collateral (-100%).
export function capLossAtCollateral(pnlUsd: bigint, collateralUsd: bigint | undefined): bigint {
  if (collateralUsd === undefined || collateralUsd <= 0n) {
    return pnlUsd;
  }

  return pnlUsd < -collateralUsd ? -collateralUsd : pnlUsd;
}

// Beyond the liquidation price you'll be liquidated and lose your whole margin (pending fees consume the
// rest of it), so show -collateral; within range it's the price PnL, still bounded by your collateral.
export function getCappedTpSlLossUsd({
  pnlUsd,
  collateralUsd,
  triggerPrice,
  liquidationPrice,
  isLong,
}: {
  pnlUsd: bigint;
  collateralUsd: bigint | undefined;
  triggerPrice: bigint | undefined;
  liquidationPrice: bigint | undefined;
  isLong: boolean;
}): bigint {
  if (
    collateralUsd !== undefined &&
    collateralUsd > 0n &&
    isTriggerBeyondLiquidation({ triggerPrice, liquidationPrice, isLong })
  ) {
    return -collateralUsd;
  }

  return capLossAtCollateral(pnlUsd, collateralUsd);
}

export function getTpSlCollateralUsdAtPrice({
  collateralUsd,
  collateralAmountInIndexTokens,
  indexTokenDecimals,
  price,
}: {
  collateralUsd: bigint;
  collateralAmountInIndexTokens: bigint | undefined;
  indexTokenDecimals: number;
  price: bigint | undefined;
}): bigint {
  if (collateralAmountInIndexTokens === undefined || price === undefined || price === 0n) {
    return collateralUsd;
  }

  return bigMath.mulDiv(collateralAmountInIndexTokens, price, expandDecimals(1, indexTokenDecimals));
}

export type TpSlEstimatedPnl = {
  pnlUsd: bigint;
  pnlPercentage?: bigint;
};

export function getCappedTpSlEstimatedPnl({
  estimatedPnl,
  collateralUsd,
  triggerPrice,
  liquidationPrice,
  isLong,
}: {
  estimatedPnl: TpSlEstimatedPnl;
  collateralUsd: bigint;
  triggerPrice: bigint | undefined;
  liquidationPrice: bigint | undefined;
  isLong: boolean;
}): TpSlEstimatedPnl {
  const pnlUsd = getCappedTpSlLossUsd({
    pnlUsd: estimatedPnl.pnlUsd,
    collateralUsd,
    triggerPrice,
    liquidationPrice,
    isLong,
  });

  if (pnlUsd === estimatedPnl.pnlUsd) {
    return estimatedPnl;
  }

  return {
    pnlUsd,
    pnlPercentage: collateralUsd > 0n ? bigMath.mulDiv(pnlUsd, 10000n, collateralUsd) : estimatedPnl.pnlPercentage,
  };
}

export function calculateTotalSizeUsd(p: {
  existingPositionSizeUsd: bigint | undefined;
  isLimitOrStopIncrease: boolean;
  order: PositionOrderInfo | undefined;
  sizeDeltaUsd: bigint;
}) {
  if (!p.isLimitOrStopIncrease || !p.order) {
    return 0n;
  }

  return (p.existingPositionSizeUsd ?? 0n) + p.sizeDeltaUsd;
}

export function calculateTotalSizeInTokens(p: {
  baseSizeInTokens: bigint | undefined;
  increaseSizeDeltaInTokens: bigint | undefined;
  isLimitOrStopIncrease: boolean;
  order: PositionOrderInfo | undefined;
  positionIndexToken: TokenData | undefined;
  sizeDeltaUsd: bigint;
  triggerPrice: bigint | undefined;
}) {
  if (!p.isLimitOrStopIncrease || !p.order) {
    return 0n;
  }

  const baseSizeInTokens = p.baseSizeInTokens ?? 0n;

  if (p.increaseSizeDeltaInTokens !== undefined) {
    return baseSizeInTokens + p.increaseSizeDeltaInTokens;
  }

  if (!p.positionIndexToken || p.triggerPrice === undefined || p.sizeDeltaUsd === 0n) {
    return baseSizeInTokens;
  }

  const orderSizeInTokens = convertToTokenAmount(p.sizeDeltaUsd, p.positionIndexToken.decimals, p.triggerPrice) ?? 0n;

  return baseSizeInTokens + orderSizeInTokens;
}

export function getCollateralDeltaAmount(p: {
  collateralDeltaAmount: bigint | undefined;
  isLimitOrStopIncrease: boolean;
  order: PositionOrderInfo | undefined;
}) {
  if (!p.isLimitOrStopIncrease || !p.order) {
    return 0n;
  }

  if (p.collateralDeltaAmount !== undefined) {
    return p.collateralDeltaAmount;
  }

  return p.order.initialCollateralDeltaAmount ?? 0n;
}

export function getCollateralDeltaUsd(p: {
  collateralDeltaAmount: bigint;
  collateralDeltaUsd: bigint | undefined;
  isLimitOrStopIncrease: boolean;
  order: PositionOrderInfo | undefined;
}) {
  if (!p.isLimitOrStopIncrease || !p.order) {
    return 0n;
  }

  if (p.collateralDeltaUsd !== undefined) {
    return p.collateralDeltaUsd;
  }

  return (
    convertToUsd(
      p.collateralDeltaAmount,
      p.order.targetCollateralToken.decimals,
      p.order.targetCollateralToken.prices.minPrice
    ) ?? 0n
  );
}
