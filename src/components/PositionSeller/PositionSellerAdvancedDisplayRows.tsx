import { Trans, t } from "@lingui/macro";

import { usePositionSeller } from "context/SyntheticsStateContext/hooks/positionSellerHooks";
import {
  selectPositionSellerDecreaseAmounts,
  selectPositionSellerFees,
  selectPositionSellerNextPositionValuesForDecrease,
  selectPositionSellerPosition,
} from "context/SyntheticsStateContext/selectors/positionSellerSelectors";
import {
  selectBreakdownNetPriceImpactEnabled,
  selectIsSetAcceptablePriceImpactEnabled,
} from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { GasPaymentParams } from "domain/synthetics/express";
import type { NetworkFeeSource } from "domain/synthetics/fees/networkFeeSource";
import { OrderType } from "domain/synthetics/orders";
import { formatLeverageParts } from "domain/synthetics/positions";
import { OrderOption } from "domain/synthetics/trade/usePositionSellerState";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { formatDeltaUsdParts, formatUsdParts } from "lib/numbers";

import { DeltaUsdValue } from "components/NumericValue/DeltaUsdValue";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

import { AcceptablePriceImpactInputRow } from "../AcceptablePriceImpactInputRow/AcceptablePriceImpactInputRow";
import { ExpandableRow } from "../ExpandableRow";
import { NetworkFeeRow } from "../NetworkFeeRow/NetworkFeeRow";
import { SyntheticsInfoRow } from "../SyntheticsInfoRow";
import { SolanaGtRewardRow } from "../TradeFeesRow/SolanaGtRewardRow";
import { TradeFeesRow } from "../TradeFeesRow/TradeFeesRow";
import { AllowedSlippageRow } from "./rows/AllowedSlippageRow";
import { ExitPriceRow } from "../ExitPriceRow/ExitPriceRow";

export type Props = {
  triggerPriceInputValue: string;
  slippageInputId: string;
  gasPaymentParams?: GasPaymentParams;
  feeSource: NetworkFeeSource | undefined;
  isNetworkFeeRowHidden?: boolean;
};

export function PositionSellerAdvancedRows({
  triggerPriceInputValue,
  slippageInputId,
  gasPaymentParams,
  feeSource,
  isNetworkFeeRowHidden,
}: Props) {
  const [open, setOpen] = useLocalStorageSerializeKey("position-seller-advanced-display-rows-open", false);
  const position = useSelector(selectPositionSellerPosition);
  const breakdownNetPriceImpactEnabled = useSelector(selectBreakdownNetPriceImpactEnabled);
  const isSetAcceptablePriceImpactEnabled = useSelector(selectIsSetAcceptablePriceImpactEnabled);

  const {
    allowedSlippage,
    defaultTriggerAcceptablePriceImpactBps,
    orderOption,
    setAllowedSlippage,
    setSelectedTriggerAcceptablePriceImpactBps,
    selectedTriggerAcceptablePriceImpactBps,
  } = usePositionSeller();

  const isTwap = orderOption === OrderOption.Twap;
  const decreaseAmounts = useSelector(selectPositionSellerDecreaseAmounts);

  const nextPositionValues = useSelector(selectPositionSellerNextPositionValuesForDecrease);

  const { fees, executionFee } = useSelector(selectPositionSellerFees);

  const isStopLoss = decreaseAmounts?.triggerOrderType === OrderType.StopLossDecrease;

  const acceptablePriceImpactInputRow = (
    <AcceptablePriceImpactInputRow
      notAvailable={!triggerPriceInputValue || isStopLoss || !decreaseAmounts}
      acceptablePriceImpactBps={selectedTriggerAcceptablePriceImpactBps}
      recommendedAcceptablePriceImpactBps={defaultTriggerAcceptablePriceImpactBps}
      priceImpactFeeBps={fees?.decreasePositionPriceImpact?.bps}
      setAcceptablePriceImpactBps={setSelectedTriggerAcceptablePriceImpactBps}
    />
  );

  const sizeRow = (
    <SyntheticsInfoRow
      label={t`Size`}
      value={
        <ValueTransition
          from={formatUsdParts(position?.sizeInUsd)}
          to={formatUsdParts(nextPositionValues?.nextSizeUsd)}
        />
      }
    />
  );

  let leverageValue: React.ReactNode = "-";

  if (decreaseAmounts?.isFullClose) {
    leverageValue = t`N/A`;
  } else if (position) {
    if (decreaseAmounts?.sizeDeltaUsd === position.sizeInUsd) {
      leverageValue = "-";
    } else {
      leverageValue = (
        <ValueTransition
          from={formatLeverageParts(position.leverage)}
          to={formatLeverageParts(nextPositionValues?.nextLeverage)}
        />
      );
    }
  }

  if (!position) {
    return null;
  }

  return (
    <ExpandableRow
      title={t`Execution details`}
      open={open}
      onToggle={setOpen}
      wrapped
      contentClassName="flex flex-col gap-14"
    >
      <ExitPriceRow
        fees={fees}
        price={position.markPrice}
        isLong={position.isLong}
        sizeDeltaInTokens={decreaseAmounts?.sizeDeltaInTokens}
        indexTokenDecimals={position.indexToken.decimals}
        visualMultiplier={position.indexToken.visualMultiplier}
      />
      <TradeFeesRow {...fees} feesType="decrease" tradeMath={position.marketInfo?.tradeMath} />
      <SolanaGtRewardRow
        fees={fees}
        feesType="decrease"
        tradeMath={position.marketInfo?.tradeMath}
        marketTokenAddress={position.marketInfo?.marketTokenAddress}
      />
      {!isNetworkFeeRowHidden && (
        <NetworkFeeRow executionFee={executionFee} gasPaymentParams={gasPaymentParams} feeSource={feeSource} />
      )}

      {isTwap ? (
        isSetAcceptablePriceImpactEnabled ? (
          acceptablePriceImpactInputRow
        ) : null
      ) : (
        <AllowedSlippageRow
          allowedSlippage={allowedSlippage}
          setAllowedSlippage={setAllowedSlippage}
          slippageInputId={slippageInputId}
        />
      )}

      {!isTwap && (
        <>
          {breakdownNetPriceImpactEnabled && (
            <SyntheticsInfoRow
              label={t`Stored price impact`}
              value={
                nextPositionValues?.nextPendingImpactDeltaUsd !== undefined &&
                position?.pendingImpactUsd !== undefined ? (
                  <ValueTransition
                    from={formatDeltaUsdParts(position?.pendingImpactUsd)}
                    to={formatDeltaUsdParts(nextPositionValues?.nextPendingImpactDeltaUsd)}
                  />
                ) : (
                  <DeltaUsdValue deltaUsd={nextPositionValues?.nextPendingImpactDeltaUsd} />
                )
              }
              valueClassName="numbers"
            />
          )}
          <SyntheticsInfoRow label={t`Leverage`} value={leverageValue} />
          {sizeRow}
          <SyntheticsInfoRow
            label={
              <StandardTooltip
                handle={<Trans>Margin ({position?.collateralToken?.symbol})</Trans>}
                content={t`Current margin excludes pending borrow and funding fees. Post-close margin reflects realized PnL and settled fees.`}
              />
            }
            value={
              <ValueTransition
                from={formatUsdParts(position?.collateralUsd)}
                to={formatUsdParts(nextPositionValues?.nextCollateralUsd)}
              />
            }
          />
        </>
      )}
    </ExpandableRow>
  );
}
