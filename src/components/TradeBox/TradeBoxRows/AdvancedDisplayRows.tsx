import { t, Trans } from "@lingui/macro";
import { ReactNode, useCallback, useMemo } from "react";
import { maxUint256 } from "viem";

import { getNetworkFeatures } from "config/features";
import {
  selectIsSetAcceptablePriceImpactEnabled,
  selectShowDebugValues,
} from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { selectSelectedMarketVisualMultiplier } from "context/SyntheticsStateContext/selectors/shared/marketSelectors";
import {
  selectIsWaitingForExternalSwapQuote,
  selectTradeboxAllowedSlippage,
  selectTradeboxAdvancedOptions,
  selectTradeboxCollateralToken,
  selectTradeboxDecreasePositionAmounts,
  selectTradeboxDefaultTriggerAcceptablePriceImpactBps,
  selectTradeboxFees,
  selectTradeboxIncreasePositionAmounts,
  selectTradeboxMarketInfo,
  selectTradeboxNextPositionValues,
  selectTradeboxExistingPositionForPreview,
  selectTradeboxSelectedTriggerAcceptablePriceImpactBps,
  selectTradeboxSetAdvancedOptions,
  selectTradeboxSetUserSelectedAcceptablePriceImpactBps,
  selectTradeboxTradeFeesType,
  selectTradeboxTradeFlags,
  selectTradeboxTriggerPrice,
  selectTradeboxToToken,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxCollateralSpreadInfo } from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxCollateralSpreadInfo";
import { selectTradeboxLiquidityInfo } from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxLiquidityInfo";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { GasPaymentParams } from "domain/synthetics/express";
import type { NetworkFeeSource } from "domain/synthetics/fees/networkFeeSource";
import { OrderType } from "domain/synthetics/orders";
import type { NativeNetworkFeeEstimateResult } from "domain/synthetics/orders/orderTxnSender";
import { formatLeverageParts } from "domain/synthetics/positions";
import { useChainId } from "lib/chains";
import { formatUsdParts } from "lib/numbers";
import { ExecutionFee } from "sdk/utils/fees/types";
import { isStopIncreaseOrderType } from "sdk/utils/orders";
import { getEntryPrice } from "sdk/utils/positions";
import { convertToUsd } from "sdk/utils/tokens";
import { applySlippageToPrice } from "sdk/utils/trade/trade";

import { AcceptablePriceImpactInputRow } from "components/AcceptablePriceImpactInputRow/AcceptablePriceImpactInputRow";
import { ExitPriceRow } from "components/ExitPriceRow/ExitPriceRow";
import { ExpandableRow } from "components/ExpandableRow";
import { NativeNetworkFeeRow } from "components/NetworkFeeRow/NativeNetworkFeeRow";
import { NetworkFeeRow } from "components/NetworkFeeRow/NetworkFeeRow";
import { NumericValue } from "components/NumericValue/NumericValue";
import { UsdPriceValue } from "components/NumericValue/UsdPriceValue";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { SolanaGtRewardRow } from "components/TradeFeesRow/SolanaGtRewardRow";
import { TradeFeesRow } from "components/TradeFeesRow/TradeFeesRow";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

import { AllowedSlippageRow } from "./AllowedSlippageRow";
import { AvailableLiquidityRow } from "./AvailableLiquidityRow";
import { CollateralSpreadRow } from "./CollateralSpreadRow";
import { EntryPriceRow } from "./EntryPriceRow";
import { NextStoredImpactRows } from "./NextStoredImpactRows";
import { SwapDebugRow } from "./SwapDebugRow";
import { SwapRouteRow } from "./SwapRouteRow";
import { SwapSpreadRow } from "./SwapSpreadRow";
import { useTradeboxAllowedSwapSlippageValues } from "../hooks/useTradeboxAllowedSwapSlippageValues";

