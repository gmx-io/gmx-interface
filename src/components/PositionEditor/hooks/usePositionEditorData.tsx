import { useMemo } from "react";

import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  usePositionsConstants,
  useUserReferralInfo,
  useProDiscountFactor,
  useFeeDiscountFactor,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import {
  usePositionEditorDepositMode,
  usePositionEditorPosition,
  usePositionEditorTriggerPrice,
} from "context/SyntheticsStateContext/hooks/positionEditorHooks";
import {
  selectPositionEditorCollateralInputAmountAndUsd,
  selectPositionEditorDepositSwapAmounts,
  selectPositionEditorSelectedCollateralToken,
} from "context/SyntheticsStateContext/selectors/positionEditorSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getMarginDepositProjections } from "domain/synthetics/orders/marginDeposit";
import { getLeverage, getLiquidationPrice } from "domain/synthetics/positions";
import { convertToTokenAmount, getIsEquivalentTokens } from "domain/synthetics/tokens";
import { Operation } from "domain/synthetics/trade/usePositionEditorState";
import { getIsSwapPathFillable } from "domain/synthetics/usdgPools/usdcConversion";
import { bigMath } from "sdk/utils/bigmath";

import { Options, usePositionEditorFees } from "./usePositionEditorFees";

export function usePositionEditorData({ operation }: Options) {
  const { isPnlInLeverage } = useSettings();

  const userReferralInfo = useUserReferralInfo();
  const proDiscountFactor = useProDiscountFactor();
  const feeDiscountFactor = useFeeDiscountFactor();

  const position = usePositionEditorPosition();
  const { minCollateralUsd } = usePositionsConstants(position?.marketAddress);

  const isDeposit = operation === Operation.Deposit;

  const [depositMode] = usePositionEditorDepositMode();
  const triggerPrice = usePositionEditorTriggerPrice();
  const isAtPriceDeposit = isDeposit && depositMode === "atPrice";

  const collateralToken = useSelector(selectPositionEditorSelectedCollateralToken);
  const { collateralDeltaAmount, collateralDeltaUsd } = useSelector(selectPositionEditorCollateralInputAmountAndUsd);
  const depositSwapAmounts = useSelector(selectPositionEditorDepositSwapAmounts);

  const collateralPrice = collateralToken?.prices.minPrice;

  const { fees } = usePositionEditorFees({
    operation,
  });

  return useMemo(() => {
    if (
      !position?.marketInfo ||
      collateralDeltaUsd === undefined ||
      collateralDeltaUsd < 0 ||
      minCollateralUsd === undefined ||
      !fees?.totalFees
    ) {
      return {};
    }

    // swap fees are already taken out of the converted amount
    const depositSwap = isDeposit ? depositSwapAmounts : undefined;

    if (depositSwap && !getIsSwapPathFillable(depositSwap.swapStrategy.swapPathStats)) {
      return {};
    }
    const totalFeesUsd = depositSwap
      ? bigMath.abs((fees.borrowFee?.deltaUsd ?? 0n) + (fees.fundingFee?.deltaUsd ?? 0n))
      : bigMath.abs(fees.totalFees.deltaUsd);

    if (isAtPriceDeposit) {
      const isPositionCollateralSelected =
        collateralToken !== undefined && getIsEquivalentTokens(collateralToken, position.collateralToken);

      if (!isPositionCollateralSelected || triggerPrice === undefined || collateralDeltaAmount === undefined) {
        return {};
      }

      const projections = getMarginDepositProjections({
        position,
        depositAmount: collateralDeltaAmount,
        triggerPrice,
        minCollateralUsd,
        userReferralInfo,
        proDiscountFactor,
        feeDiscountFactor,
        pendingFeesUsd: totalFeesUsd,
        isPnlInLeverage,
      });

      if (!projections) {
        return {};
      }

      return {
        nextCollateralUsd: projections.nextCollateralUsd,
        nextLeverage: projections.nextLeverage,
        nextLiqPrice: projections.nextLiqPrice,
        receiveUsd: 0n,
        receiveAmount: 0n,
      };
    }

    const nextCollateralUsd = isDeposit
      ? position.collateralUsd - totalFeesUsd + (depositSwap?.usdOut ?? collateralDeltaUsd)
      : position.collateralUsd - totalFeesUsd - collateralDeltaUsd;

    const nextCollateralAmount = convertToTokenAmount(
      nextCollateralUsd,
      position.collateralToken.decimals,
      position.collateralToken.prices.minPrice
    )!;

    const receiveUsd = isDeposit ? 0n : collateralDeltaUsd;
    const receiveAmount = convertToTokenAmount(receiveUsd, collateralToken?.decimals, collateralPrice)!;

    const nextLeverageParams = {
      sizeInUsd: position.sizeInUsd,
      collateralUsd: nextCollateralUsd,
      pendingBorrowingFeesUsd: 0n,
      pendingFundingFeesUsd: 0n,
    };

    const nextLeverageWithoutPnl = getLeverage({ ...nextLeverageParams, pnl: undefined });
    const nextLeverageWithPnl = getLeverage({ ...nextLeverageParams, pnl: position.pnl });
    const nextLeverage = isPnlInLeverage ? nextLeverageWithPnl : nextLeverageWithoutPnl;

    const nextLiqPrice = getLiquidationPrice({
      sizeInUsd: position.sizeInUsd,
      sizeInTokens: position.sizeInTokens,
      collateralUsd: nextCollateralUsd,
      collateralAmount: nextCollateralAmount,
      collateralToken: position.collateralToken,
      marketInfo: position.marketInfo,
      pendingImpactAmount: position.pendingImpactAmount,
      userReferralInfo,
      proDiscountFactor,
      feeDiscountFactor,
      pendingFundingFeesUsd: 0n,
      pendingBorrowingFeesUsd: 0n,
      isLong: position.isLong,
      minCollateralUsd,
      cappedPnlHistory: position,
    });

    return {
      nextCollateralUsd,
      nextLeverage,
      nextLeverageWithPnl,
      nextLeverageWithoutPnl,
      nextLiqPrice,
      receiveUsd,
      receiveAmount,
    };
  }, [
    collateralDeltaAmount,
    collateralDeltaUsd,
    collateralPrice,
    collateralToken,
    depositSwapAmounts,
    fees,
    isAtPriceDeposit,
    isDeposit,
    minCollateralUsd,
    position,
    isPnlInLeverage,
    triggerPrice,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
  ]);
}
