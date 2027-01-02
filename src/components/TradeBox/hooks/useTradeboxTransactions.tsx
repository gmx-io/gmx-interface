import { t } from "@lingui/macro";
import { useCallback, useId, useMemo } from "react";

import { getNetworkFeatures } from "config/features";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useTokensData } from "context/SyntheticsStateContext/hooks/globalsHooks";
import { selectChartHeaderInfo } from "context/SyntheticsStateContext/selectors/chartSelectors";
import {
  selectIsExpressTransactionAvailable,
  selectSettlementChainGasPaymentToken,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccount,
  selectBlockTimestampData,
  selectIsFirstOrder,
  selectJitLiquidityMap,
  selectMarketsInfoData,
  selectSigner,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectExecutionFeeBufferBps,
  selectIsLeverageSliderEnabled,
} from "context/SyntheticsStateContext/selectors/settingsSelectors";
import {
  selectSetShouldFallbackToInternalSwap,
  selectSetShouldForceExternalSwap,
  selectTradeboxAllowedSlippage,
  selectTradeboxCollateralToken,
  selectTradeboxDecreasePositionAmounts,
  selectTradeboxExecutionFee,
  selectTradeboxFees,
  selectTradeboxFromToken,
  selectTradeboxIncreasePositionAmounts,
  selectTradeboxExpressFeeTokenAddress,
  selectTradeboxIsFromTokenGmxAccount,
  selectTradeboxSetExpressFeeUsdByToken,
  selectTradeboxIsWrapOrUnwrap,
  selectTradeboxMarketInfo,
  selectTradeboxPayTokenAllowance,
  selectTradeboxSelectedPosition,
  selectTradeboxState,
  selectTradeboxSwapAmounts,
  selectTradeboxToTokenAddress,
  selectTradeboxTradeFlags,
  selectTradeboxTradeMode,
  selectTradeboxTriggerPrice,
  selectTradeboxTwapDuration,
  selectTradeboxTwapNumberOfParts,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxIsUsdgConvertFirst } from "context/SyntheticsStateContext/selectors/tradeboxSelectors/tradeboxUsdgConversionSelectors";