function LeverageInfoRows() {
  const { isIncrease, isTrigger } = useSelector(selectTradeboxTradeFlags);
  const nextPositionValues = useSelector(selectTradeboxNextPositionValues);
  const increaseAmounts = useSelector(selectTradeboxIncreasePositionAmounts);
  const decreaseAmounts = useSelector(selectTradeboxDecreasePositionAmounts);
  const existingPosition = useSelector(selectTradeboxExistingPositionForPreview);

  if (isIncrease && existingPosition) {
    return (
      <SyntheticsInfoRow
        label={t`Leverage`}
        value={
          nextPositionValues?.nextLeverage && increaseAmounts?.sizeDeltaUsd && increaseAmounts?.sizeDeltaUsd > 0 ? (
            <ValueTransition
              from={formatLeverageParts(existingPosition?.leverage)}
              to={formatLeverageParts(nextPositionValues?.nextLeverage) || "-"}
            />
          ) : (
            "-"
          )
        }
      />
    );
  } else if (isTrigger && existingPosition) {
    let leverageValue: ReactNode = "-";

    if (decreaseAmounts?.isFullClose) {
      leverageValue = t`N/A`;
    } else if (existingPosition.sizeInUsd === (decreaseAmounts?.sizeDeltaUsd || 0n)) {
      leverageValue = "-";
    } else {
      leverageValue = (
        <ValueTransition
          from={formatLeverageParts(existingPosition.leverage)}
          to={formatLeverageParts(nextPositionValues?.nextLeverage)}
        />
      );
    }

    return (
      <>
        <SyntheticsInfoRow label={t`Leverage`} value={leverageValue} valueClassName="numbers" />
      </>
    );
  }

  return null;
}

function ExistingPositionInfoRows() {
  const existingPosition = useSelector(selectTradeboxExistingPositionForPreview);
  const nextPositionValues = useSelector(selectTradeboxNextPositionValues);
  const increaseAmounts = useSelector(selectTradeboxIncreasePositionAmounts);
  const { isSwap } = useSelector(selectTradeboxTradeFlags);

  if (!existingPosition || isSwap) {
    return null;
  }

  const existingCollateralUsd =
    increaseAmounts && increaseAmounts.collateralPrice > 0n
      ? convertToUsd(
          existingPosition.collateralAmount,
          existingPosition.collateralToken.decimals,
          increaseAmounts.collateralPrice
        )
      : existingPosition.collateralUsd;

  return (
    <>
      {existingPosition?.sizeInUsd !== undefined && existingPosition.sizeInUsd > 0 && (
        <SyntheticsInfoRow
          label={t`Size`}
          value={
            <ValueTransition
              from={formatUsdParts(existingPosition.sizeInUsd)}
              to={formatUsdParts(nextPositionValues?.nextSizeUsd)}
            />
          }
        />
      )}
      <SyntheticsInfoRow
        label={t`Margin (${existingPosition?.collateralToken?.symbol})`}
        value={
          <ValueTransition
            from={formatUsdParts(existingCollateralUsd)}
            to={formatUsdParts(nextPositionValues?.nextCollateralUsd)}
          />
        }
      />
    </>
  );
}

// a new limit position funded by an aggregator swap gets the margin the quote delivers, which can differ from the slider
function NewPositionFundedMarginRows() {
  const existingPosition = useSelector(selectTradeboxExistingPositionForPreview);
  const nextPositionValues = useSelector(selectTradeboxNextPositionValues);
  const increaseAmounts = useSelector(selectTradeboxIncreasePositionAmounts);
  const collateralToken = useSelector(selectTradeboxCollateralToken);

  if (existingPosition || !increaseAmounts || increaseAmounts.sizeDeltaUsd <= 0n) {
    return null;
  }

  return (
    <>
      <SyntheticsInfoRow
        label={t`Margin (${collateralToken?.symbol})`}
        value={<NumericValue parts={formatUsdParts(nextPositionValues?.nextCollateralUsd)} fallback="-" />}
      />
      <SyntheticsInfoRow
        label={t`Leverage`}
        value={<NumericValue parts={formatLeverageParts(nextPositionValues?.nextLeverage)} fallback="-" />}
        valueClassName="numbers"
      />
    </>
  );
}

