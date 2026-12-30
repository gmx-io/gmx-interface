import { t } from "@lingui/macro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";

import { getPaxosTransitConfig } from "config/paxosTransit";
import {
  selectPoolsDetailsFirstTokenAmount,
  selectPoolsDetailsFlags,
  selectPoolsDetailsFocusedInput,
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsIsTransitRoute,
  selectPoolsDetailsIsWithdrawalSwapEnabled,
  selectPoolsDetailsLongTokenAddress,
  selectPoolsDetailsOperation,
  selectPoolsDetailsConversionRoutePreference,
  selectPoolsDetailsSetFirstTokenAddress,
  selectPoolsDetailsSetIsFirstTokenPinned,
  selectPoolsDetailsSetFirstTokenInputValue,
  selectPoolsDetailsSetFocusedInput,
  selectPoolsDetailsSetIsTransitRoute,
  selectPoolsDetailsSetMarketOrGlvTokenInputValue,
  selectPoolsDetailsSetOperation,
  selectPoolsDetailsSetConversionRoutePreference,
  selectPoolsDetailsSetTransitAmountOut,
  selectPoolsDetailsSetTransitFeeAmount,
  selectPoolsDetailsShortTokenAddress,
} from "context/PoolsDetailsContext/selectors";
import {
  selectPoolsDetailsAvailableCollateralSwapToken,
  selectPoolsDetailsCollateralSwapTokens,
  selectPoolsDetailsIsDirectDepositBlocked,
} from "context/PoolsDetailsContext/selectors/poolsDetailsDerivedSelectors";
import {
  selectDepositWithdrawalAmounts,
  selectPoolsDetailsCollateralSwapTotalFeesDeltaUsd,
  selectPoolsDetailsTypedReceiveRouteAmount,
} from "context/PoolsDetailsContext/selectors/selectDepositWithdrawalAmounts";
import { useSyntheticsEvents } from "context/SyntheticsEvents";
import { selectChainId, selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { Operation } from "domain/synthetics/markets/types";
import { getReceivedTokenAmount } from "domain/synthetics/paxosTransit/getReceivedTokenAmount";
import {
  TransitApprovalClaimedError,
  TransitApprovalPendingError,
  TransitConversionPendingError,
} from "domain/synthetics/paxosTransit/submitTransitOrder";
import { getIsTransitOrderFinal } from "domain/synthetics/paxosTransit/transitOrders";
import {
  getTransitRouteProgressForMarket,
  type TransitRouteDirection,
} from "domain/synthetics/paxosTransit/transitRouteProgress";
import { usePaxosTransit } from "domain/synthetics/paxosTransit/usePaxosTransit";
import { useTransitApprovalProposal } from "domain/synthetics/paxosTransit/useTransitApprovalProposal";
import { getIsTooManyOpenQuotesError, getIsZeroFeeRejection } from "domain/synthetics/paxosTransit/utils";
import type { TokenData } from "domain/synthetics/tokens";
import type { ERC20Address } from "domain/tokens";
import { helperToast } from "lib/helperToast";
import { formatAmountFree } from "lib/numbers";
import { getByKey } from "lib/objects";
import { AccountType, useAccountType } from "lib/wallets/useAccountType";
import useWallet from "lib/wallets/useWallet";
import { getToken } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import type { TransitOrder, TransitPrice } from "sdk/utils/paxos/types";

import type { ConversionRoute } from "./types";
import type { SubmitButtonState } from "./useGmSwapSubmitState";

export type PaxosTransitState = ReturnType<typeof usePaxosTransitState>;

const CONVERSION_ROUTE_SWITCHED_TOAST_ID = "conversion-route-switched";

export function usePaxosTransitState({
  isWhitelistIgnored,
  thresholdUsdOverride,
  isMocked,
  shouldDisableValidation,
}: {
  isWhitelistIgnored: boolean;
  thresholdUsdOverride: bigint | undefined;
  isMocked: boolean;
  shouldDisableValidation: boolean;
}) {
  const chainId = useSelector(selectChainId);
  const { isDeposit, isWithdrawal } = useSelector(selectPoolsDetailsFlags);
  const longTokenAddress = useSelector(selectPoolsDetailsLongTokenAddress);
  const shortTokenAddress = useSelector(selectPoolsDetailsShortTokenAddress);
  const firstTokenAmount = useSelector(selectPoolsDetailsFirstTokenAmount);
  const amounts = useSelector(selectDepositWithdrawalAmounts);
  const setFirstTokenAddress = useSelector(selectPoolsDetailsSetFirstTokenAddress);
  const setIsFirstTokenPinned = useSelector(selectPoolsDetailsSetIsFirstTokenPinned);
  const setFirstTokenInputValue = useSelector(selectPoolsDetailsSetFirstTokenInputValue);
  const setMarketOrGlvTokenInputValue = useSelector(selectPoolsDetailsSetMarketOrGlvTokenInputValue);
  const setFocusedInput = useSelector(selectPoolsDetailsSetFocusedInput);
  const setIsTransitRoute = useSelector(selectPoolsDetailsSetIsTransitRoute);
  const setTransitAmountOut = useSelector(selectPoolsDetailsSetTransitAmountOut);
  const setTransitFeeAmount = useSelector(selectPoolsDetailsSetTransitFeeAmount);
  const isReceiveTyped = useSelector(selectPoolsDetailsFocusedInput) !== "market";
  const isQuotedByTransit = useSelector(selectPoolsDetailsIsTransitRoute);
  const isWithdrawalSwapEnabled = useSelector(selectPoolsDetailsIsWithdrawalSwapEnabled);
  const usdcToken = useSelector(selectPoolsDetailsAvailableCollateralSwapToken);
  const collateralSwapTokens = useSelector(selectPoolsDetailsCollateralSwapTokens);
  const isDirectDepositBlocked = useSelector(selectPoolsDetailsIsDirectDepositBlocked);
  const glvOrMarketAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const currentOperation = useSelector(selectPoolsDetailsOperation);
  const setOperation = useSelector(selectPoolsDetailsSetOperation);
  const tokensData = useSelector(selectTokensData);
  const collateralSwapTotalFeesDeltaUsd = useSelector(selectPoolsDetailsCollateralSwapTotalFeesDeltaUsd);
  const typedReceiveRouteAmount = useSelector(selectPoolsDetailsTypedReceiveRouteAmount);
  const conversionRoutePreference = useSelector(selectPoolsDetailsConversionRoutePreference);
  const setConversionRoutePreference = useSelector(selectPoolsDetailsSetConversionRoutePreference);
  const { account } = useWallet();
  const { accountType } = useAccountType();
  const {
    withdrawalStatuses,
    transitRouteProgress,
    paxosTransitOrder,
    isPaxosTransitOrderStatusUnknown,
    isPaxosTransitOrderLookupExpired,
    startTransitRouteProgress,
    attachTransitRouteConversion,
    setTransitRouteContinueRequested,
  } = useSyntheticsEvents();

  const [transitFillCount, setTransitFillCount] = useState(0);
  const convertedOrderIdRef = useRef<string | undefined>(undefined);

  const paxosTransitConfig = getPaxosTransitConfig(chainId);
  const usdgToken = getByKey(tokensData, paxosTransitConfig?.usdgAddress);
  const isUsdcConversionOffered = usdcToken !== undefined;
  const isConversionNeeded = collateralSwapTokens !== undefined && !isDirectDepositBlocked;
  const [tokenIn, tokenOut] = isDeposit ? [usdcToken, usdgToken] : [usdgToken, usdcToken];

  const direction: TransitRouteDirection = isDeposit ? "usdcToUsdg" : "usdgToUsdc";
  const transitRouteProgressForMarket = getTransitRouteProgressForMarket(transitRouteProgress, {
    account,
    glvOrMarketAddress,
  });
  const transitRouteProgressForDirection =
    transitRouteProgressForMarket?.direction === direction ? transitRouteProgressForMarket : undefined;
  const conversionOrder = transitRouteProgressForDirection?.conversion ? paxosTransitOrder : undefined;
  const isConversionFinal = getIsTransitOrderFinal(conversionOrder);
  const isConverting =
    transitRouteProgressForDirection?.conversion !== undefined &&
    !isConversionFinal &&
    !isPaxosTransitOrderLookupExpired;
  const isDepositSent = transitRouteProgressForDirection?.depositTxnHash !== undefined;

  let withdrawalUsdgAmount = 0n;

  if (typedReceiveRouteAmount !== undefined && !isQuotedByTransit) {
    withdrawalUsdgAmount = typedReceiveRouteAmount;
  } else if (isWithdrawal && amounts) {
    withdrawalUsdgAmount = amounts.longTokenAmount + amounts.shortTokenAmount;
  }

  const transitRouteProgressForWithdrawal =
    isWithdrawal && !isConversionFinal ? transitRouteProgressForDirection : undefined;
  const withdrawalTxnHash = transitRouteProgressForWithdrawal?.withdrawalTxnHash;
  const withdrawalExecutedTxnHash = transitRouteProgressForWithdrawal?.withdrawalExecutedTxnHash;
  const withdrawalStatus =
    withdrawalTxnHash === undefined
      ? undefined
      : Object.values(withdrawalStatuses).find((status) => status.createdTxnHash === withdrawalTxnHash);

  const { data: receivedUsdg } = useSWR(
    withdrawalExecutedTxnHash && account && paxosTransitConfig
      ? ["paxosTransitReceivedUsdg", chainId, withdrawalExecutedTxnHash, account]
      : null,
    () =>
      getReceivedTokenAmount({
        chainId,
        txnHash: withdrawalExecutedTxnHash!,
        tokenAddress: paxosTransitConfig!.usdgAddress,
        account: account!,
      }),
    { refreshInterval: 0, revalidateOnFocus: false, revalidateOnReconnect: false, revalidateIfStale: false }
  );
  const isWithdrawalSettled = receivedUsdg !== undefined && receivedUsdg > 0n;
  const isNoUsdgReceived = receivedUsdg === 0n || withdrawalStatus?.cancelledTxnHash !== undefined;
  const withdrawalStatusWithUsdg = isNoUsdgReceived ? undefined : withdrawalStatus;
  const isWithdrawalSent = withdrawalTxnHash !== undefined && !isNoUsdgReceived;
  const withdrawalEstimatedUsdgAmount = isWithdrawalSent
    ? transitRouteProgressForWithdrawal?.withdrawalEstimatedUsdgAmount
    : undefined;

  let amountIn = 0n;

  if (receivedUsdg !== undefined && isWithdrawalSettled) {
    amountIn = receivedUsdg;
  } else if (withdrawalStatusWithUsdg?.data) {
    amountIn = withdrawalStatusWithUsdg.data.minLongTokenAmount + withdrawalStatusWithUsdg.data.minShortTokenAmount;
  } else if (withdrawalEstimatedUsdgAmount !== undefined) {
    amountIn = withdrawalEstimatedUsdgAmount;
  } else if (isConversionNeeded) {
    amountIn = isDeposit ? firstTokenAmount : withdrawalUsdgAmount;
  }

  const onPendingOrderFound = useCallback(
    (order: TransitOrder) => {
      const trackedConversion =
        transitRouteProgress?.account === account && transitRouteProgress?.chainId === chainId
          ? transitRouteProgress.conversion
          : undefined;

      if (!glvOrMarketAddress || !account || (trackedConversion && trackedConversion.orderId === undefined)) return;

      if (trackedConversion?.orderId === order.id) return;

      startTransitRouteProgress({
        chainId,
        account,
        direction,
        glvOrMarketAddress,
        withdrawalTxnHash: undefined,
        conversion: { orderId: order.id, txnHash: undefined, offerAmount: order.offerAmount, isMocked },
      });
    },
    [account, chainId, direction, glvOrMarketAddress, isMocked, transitRouteProgress, startTransitRouteProgress]
  );

  const routeAmount = isWithdrawalSent ? undefined : typedReceiveRouteAmount;
  // On the Paxos route a typed Receive amount fixes the USDG to convert, so it doesn't move with the prices
  const isAmountFixedByReceive =
    isWithdrawal && !isWithdrawalSent && isReceiveTyped && (isQuotedByTransit || routeAmount !== undefined);

  const transit = usePaxosTransit({
    chainId,
    tokenIn,
    tokenOut,
    amount: amountIn,
    routeAmount,
    collateralSwapTotalFeesDeltaUsd,
    isTransitRequired: isWithdrawalSettled,
    isAmountEstimated:
      isWithdrawal && !isWithdrawalSettled && !withdrawalStatusWithUsdg?.data && !isAmountFixedByReceive,
    isWhitelistIgnored,
    thresholdUsdOverride,
    isMocked,
    enabled: isUsdcConversionOffered && !isDirectDepositBlocked,
    onPendingOrderFound,
  });

  const {
    step,
    price,
    quotedAmount,
    priceError,
    isRouteQuoted,
    isRoutePriceLoading,
    isBelowMinOrderSize,
    minOrderSize,
    shouldUseTransit,
    isWhitelisted,
    feeTier,
    isPriceNeeded,
    isFeeTierLoaded,
    feeTierError,
    submitTransit,
    amountOut,
    thresholdUsd,
    isZeroFeePaused,
    isZeroFeeCapacityShort,
    zeroFeeCapacity,
    zeroFeeExpectedReopenAt,
    transitFeesUsd,
  } = transit;

  const isTransitAvailable = !feeTierError;
  const isFeeTierLoading = account !== undefined && !isFeeTierLoaded;
  const quotedFeeAmount = price && quotedAmount !== undefined ? quotedAmount - price.amountOut : undefined;
  // While a new amount is quoted, the previous quote stays, and its fee can be larger than the new amount
  const isTypedReceiveQuoted =
    isReceiveTyped &&
    quotedAmount !== undefined &&
    quotedFeeAmount !== undefined &&
    bigMath.abs(quotedAmount - firstTokenAmount) <= 2n * bigMath.abs(quotedFeeAmount);
  const isQuoteOutdated = isAmountFixedByReceive && !isTypedReceiveQuoted;
  const isPriceLoading = isPriceNeeded && (!price || isQuoteOutdated) && !priceError;
  const isTransitLoading = isTransitAvailable && (isFeeTierLoading || isPriceLoading);
  const isRouteLoading = isTransitAvailable && (isFeeTierLoading || isRoutePriceLoading);

  const isTransitInProgress = step !== "idle" || isConverting || isWithdrawalSent;
  const hasAmountIn = amountIn > 0n;
  const canPoolFill = collateralSwapTotalFeesDeltaUsd !== undefined;
  const isRouteSelectable = isWhitelisted && !isTransitInProgress && hasAmountIn && isRouteQuoted && canPoolFill;

  const isTransitAutoRoute = shouldUseTransit || isRouteLoading || !canPoolFill;
  const autoRoute: ConversionRoute = isTransitAvailable && isTransitAutoRoute ? "transit" : "pool";
  const isPreferenceApplied = isRouteSelectable && conversionRoutePreference !== "auto";
  const conversionRoute = isPreferenceApplied ? conversionRoutePreference : autoRoute;

  const isTransitRouteChosen = isConversionNeeded && hasAmountIn && conversionRoute === "transit";
  const isTransitRoute = isTransitInProgress || isTransitRouteChosen;

  const shouldShowRouteSelector = isConversionNeeded && isFeeTierLoaded;
  const isZeroFee = feeTier === "zeroFee";

  const transitAmountOut = isTransitRoute ? amountOut : undefined;
  const transitFeeAmount = isTransitRoute && isTypedReceiveQuoted ? quotedFeeAmount : undefined;

  const { isApprovalProposalPending, onProposeNewApproval } = useTransitApprovalProposal({
    chainId,
    account,
    tokenAddress: tokenIn?.address,
    spender: paxosTransitConfig?.stationAddress,
    amount: amountIn,
    isEnabled: accountType === AccountType.SmartAccount && step === "idle" && isTransitRoute,
  });

  useEffect(
    function syncTransitRoute() {
      setIsTransitRoute(isTransitRoute);
      setTransitAmountOut(transitAmountOut);
      setTransitFeeAmount(transitFeeAmount);
    },
    [isTransitRoute, setIsTransitRoute, setTransitAmountOut, setTransitFeeAmount, transitAmountOut, transitFeeAmount]
  );

  useEffect(
    function switchUnavailableTransitRouteToAuto() {
      if (conversionRoute !== "transit" || isTransitAvailable) return;

      setConversionRoutePreference("auto");
      helperToast.info(t`Direct with Paxos is unavailable. Conversion switched to Auto`, {
        toastId: CONVERSION_ROUTE_SWITCHED_TOAST_ID,
      });
    },
    [conversionRoute, isTransitAvailable, setConversionRoutePreference]
  );

  const onConvert = useCallback(() => {
    submitTransit()
      .then((conversion) => {
        if (!conversion || !glvOrMarketAddress || !account) return;

        if (
          transitRouteProgressForDirection?.withdrawalTxnHash &&
          transitRouteProgressForDirection.conversion === undefined
        ) {
          attachTransitRouteConversion(transitRouteProgressForDirection.id, conversion);
          return;
        }

        startTransitRouteProgress({
          chainId,
          account,
          direction,
          glvOrMarketAddress,
          withdrawalTxnHash: undefined,
          conversion,
        });
      })
      .catch((error: Error) => {
        if (error instanceof TransitApprovalClaimedError) return;

        if (error instanceof TransitConversionPendingError) {
          helperToast.error(t`A conversion is already waiting in your wallet. Try again after it executes.`);
          return;
        }

        if (getIsTooManyOpenQuotesError(error)) {
          helperToast.error(t`Too many pending Paxos quotes. Try again in a few minutes.`);
          return;
        }

        if (isZeroFee && getIsZeroFeeRejection(error)) {
          helperToast.error(t`Zero-fee conversion is no longer available. Review the conversion and confirm again.`);
          return;
        }

        helperToast.error(
          error instanceof TransitApprovalPendingError
            ? t`The approval has not executed yet. Convert again after it executes.`
            : t`Conversion failed: ${error.message}`
        );
      });
  }, [
    account,
    attachTransitRouteConversion,
    chainId,
    direction,
    glvOrMarketAddress,
    isZeroFee,
    startTransitRouteProgress,
    submitTransit,
    transitRouteProgressForDirection,
  ]);

  const fillUsdgPayInput = useCallback(
    (amountDue: bigint | undefined) => {
      if (!paxosTransitConfig) return;

      const usdg = getToken(chainId, paxosTransitConfig.usdgAddress);

      setFirstTokenAddress(paxosTransitConfig.usdgAddress as ERC20Address);
      setIsFirstTokenPinned(true);

      if (amountDue !== undefined) {
        setFirstTokenInputValue(formatAmountFree(amountDue, usdg.decimals));
      }

      setFocusedInput("first");
    },
    [chainId, paxosTransitConfig, setFirstTokenAddress, setFirstTokenInputValue, setFocusedInput, setIsFirstTokenPinned]
  );

  useEffect(
    function applyConvertedOrder() {
      if (
        conversionOrder?.status !== "PROCESSED" ||
        convertedOrderIdRef.current === conversionOrder.id ||
        isDepositSent ||
        !paxosTransitConfig
      ) {
        return;
      }

      convertedOrderIdRef.current = conversionOrder.id;

      if (isWithdrawal) {
        setMarketOrGlvTokenInputValue("");
        setFirstTokenInputValue("");
        return;
      }

      fillUsdgPayInput(conversionOrder.amountDue);
    },
    [
      conversionOrder,
      fillUsdgPayInput,
      isDepositSent,
      isWithdrawal,
      paxosTransitConfig,
      setFirstTokenInputValue,
      setMarketOrGlvTokenInputValue,
    ]
  );

  useEffect(
    function applyContinueRequest() {
      if (!transitRouteProgressForMarket?.isContinueRequested || !paxosTransitConfig) {
        return;
      }

      const operation =
        transitRouteProgressForMarket.direction === "usdcToUsdg" ? Operation.Deposit : Operation.Withdrawal;

      if (operation !== currentOperation) {
        setOperation(operation);
        return;
      }

      setTransitRouteContinueRequested(transitRouteProgressForMarket.id, false);
      setTransitFillCount((count) => count + 1);

      if (transitRouteProgressForMarket.direction === "usdgToUsdc") {
        setFirstTokenAddress(paxosTransitConfig.usdcAddress as ERC20Address);
        return;
      }

      const amountDue = conversionOrder?.status === "PROCESSED" ? conversionOrder.amountDue : undefined;

      fillUsdgPayInput(amountDue);
    },
    [
      conversionOrder,
      currentOperation,
      fillUsdgPayInput,
      paxosTransitConfig,
      setFirstTokenAddress,
      setOperation,
      setTransitRouteContinueRequested,
      transitRouteProgressForMarket,
    ]
  );

  const submitState = useMemo((): SubmitButtonState | undefined => {
    if (!account || !isTransitRoute) {
      return undefined;
    }

    const tokenInSymbol = tokenIn?.symbol;
    const tokenOutSymbol = tokenOut?.symbol;

    if (step === "approving") return { text: t`Approving ${tokenInSymbol}...`, disabled: true };
    if (step === "submitting") return { text: t`Sending conversion...`, disabled: true };

    if (isConverting) {
      if (isPaxosTransitOrderStatusUnknown) return { text: t`Conversion status unavailable`, disabled: true };
      if (!conversionOrder) return { text: t`Confirming conversion...`, disabled: true };
      return { text: t`Converting ${tokenInSymbol} to ${tokenOutSymbol}...`, disabled: true };
    }

    const conversionError = getTransitConversionError({
      isDeposit,
      tokenIn,
      amountIn,
      feeTierError,
      isBelowMinOrderSize,
      minOrderSize,
      price,
      priceError,
      isTransitLoading,
    });

    if (isWithdrawal && !isWithdrawalSent) {
      if (shouldDisableValidation) return undefined;
      if (conversionError) return { text: conversionError, disabled: true };
      if (isTransitLoading) return { text: t`Loading...`, disabled: true };
      return undefined;
    }

    if (isWithdrawal && !isWithdrawalSettled) {
      return { text: t`Waiting for ${tokenInSymbol}...`, disabled: true };
    }

    if (conversionError) {
      return { text: conversionError, disabled: !shouldDisableValidation, onSubmit: onConvert };
    }

    if (isTransitLoading) {
      return { text: t`Loading...`, disabled: true };
    }

    return { text: t`Convert ${tokenInSymbol} to ${tokenOutSymbol}`, onSubmit: onConvert };
  }, [
    account,
    amountIn,
    feeTierError,
    isDeposit,
    isWithdrawalSent,
    isWithdrawalSettled,
    isTransitLoading,
    isTransitRoute,
    isWithdrawal,
    onConvert,
    isConverting,
    isPaxosTransitOrderStatusUnknown,
    conversionOrder,
    isBelowMinOrderSize,
    minOrderSize,
    price,
    priceError,
    shouldDisableValidation,
    step,
    tokenIn,
    tokenOut,
  ]);

  const usdgStepAmount = isDeposit ? price?.amountOut : amountIn;
  // The estimate is in USDC, so it doesn't fit the Receive field while USDG is picked there
  const sentSellAmountOut =
    isWithdrawalSent && hasAmountIn && collateralSwapTokens !== undefined ? transitAmountOut : undefined;
  const hasUsdgCollateral =
    paxosTransitConfig !== undefined &&
    (longTokenAddress === paxosTransitConfig.usdgAddress || shortTokenAddress === paxosTransitConfig.usdgAddress);

  return {
    submitState,
    isWithdrawalSent,
    isTransitRoute,
    isTransitInProgress,
    isPoolRouteOff: isWithdrawal && !isWithdrawalSwapEnabled,
    shouldShowRouteSelector,
    isRouteSelectable,
    conversionRoutePreference,
    setConversionRoutePreference,
    isApprovalProposalPending,
    onProposeNewApproval,
    hasUsdgCollateral,
    tokenIn,
    usdgToken,
    usdgStepAmount,
    sentSellAmountOut,
    transitFillCount,
    thresholdUsd,
    isWhitelisted,
    isZeroFee,
    isZeroFeePaused,
    isZeroFeeCapacityShort,
    zeroFeeCapacity,
    zeroFeeExpectedReopenAt,
    transitFeesUsd,
  };
}

function getTransitConversionError(p: {
  isDeposit: boolean;
  tokenIn: TokenData | undefined;
  amountIn: bigint;
  feeTierError: Error | undefined;
  isBelowMinOrderSize: boolean;
  minOrderSize: bigint | undefined;
  price: TransitPrice | undefined;
  priceError: Error | undefined;
  isTransitLoading: boolean;
}): string | undefined {
  const tokenInSymbol = p.tokenIn?.symbol;

  if (p.isDeposit && p.tokenIn?.walletBalance !== undefined && p.tokenIn.walletBalance < p.amountIn) {
    return t`Insufficient ${tokenInSymbol} balance`;
  }

  if (p.feeTierError) {
    return t`${tokenInSymbol} conversion is unavailable`;
  }

  if (p.isBelowMinOrderSize && p.minOrderSize !== undefined && p.tokenIn) {
    return t`Minimum conversion is ${formatAmountFree(p.minOrderSize, p.tokenIn.decimals)} ${tokenInSymbol}`;
  }

  if (p.priceError) {
    return p.priceError.message;
  }

  if (!p.price && !p.isTransitLoading) {
    return t`${tokenInSymbol} conversion is unavailable`;
  }

  return undefined;
}