import {
  selectTradeboxIsGmsol,
  selectTradeboxPrimaryOrder,
} from "context/SyntheticsStateContext/selectors/transactionsSelectors/tradeBoxOrdersSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useTokenPermitsContext } from "context/TokenPermitsContext/TokenPermitsContextProvider";
import { useUserReferralCode } from "domain/referrals";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { getIsFeeInPayToken } from "domain/synthetics/express/gasPaymentTokenFallback";
import { useExpressOrdersParams } from "domain/synthetics/express/useRelayerFeeHandler";
import {
  getExpressParamsForSubmit,
  getIsWalletClassicFallback,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { getJitGlvShiftParams } from "domain/synthetics/jit/utils";
import { getAvailableUsdLiquidityForPosition } from "domain/synthetics/markets/utils";
import { OrderType } from "domain/synthetics/orders";
import { createWrapOrUnwrapTxn } from "domain/synthetics/orders/createWrapOrUnwrapTxn";
import { useWrapOrUnwrapExecutionFee } from "domain/synthetics/orders/estimateWrapOrUnwrapExecutionFee";
import type { OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { formatLeverage } from "domain/synthetics/positions/utils";
import { TradeMode } from "domain/synthetics/trade";
import { useChainId } from "lib/chains";
import { helperToast } from "lib/helperToast";
import {
  initDecreaseOrderMetricData,
  initIncreaseOrderMetricData,
  initSwapMetricData,
  sendOrderSubmittedMetric,
  sendTxnValidationErrorMetric,
} from "lib/metrics/utils";
import { getByKey } from "lib/objects";
import type { WalletCallsBatch } from "lib/transactions/sendWalletCalls";
import { getTradeInteractionKey, sendUserAnalyticsOrderConfirmClickEvent, userAnalytics } from "lib/userAnalytics";
import { getIsConfirmedOutOfGasPaymentTokenBalance } from "sdk/utils/express";
import { BatchOrderTxnParams, getBatchIsNativePayment, getBatchTotalExecutionFee } from "sdk/utils/orderTransactions";

import { useUsdgConversionSession } from "./usdgConversionSession";
import { useTradeboxOrderBatch } from "./useTradeboxOrderBatch";
import type { TradeboxSidecars } from "./useTradeboxSidecars";

const EMPTY_BATCH_ORDER_TXN_PARAMS: BatchOrderTxnParams = {
  createOrderParams: [],
  updateOrderParams: [],
  cancelOrderParams: [],
};

interface TradeboxTransactionsProps {
  sender: Pick<OrderTxnSender, "getIsOrderBatchSendable" | "sendOrderTxn" | "makeOrderTxnCallback">;
  sidecars: TradeboxSidecars;
  isCurrentTarget: () => boolean;
  setPendingTxns: (txns: any) => void;
  canSwitchGasPaymentToken: boolean;
}

export function useTradeboxTransactions({
  sender,
  sidecars,
  isCurrentTarget,
  setPendingTxns,
  canSwitchGasPaymentToken,
}: TradeboxTransactionsProps) {
  const { chainId, srcChainId, networkId } = useChainId();
  const { networkFeeEstimate, express } = getNetworkFeatures(networkId);
  const account = useSelector(selectAccount);
  const signer = useSelector(selectSigner);
  const tokensData = useTokensData();
  const { shouldDisableValidationForTesting } = useSettings();

  const { submitTradeboxTransaction, maxPayTokenAddress } = useSelector(selectTradeboxState);
  const { classicTokenPermits } = useTokenPermitsContext();

  const isFirstOrder = useSelector(selectIsFirstOrder);
  const blockTimestampData = useSelector(selectBlockTimestampData);
  const isLeverageSliderEnabled = useSelector(selectIsLeverageSliderEnabled);
  const increaseAmounts = useSelector(selectTradeboxIncreasePositionAmounts);
  const isUsdgConvertFirst = useSelector(selectTradeboxIsUsdgConvertFirst);
  const swapAmounts = useSelector(selectTradeboxSwapAmounts);
  const decreaseAmounts = useSelector(selectTradeboxDecreasePositionAmounts);
  const fromToken = useSelector(selectTradeboxFromToken);
  const isFromTokenGmxAccount = useSelector(selectTradeboxIsFromTokenGmxAccount);
  const isExpressAvailable = useSelector(selectIsExpressTransactionAvailable);
  const settlementChainGasPaymentToken = useSelector(selectSettlementChainGasPaymentToken);
  const toTokenAddress = useSelector(selectTradeboxToTokenAddress);
  const marketInfo = useSelector(selectTradeboxMarketInfo);
  const collateralToken = useSelector(selectTradeboxCollateralToken);
  const tradeFlags = useSelector(selectTradeboxTradeFlags);
  const tradeMode = useSelector(selectTradeboxTradeMode);
  const { isLong, isSwap, isIncrease } = tradeFlags;
  const allowedSlippage = useSelector(selectTradeboxAllowedSlippage);
  const fees = useSelector(selectTradeboxFees);
  const chartHeaderInfo = useSelector(selectChartHeaderInfo);
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const jitLiquidityMap = useSelector(selectJitLiquidityMap);
  const executionFeeBufferBps = useSelector(selectExecutionFeeBufferBps);
  const duration = useSelector(selectTradeboxTwapDuration);
  const numberOfParts = useSelector(selectTradeboxTwapNumberOfParts);
  const isWrapOrUnwrap = useSelector(selectTradeboxIsWrapOrUnwrap);
  const isGmsol = useSelector(selectTradeboxIsGmsol);

  const setShouldFallbackToInternalSwap = useSelector(selectSetShouldFallbackToInternalSwap);
  const setShouldForceExternalSwap = useSelector(selectSetShouldForceExternalSwap);

  const selectedPosition = useSelector(selectTradeboxSelectedPosition);
  const executionFee = useSelector(selectTradeboxExecutionFee);
  const triggerPrice = useSelector(selectTradeboxTriggerPrice);
  const { referralCodeForTxn } = useUserReferralCode(chainId, networkFeeEstimate ? account : undefined);
  const hasReferralCode = networkFeeEstimate && Boolean(referralCodeForTxn);

  const toToken = getByKey(tokensData, toTokenAddress);

  const initialCollateralAllowance = useSelector(selectTradeboxPayTokenAllowance);
  const orderBatch = useTradeboxOrderBatch(sidecars);
  const primaryOrder = useSelector(selectTradeboxPrimaryOrder);

  const slippageInputId = useId();

  // EVM quotes the empty form too; a market without EVM encoding must never get that quote.
  const batchParams =
    networkFeeEstimate && marketInfo?.tradeMath !== "gmsol"
      ? orderBatch?.evmTxnParams ?? EMPTY_BATCH_ORDER_TXN_PARAMS
      : undefined;
  const isExternalSwapExpressRequired =
    isExpressAvailable &&
    Boolean(batchParams?.createOrderParams.some((entry) => entry.params?.externalSwapQuote)) &&
    batchParams !== undefined &&
    !getBatchIsNativePayment(batchParams);

  const { data: wrapOrUnwrapExecutionFee } = useWrapOrUnwrapExecutionFee();

  const totalExecutionFee = useMemo(() => {
    if (!batchParams) return undefined;
    if (isWrapOrUnwrap) {
      return wrapOrUnwrapExecutionFee;
    }
    return tokensData
      ? getBatchTotalExecutionFee({ batchParams, chainId, tokensData, allowEmptyBatch: true })
      : undefined;
  }, [batchParams, chainId, isWrapOrUnwrap, tokensData, wrapOrUnwrapExecutionFee]);

  const expressFeeTokenAddress = useSelector(selectTradeboxExpressFeeTokenAddress);
  const setExpressFeeUsdByToken = useSelector(selectTradeboxSetExpressFeeUsdByToken);
  const payTokenAddress = isSwap || isIncrease ? fromToken?.address : undefined;
  const payTokenFeeToken = useMemo(
    () => ({ address: expressFeeTokenAddress, payTokenAddress, setFeeUsdByToken: setExpressFeeUsdByToken }),
    [expressFeeTokenAddress, payTokenAddress, setExpressFeeUsdByToken]
  );

  const { orderAutoSubmitArm, lastConversion, owner } = useUsdgConversionSession();
  const convertedMaxPayTokenAddress =
    owner?.account === account &&
    owner?.chainId === chainId &&
    lastConversion?.marketAddress === marketInfo?.marketTokenAddress &&
    fromToken?.address === collateralToken?.address
      ? orderAutoSubmitArm?.confirmedOrder.maxPayTokenAddress
      : undefined;
  const quote = useExpressOrdersParams({
    // a wrap or unwrap is not an order: its batch is empty, so an Express fee would be quoted for a Classic transaction
    orderParams: express && !isWrapOrUnwrap ? batchParams : undefined,
    label: "TradeBox",
    maxPayTokenAddress: maxPayTokenAddress ?? convertedMaxPayTokenAddress,
    isGmxAccount: isFromTokenGmxAccount,
    canSwitchGasPaymentToken,
    gasPaymentTokenFallback: "skipApproval",
    payTokenFeeToken,
    isGasPaymentTokenSpentFirst: isUsdgConvertFirst,
    classicTokenPermits,
  });
  const expressParams = express ? quote.expressParams : undefined;
  const fastExpressParams = express ? quote.fastExpressParams : undefined;
  const asyncExpressParams = express ? quote.asyncExpressParams : undefined;
  const expressParamsPromise = express ? quote.expressParamsPromise : undefined;

  const initOrderMetricData = useCallback(() => {
    const primaryPayloads = primaryOrder?.evmPayloads;
    const primaryOrderType = primaryPayloads?.[0]?.orderPayload.orderType ?? primaryOrder?.params.orderType;
    const orderPayloads = primaryPayloads?.map((params) => params.orderPayload);

    if (isSwap) {
      return initSwapMetricData({
        fromToken,
        toToken,
        hasReferralCode,
        swapAmounts,
        isExpress: Boolean(expressParams),
        executionFee,
        allowedSlippage,
        executionFeeBufferBps,
        orderType: primaryOrderType,
        subaccount: expressParams?.subaccount,
        isFirstOrder,
        initialCollateralAllowance,
        isTwap: tradeMode === TradeMode.Twap,
        duration,
        partsCount: numberOfParts,
        tradeMode,
        expressParams,
        asyncExpressParams,
        fastExpressParams,
        chainId: srcChainId ?? networkId,
        isCollateralFromMultichain: isFromTokenGmxAccount,
        orderPayloads,
      });
    }

    if (isIncrease) {
      const sidecarCreates = orderBatch?.createOrderParams.slice(primaryPayloads?.length ?? 1);
      return initIncreaseOrderMetricData({
        fromToken,
        increaseAmounts,
        orderPayloads,
        hasExistingPosition: Boolean(selectedPosition),
        leverage: formatLeverage(increaseAmounts?.estimatedLeverage) ?? "",
        executionFee,
        executionFeeBufferBps,
        orderType: primaryOrderType ?? OrderType.MarketIncrease,
        hasReferralCode,
        subaccount: expressParams?.subaccount,
        triggerPrice,
        allowedSlippage,
        marketInfo,
        isLong,
        isFirstOrder,
        isExpress: Boolean(expressParams),
        isTwap: tradeMode === TradeMode.Twap,
        isLeverageEnabled: isLeverageSliderEnabled,
        initialCollateralAllowance,
        isTPSLCreated: Boolean(sidecarCreates?.length),
        slCount: sidecarCreates?.filter((entry) => entry.orderType === OrderType.StopLossDecrease).length,
        tpCount: sidecarCreates?.filter((entry) => entry.orderType === OrderType.LimitDecrease).length,
        priceImpactDeltaUsd: increaseAmounts?.positionPriceImpactDeltaUsd,
        priceImpactPercentage: fees?.increasePositionPriceImpact?.precisePercentage,
        netRate1h: isLong ? chartHeaderInfo?.fundingRateLong : chartHeaderInfo?.fundingRateShort,
        interactionId: marketInfo?.name
          ? userAnalytics.getInteractionId(getTradeInteractionKey(marketInfo.name))
          : undefined,
        duration,
        partsCount: numberOfParts,
        tradeMode: tradeMode,
        expressParams,
        asyncExpressParams,
        fastExpressParams,
        chainId: srcChainId ?? networkId,
        isCollateralFromMultichain: isFromTokenGmxAccount,
      });
    }

    return initDecreaseOrderMetricData({
      collateralToken,
      decreaseAmounts,
      hasExistingPosition: Boolean(selectedPosition),
      executionFee,
      executionFeeBufferBps,
      orderType: primaryOrderType,
      hasReferralCode,
      subaccount: expressParams?.subaccount,
      triggerPrice,
      marketInfo,
      allowedSlippage,
      isLong,
      place: "tradeBox",
      isExpress: Boolean(expressParams),
      isTwap: tradeMode === TradeMode.Twap,
      interactionId: marketInfo?.name ? userAnalytics.getInteractionId(getTradeInteractionKey(marketInfo.name)) : "",
      priceImpactDeltaUsd: decreaseAmounts?.totalPendingImpactDeltaUsd,
      priceImpactPercentage: fees?.decreasePositionPriceImpact?.precisePercentage,
      netRate1h: isLong ? chartHeaderInfo?.fundingRateLong : chartHeaderInfo?.fundingRateShort,
      tradeMode,
      duration,
      partsCount: numberOfParts,
      expressParams,
      asyncExpressParams,
      fastExpressParams,
      chainId: srcChainId ?? networkId,
      isCollateralFromMultichain: isFromTokenGmxAccount,
      orderPayloads,
    });
  }, [
    allowedSlippage,
    asyncExpressParams,
    networkId,
    chartHeaderInfo?.fundingRateLong,
    chartHeaderInfo?.fundingRateShort,
    collateralToken,
    decreaseAmounts,
    duration,
    executionFee,
    executionFeeBufferBps,
    expressParams,
    fastExpressParams,
    fees?.decreasePositionPriceImpact?.precisePercentage,
    fees?.increasePositionPriceImpact?.precisePercentage,
    fromToken,
    increaseAmounts,
    initialCollateralAllowance,
    isFirstOrder,
    isFromTokenGmxAccount,
    isIncrease,
    isLeverageSliderEnabled,
    isLong,
    isSwap,
    marketInfo,
    numberOfParts,
    primaryOrder,
    hasReferralCode,
    selectedPosition,
    orderBatch,
    srcChainId,
    swapAmounts,
    toToken,
    tradeMode,
    triggerPrice,
  ]);

  const onSubmitOrder = useCallback(
    async (fulfilledExpressParams: ExpressTxnParams | undefined, walletCallsBatch?: WalletCallsBatch) => {
      const metricData = initOrderMetricData();

      sendOrderSubmittedMetric(metricData.metricId);

      const actionName = isSwap ? "Swap" : isIncrease ? "Open Position" : "Close Position";
      const collateralSymbol = isSwap ? fromToken?.symbol : collateralToken?.symbol;

      if (!orderBatch || !sender.getIsOrderBatchSendable(orderBatch) || !tokensData || !account || !marketsInfoData) {
        helperToast.error(t`Order submission failed`, {
          tradingErrorInfo: { actionName, collateral: collateralSymbol, requestId: metricData.requestId },
        });
        sendTxnValidationErrorMetric(metricData.metricId);
        return Promise.reject();
      }

      if (
        orderBatch.evmTxnParams &&
        reportMultichainExpressSubmitError({
          isGmxAccount: isFromTokenGmxAccount,
          expressParams: fulfilledExpressParams,
          tokensData,
          actionName,
          collateral: collateralSymbol,
          requestId: metricData.requestId,
          metricId: metricData.metricId,
        })
      ) {
        return Promise.reject();
      }

      const expressForSubmit = getExpressParamsForSubmit(fulfilledExpressParams);
      const canFallBackToClassic =
        !getIsFeeInPayToken({
          expressParams: fulfilledExpressParams,
          gasPaymentTokenAddress: settlementChainGasPaymentToken?.address,
          payTokenAddress: isSwap || isIncrease ? fromToken?.address : undefined,
          isGmxAccount: isFromTokenGmxAccount,
        }) &&
        (!isExternalSwapExpressRequired ||
          (fulfilledExpressParams?.isGmxAccount === false &&
            fulfilledExpressParams.gasPaymentParams.gasPaymentTokenAddress ===
              expressParams?.gasPaymentParams.gasPaymentTokenAddress &&
            getIsConfirmedOutOfGasPaymentTokenBalance(fulfilledExpressParams.gasPaymentValidations) &&
            getIsWalletClassicFallback({ expressParams, tokensData })));

      if (isExternalSwapExpressRequired && !expressForSubmit && !canFallBackToClassic) {
        helperToast.error(t`Network fee unavailable`);
        sendTxnValidationErrorMetric(metricData.metricId);
        return Promise.reject();
      }

      sendUserAnalyticsOrderConfirmClickEvent(srcChainId ?? networkId, metricData.metricId);

      return sender.sendOrderTxn({
        orderBatch,
        isGmxAccount: isFromTokenGmxAccount,
        expressParams: orderBatch.evmTxnParams ? expressForSubmit : undefined,
        tokenPermits: orderBatch.evmTxnParams ? classicTokenPermits : undefined,
        walletCallsBatch,
        batchFlow: orderBatch.evmTxnParams && (isSwap || isIncrease) ? "trade" : undefined,
        simulationParams:
          !orderBatch.evmTxnParams || shouldDisableValidationForTesting
            ? undefined
            : {
                tokensData,
                blockTimestampData,
                jitShiftParamsList: marketInfo
                  ? getJitGlvShiftParams(jitLiquidityMap, marketInfo.marketTokenAddress, isLong)
                  : undefined,
                // Excludes JIT — determines whether JIT simulation is needed
                nativeReserveLiquidity: marketInfo
                  ? getAvailableUsdLiquidityForPosition(marketInfo, isLong)
                  : undefined,
              },
        callback: sender.makeOrderTxnCallback({
          metricId: metricData.metricId,
          requestId: metricData.requestId,
          slippageInputId,
          additionalErrorContent: undefined,
          actionName,
          collateralSymbol,
          canFallBackToClassic,
          onInternalSwapFallback: () => {
            if (!isCurrentTarget()) return;
            setShouldFallbackToInternalSwap(true);
            setShouldForceExternalSwap(false);
          },
          onExternalSwapFallback: () => {
            if (!isCurrentTarget()) return;
            setShouldForceExternalSwap(true);
            setShouldFallbackToInternalSwap(false);
          },
        }),
      });
    },
    [
      account,
      orderBatch,
      blockTimestampData,
      networkId,
      srcChainId,
      classicTokenPermits,
      collateralToken?.symbol,
      expressParams,
      fromToken?.address,
      fromToken?.symbol,
      initOrderMetricData,
      isCurrentTarget,
      isFromTokenGmxAccount,
      isExternalSwapExpressRequired,
      isIncrease,
      isLong,
      isSwap,
      jitLiquidityMap,
      sender,
      marketInfo,
      marketsInfoData,
      setShouldFallbackToInternalSwap,
      setShouldForceExternalSwap,
      settlementChainGasPaymentToken?.address,
      shouldDisableValidationForTesting,
      slippageInputId,
      tokensData,
    ]
  );

  const onSubmitTrade = useCallback(
    (walletCallsBatch?: WalletCallsBatch) => {
      // A Solana wrap or unwrap is a wallet-only transaction the gmsol sender builds from the order batch.
      if (isWrapOrUnwrap && !isGmsol) {
        return submitTradeboxTransaction({
          kind: "wrap",
          send: () => {
            if (!account || !swapAmounts || !fromToken || !signer) return Promise.reject();
            return createWrapOrUnwrapTxn(chainId, signer, {
              amount: swapAmounts.amountIn,
              isWrap: Boolean(fromToken.isNative),
              setPendingTxns,
            });
          },
        });
      }

      return submitTradeboxTransaction({
        kind: "order",
        orderBatch,
        estimate: expressParamsPromise,
        isOneClick: Boolean(expressParams?.subaccount),
        send: (estimate) => onSubmitOrder(estimate, walletCallsBatch),
      });
    },
    [
      account,
      chainId,
      expressParams?.subaccount,
      expressParamsPromise,
      fromToken,
      isGmsol,
      isWrapOrUnwrap,
      onSubmitOrder,
      orderBatch,
      setPendingTxns,
      signer,
      submitTradeboxTransaction,
      swapAmounts,
    ]
  );

  return {
    onSubmitTrade,
    orderBatch,
    slippageInputId,
    expressParams,
    batchParams,
    isExpressLoading: express && quote.isLoading,
    isExternalSwapExpressRequired,
    isMultichainSubmitDisabled: express && quote.isMultichainSubmitDisabled,
    totalExecutionFee,
    gasPaymentToken: express ? quote.gasPaymentToken : undefined,
  };
}