export function TradeBoxAdvancedGroups({
  slippageInputId,
  gasPaymentParams,
  totalExecutionFee,
  feeSource,
  nativeNetworkFee,
}: {
  slippageInputId: string;
  gasPaymentParams: GasPaymentParams | undefined;
  totalExecutionFee: ExecutionFee | undefined;
  feeSource: NetworkFeeSource | undefined;
  nativeNetworkFee?: NativeNetworkFeeEstimateResult;
}) {
  const { networkId } = useChainId();
  const features = getNetworkFeatures(networkId);
  const tradeMath = useSelector(selectTradeboxMarketInfo)?.tradeMath;
  const toToken = useSelector(selectTradeboxToToken);
  const allowedSlippage = useSelector(selectTradeboxAllowedSlippage);
  const options = useSelector(selectTradeboxAdvancedOptions);
  const setOptions = useSelector(selectTradeboxSetAdvancedOptions);
  const tradeFlags = useSelector(selectTradeboxTradeFlags);
  const { isSwap, isMarket, isLimit, isTrigger, isTwap, isLong } = tradeFlags;

  const { isLiquidityRisk } = useSelector(selectTradeboxLiquidityInfo);

  const fees = useSelector(selectTradeboxFees);
  const feesType = useSelector(selectTradeboxTradeFeesType);
  const increaseAmounts = useSelector(selectTradeboxIncreasePositionAmounts);
  const decreaseAmounts = useSelector(selectTradeboxDecreasePositionAmounts);
  const limitPrice = useSelector(selectTradeboxTriggerPrice);
  const isWaitingForExternalSwapQuote = useSelector(selectIsWaitingForExternalSwapQuote);

  const setUserSelectedAcceptablePriceImpactBps = useSelector(selectTradeboxSetUserSelectedAcceptablePriceImpactBps);
  const selectedTriggerAcceptablePriceImpactBps = useSelector(selectTradeboxSelectedTriggerAcceptablePriceImpactBps);
  const defaultTriggerAcceptablePriceImpactBps = useSelector(selectTradeboxDefaultTriggerAcceptablePriceImpactBps);
  const isSetAcceptablePriceImpactEnabled = useSelector(selectIsSetAcceptablePriceImpactEnabled);
  const showDebugValues = useSelector(selectShowDebugValues);

  useTradeboxAllowedSwapSlippageValues();

  const isPriceImpactInputDisabled = useMemo(() => {
    if (isLimit && increaseAmounts) {
      if (increaseAmounts.limitOrderType && isStopIncreaseOrderType(increaseAmounts.limitOrderType)) {
        return true;
      }

      return limitPrice === undefined || limitPrice === 0n;
    }

    return decreaseAmounts && decreaseAmounts.triggerOrderType === OrderType.StopLossDecrease;
  }, [decreaseAmounts, increaseAmounts, isLimit, limitPrice]);

  // the aggregator swap of a limit increase runs at order creation, bounded by this slippage
  const isLimitExternalSwap =
    isLimit && !isSwap && (increaseAmounts?.swapStrategy.type === "externalSwap" || isWaitingForExternalSwapQuote);

  const collateralSpreadInfo = useSelector(selectTradeboxCollateralSpreadInfo);

  const hasError = useMemo(() => {
    return isLiquidityRisk || collateralSpreadInfo?.isHigh;
  }, [isLiquidityRisk, collateralSpreadInfo]);

  const toggleAdvancedDisplay = useCallback(
    (value: boolean) => {
      setOptions((ops) => ({
        ...ops,
        advancedDisplay: value,
      }));
    },
    [setOptions]
  );

  const isVisible = options.advancedDisplay;
  const marketInfo = useSelector(selectTradeboxMarketInfo);
  const visualMultiplier = useSelector(selectSelectedMarketVisualMultiplier);
  let executionPriceRow: ReactNode;
  if (features.executionPriceRow && !isSwap) {
    const bound = isTrigger ? decreaseAmounts?.acceptablePrice : increaseAmounts?.acceptablePrice;
    const acceptablePrice =
      bound !== undefined && bound > 0n && bound < maxUint256 ? (
        <UsdPriceValue
          price={isMarket && !isTrigger ? applySlippageToPrice(allowedSlippage, bound, true, isLong) : bound}
          visualMultiplier={toToken?.visualMultiplier}
        />
      ) : undefined;

    if (isTrigger) {
      // ExitPriceRow already shows the impact-adjusted decrease price.
      executionPriceRow = acceptablePrice && <SyntheticsInfoRow label={t`Acceptable price`} value={acceptablePrice} />;
    } else {
      const executionPrice = (
        <UsdPriceValue
          price={
            increaseAmounts && toToken
              ? getEntryPrice({
                  sizeInUsd: increaseAmounts.sizeDeltaUsd,
                  sizeInTokens: increaseAmounts.sizeDeltaInTokens,
                  indexToken: toToken,
                })
              : undefined
          }
          visualMultiplier={toToken?.visualMultiplier}
        />
      );
      executionPriceRow = (
        <SyntheticsInfoRow
          label={t`Execution price`}
          value={
            acceptablePrice ? (
              <StandardTooltip
                handle={executionPrice}
                content={
                  <div>
                    {t`Acceptable price`}: {acceptablePrice}
                  </div>
                }
              />
            ) : (
              executionPrice
            )
          }
        />
      );
    }
  }

  return (
    <ExpandableRow
      open={isVisible}
      title={t`Execution details`}
      onToggle={toggleAdvancedDisplay}
      disableCollapseOnError={false}
      hasError={hasError}
      contentClassName="flex flex-col gap-14"
      scrollIntoViewOnMobile
      wrapped
    >
      {isTrigger ? (
        <ExitPriceRow
          fees={fees}
          price={limitPrice}
          isLong={isLong}
          sizeDeltaInTokens={decreaseAmounts?.sizeDeltaInTokens}
          indexTokenDecimals={marketInfo?.indexToken.decimals}
          visualMultiplier={visualMultiplier}
        />
      ) : null}
      {(isLimit || isTrigger || isTwap) && !isSwap && isSetAcceptablePriceImpactEnabled && (
        <>
          <AcceptablePriceImpactInputRow
            notAvailable={
              isPriceImpactInputDisabled ||
              defaultTriggerAcceptablePriceImpactBps === undefined ||
              selectedTriggerAcceptablePriceImpactBps === undefined
            }
            acceptablePriceImpactBps={selectedTriggerAcceptablePriceImpactBps}
            recommendedAcceptablePriceImpactBps={defaultTriggerAcceptablePriceImpactBps}
            priceImpactFeeBps={
              isTrigger ? fees?.decreasePositionPriceImpact?.bps : fees?.increasePositionPriceImpact?.bps
            }
            setAcceptablePriceImpactBps={setUserSelectedAcceptablePriceImpactBps}
          />
        </>
      )}

      {executionPriceRow}
      <TradeFeesRow {...fees} feesType={feesType} tradeMath={tradeMath} />
      <SolanaGtRewardRow
        fees={fees}
        feesType={feesType}
        tradeMath={tradeMath}
        marketTokenAddress={marketInfo?.marketTokenAddress}
      />
      {showDebugValues && <SwapDebugRow />}
      {features.networkFeeEstimate ? (
        <NetworkFeeRow executionFee={totalExecutionFee} gasPaymentParams={gasPaymentParams} feeSource={feeSource} />
      ) : nativeNetworkFee ? (
        <NativeNetworkFeeRow estimateResult={nativeNetworkFee} />
      ) : null}

      {isTwap && isSwap ? (
        <SyntheticsInfoRow label={<Trans>Acceptable swap impact</Trans>} value={<Trans>N/A</Trans>} />
      ) : null}

      {/* only when isSwap */}
      {isSwap && <SwapRouteRow />}
      {isSwap && <SwapSpreadRow />}
      {(isLimit || isTwap) && <AvailableLiquidityRow />}
      {/* only when isMarket and not a swap */}
      {!isTwap && (
        <>
          {isMarket && !isSwap && <CollateralSpreadRow />}
          {!isSwap && (isMarket || isLimitExternalSwap) && <AllowedSlippageRow slippageInputId={slippageInputId} />}
          {!isSwap && features.pendingPriceImpact && <NextStoredImpactRows />}
          <LeverageInfoRows />
          {isLimitExternalSwap && <NewPositionFundedMarginRows />}
          <EntryPriceRow />
          <ExistingPositionInfoRows />
        </>
      )}
    </ExpandableRow>
  );
}
