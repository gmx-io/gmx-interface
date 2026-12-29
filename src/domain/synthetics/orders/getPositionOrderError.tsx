import { t } from "@lingui/macro";

import { BASIS_POINTS_DIVISOR } from "config/factors";
import {
  DecreasePositionSwapType,
  OrderType,
  PositionOrderInfo,
  isLimitIncreaseOrderType,
  isStopIncreaseOrderType,
  isTriggerDecreaseOrderType,
} from "domain/synthetics/orders";
import { getMarginDepositRiskLevel, isMarginDepositOrder } from "domain/synthetics/orders/marginDeposit";
import { PositionInfoLoaded } from "domain/synthetics/positions";
import { NextPositionValues } from "domain/synthetics/trade";
import { getPositionCloseSizeDeltaUsdForDisplay } from "domain/tpsl/utils";
import { getIsMaxLeverageMarginReason, PositionMarginState } from "sdk/utils/trade/increaseMarginCheck";

export function getTriggerDecreaseMarkPriceError({
  orderType,
  isLong,
  triggerPrice,
  markPrice,
}: {
  orderType: OrderType;
  isLong: boolean;
  triggerPrice: bigint;
  markPrice: bigint;
}): string | undefined {
  if (isLong) {
    if (orderType === OrderType.LimitDecrease && triggerPrice <= markPrice) {
      return t`Set trigger price above mark price`;
    }

    if (orderType === OrderType.StopLossDecrease && triggerPrice >= markPrice) {
      return t`Set trigger price below mark price`;
    }
  } else {
    if (orderType === OrderType.LimitDecrease && triggerPrice >= markPrice) {
      return t`Set trigger price below mark price`;
    }

    if (orderType === OrderType.StopLossDecrease && triggerPrice <= markPrice) {
      return t`Set trigger price above mark price`;
    }
  }

  return undefined;
}

export function getPositionOrderError({
  positionOrder,
  markPrice,
  sizeDeltaUsd,
  triggerPrice,
  acceptablePrice,
  existingPosition,
  nextPositionValuesForIncrease,
  maxAllowedLeverage,
  marginDepositNextLiqPrice,
  resultingPositionMarginState,
  isResultingPositionCheckBlocking,
  isCostUnpayable,
  decreasePositionSwapType,
  hasSizeChange = false,
}: {
  positionOrder: PositionOrderInfo;
  markPrice: bigint | undefined;
  sizeDeltaUsd: bigint | undefined;
  triggerPrice: bigint | undefined;
  acceptablePrice: bigint | undefined;
  existingPosition: PositionInfoLoaded | undefined;
  nextPositionValuesForIncrease: NextPositionValues | undefined;
  maxAllowedLeverage: number | undefined;
  marginDepositNextLiqPrice?: bigint;
  resultingPositionMarginState?: PositionMarginState;
  isResultingPositionCheckBlocking?: boolean;
  isCostUnpayable?: boolean;
  decreasePositionSwapType?: DecreasePositionSwapType;
  hasSizeChange?: boolean;
}): string | undefined {
  const isMarginDeposit = isMarginDepositOrder(positionOrder);
  const isReceiveModeUnchanged =
    decreasePositionSwapType === undefined || decreasePositionSwapType === positionOrder.decreasePositionSwapType;

  if (markPrice === undefined) {
    return t`Loading...`;
  }

  if (sizeDeltaUsd === undefined || sizeDeltaUsd < 0 || (hasSizeChange && sizeDeltaUsd === 0n)) {
    return t`Enter an amount`;
  }

  if (triggerPrice === undefined || triggerPrice < 0) {
    return t`Enter a price`;
  }

  if (
    !hasSizeChange &&
    sizeDeltaUsd === positionOrder.sizeDeltaUsd &&
    triggerPrice === positionOrder.triggerPrice! &&
    acceptablePrice === positionOrder.acceptablePrice &&
    isReceiveModeUnchanged
  ) {
    return isMarginDeposit ? t`Enter a new price` : t`Enter a new amount or price`;
  }

  if (isLimitIncreaseOrderType(positionOrder.orderType)) {
    if (positionOrder.isLong) {
      if (triggerPrice >= markPrice) {
        return t`Set limit price below mark price`;
      }
    } else {
      if (triggerPrice <= markPrice) {
        return t`Set limit price above mark price`;
      }
    }
  } else if (isStopIncreaseOrderType(positionOrder.orderType)) {
    if (positionOrder.isLong && triggerPrice <= markPrice) {
      return t`Set stop price above mark price`;
    } else if (!positionOrder.isLong && triggerPrice >= markPrice) {
      return t`Set stop price below mark price`;
    }
  }

  if (isTriggerDecreaseOrderType(positionOrder.orderType)) {
    if (markPrice === undefined) {
      return t`Loading...`;
    }

    const orderSizeDeltaUsdForCompare = getPositionCloseSizeDeltaUsdForDisplay(
      positionOrder.sizeDeltaUsd ?? 0n,
      existingPosition?.sizeInUsd
    );

    const isSizeAndPriceUnchanged =
      !hasSizeChange &&
      sizeDeltaUsd === orderSizeDeltaUsdForCompare &&
      triggerPrice === positionOrder.triggerPrice &&
      acceptablePrice === positionOrder.acceptablePrice;

    if (isSizeAndPriceUnchanged) {
      if (isReceiveModeUnchanged) return t`Enter a new size or price`;
      // A pending entry can have a valid attached TP/SL on the other side of today's mark.
      if (!existingPosition) return;
    }

    if (sizeDeltaUsd === 0n && orderSizeDeltaUsdForCompare > 0n) {
      return t`Enter an amount`;
    }

    if (existingPosition && sizeDeltaUsd > existingPosition.sizeInUsd) {
      return t`Max close amount exceeded`;
    }

    // a beyond-liq trigger alone only warns (getTpSlLiqPriceWarning); unpayable costs below still block

    const markPriceError = getTriggerDecreaseMarkPriceError({
      orderType: positionOrder.orderType,
      isLong: positionOrder.isLong,
      triggerPrice,
      markPrice,
    });

    if (markPriceError) {
      return markPriceError;
    }

    if (isCostUnpayable) {
      return t`Insufficient collateral to cover order costs`;
    }
  }

  // the standard increase checks assume a positive size
  if (isMarginDeposit) {
    const riskLevel = getMarginDepositRiskLevel({
      isLong: positionOrder.isLong,
      triggerPrice,
      currentLiqPrice: existingPosition?.liquidationPrice,
      nextLiqPrice: marginDepositNextLiqPrice,
    });

    if (riskLevel === "insufficient") {
      return t`Insufficient deposit at trigger price`;
    }

    return undefined;
  }

  if (isLimitIncreaseOrderType(positionOrder.orderType)) {
    if (
      nextPositionValuesForIncrease?.nextLeverage !== undefined &&
      maxAllowedLeverage !== undefined &&
      nextPositionValuesForIncrease.nextLeverage > maxAllowedLeverage
    ) {
      return t`Max leverage: ${(maxAllowedLeverage / BASIS_POINTS_DIVISOR).toFixed(1)}x`;
    }
  }

  if (
    (isLimitIncreaseOrderType(positionOrder.orderType) || isStopIncreaseOrderType(positionOrder.orderType)) &&
    resultingPositionMarginState?.isLiquidatable &&
    isResultingPositionCheckBlocking
  ) {
    return getIsMaxLeverageMarginReason(resultingPositionMarginState.reason)
      ? t`Max leverage exceeded`
      : t`Invalid liquidation price`;
  }
}
