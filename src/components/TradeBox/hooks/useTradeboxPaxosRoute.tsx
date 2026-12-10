import { t } from "@lingui/macro";
import { useCallback, useEffect, useMemo, useState } from "react";
import useSWR from "swr";

import { getPaxosTransitConfig } from "config/paxosTransit";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { useSyntheticsEvents } from "context/SyntheticsEvents";
import { selectChainId, selectPositionsInfoData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectPositionEditorAddMarginReturnPositionKey } from "context/SyntheticsStateContext/selectors/positionEditorSelectors";
import {
  selectExternalSwapIsLoading,
  selectTradeboxFocusedInput,
  selectTradeboxFromToken,
  selectTradeboxFromTokenAddress,
  selectTradeboxFromTokenAmount,
  selectTradeboxSelectSwapToToken,
  selectTradeboxToTokenAddress,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import {
  selectTradeboxInstantSwapAmountOut,
  selectTradeboxPaxosDirection,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors/tradeboxPaxosSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { mockTransitApi } from "domain/synthetics/paxosTransit/mockTransitApi";
import {
  submitTransitOrder,
  TransitApprovalClaimedError,
  TransitApprovalPendingError,
  TransitConversionPendingError,
} from "domain/synthetics/paxosTransit/submitTransitOrder";
import {
  getIsPaxosQuoteWorseThanShown,
  getPaxosRouteStates,
  getTradeboxPaxosDecision,
  type PaxosRouteState,
  type PaxosSubmitStep,
  type PaxosSwapRoute,
  type TradeboxSwapRoutePreference,
} from "domain/synthetics/paxosTransit/tradeboxRoutes";
import { getIsTransitOrderFinal } from "domain/synthetics/paxosTransit/transitOrders";
import type { TransitApi } from "domain/synthetics/paxosTransit/types";
import {
  getTradeboxPaxosFeeTierKey,
  getTradeboxPaxosPriceKey,
} from "domain/synthetics/paxosTransit/useIsSwapTabPaxosOffered";
import { usePaxosTransitDebugSettings } from "domain/synthetics/paxosTransit/usePaxosTransitDebugSettings";
import { useTransitApprovalProposal } from "domain/synthetics/paxosTransit/useTransitApprovalProposal";
import { useTransitMinOrderSizes } from "domain/synthetics/paxosTransit/useTransitMinOrderSizes";
import { getIsTooManyOpenQuotesError, getIsZeroFeeRejection } from "domain/synthetics/paxosTransit/utils";
import { convertToTokenAmount, convertToUsd, getMidPrice } from "domain/synthetics/tokens";
import { useDebounce } from "lib/debounce/useDebounce";
import { parseError } from "lib/errors";
import { helperToast } from "lib/helperToast";
import { formatAmountFree } from "lib/numbers";
import { retryAtRefreshCadence } from "lib/useSWRWithFreshness";
import { AccountType, useAccountType } from "lib/wallets/useAccountType";
import useWallet from "lib/wallets/useWallet";
import type { TransitFeeTier, TransitPrice, TransitQuoteParams } from "sdk/utils/paxos/types";

const FEE_TIER_REFRESH_INTERVAL = 60_000;
const PRICE_REFRESH_INTERVAL = 30_000;
const AMOUNT_DEBOUNCE_MS = 500;

const PAXOS_ROUTE_FEE_TIERS: Record<PaxosSwapRoute, TransitFeeTier> = {
  paxosZeroFee: "zeroFee",
  paxosStandard: "standardFee",
};

class PaxosQuoteChangedError extends Error {}

export type TradeboxPaxosRoute = ReturnType<typeof useTradeboxPaxosRoute>;

export function useTradeboxPaxosRoute({
  enabled,
  setFromTokenInputValue,
  setFocusedInput,
}: {
  enabled: boolean;
  setFromTokenInputValue: (value: string, resetPriceImpactAndSwapSlippage?: boolean) => void;
  setFocusedInput: (input: "from" | "to") => void;
}) {
  const chainId = useSelector(selectChainId);
  const direction = useSelector(selectTradeboxPaxosDirection);
  const fromToken = useSelector(selectTradeboxFromToken);
  const toToken = useSelector(selectTradeboxSelectSwapToToken);
  const selectedFromTokenAddress = useSelector(selectTradeboxFromTokenAddress);
  const selectedToTokenAddress = useSelector(selectTradeboxToTokenAddress);
  const fromTokenAmount = useSelector(selectTradeboxFromTokenAmount);
  const focusedInput = useSelector(selectTradeboxFocusedInput);
  const instantAmountOut = useSelector(selectTradeboxInstantSwapAmountOut);
  const isInstantLoading = useSelector(selectExternalSwapIsLoading);
  const storedAddMarginPositionKey = useSelector(selectPositionEditorAddMarginReturnPositionKey);
  const positionsInfoData = useSelector(selectPositionsInfoData);
  // a key left behind for a position that's gone would tag unrelated conversions
  const addMarginReturnPositionKey =
    storedAddMarginPositionKey !== undefined && positionsInfoData?.[storedAddMarginPositionKey]
      ? storedAddMarginPositionKey
      : undefined;
  const { account: walletAccount, signer } = useWallet();
  const account = enabled ? walletAccount : undefined;
  const { accountType } = useAccountType();
  const isSmartWallet = accountType === AccountType.SmartAccount;
  const {
    transitRouteProgress,
    paxosTransitOrder,
    isPaxosTransitOrderStatusUnknown,
    isPaxosTransitOrderLookupExpired,
    startTransitRouteProgress,
  } = useSyntheticsEvents();
  const sdk = useGmxSdk(chainId);

  const { isWhitelistIgnored, isStandardForced, isMocked, thresholdUsdOverride } = usePaxosTransitDebugSettings();

  const [preference, setPreference] = useState<TradeboxSwapRoutePreference>("auto");
  const [step, setStep] = useState<PaxosSubmitStep>("idle");

  const paxosTransitConfig = getPaxosTransitConfig(chainId);
  const api: TransitApi | undefined = isMocked ? mockTransitApi : sdk;
  const isPaxosPair = enabled && direction !== undefined && paxosTransitConfig !== undefined && api !== undefined;
  const isActive = isPaxosPair && account !== undefined && fromToken !== undefined && toToken !== undefined;
  const isByPay = focusedInput === "from";
  const tokenInAddress = fromToken?.address;
  const tokenOutAddress = toToken?.address;

  const debouncedAmount: bigint = useDebounce(fromTokenAmount, AMOUNT_DEBOUNCE_MS);
  const isAmountSettled = debouncedAmount === fromTokenAmount;

  const {
    data: feeTierData,
    error: feeTierError,
    mutate: refreshFeeTier,
  } = useSWR(
    isActive ? getTradeboxPaxosFeeTierKey(chainId, account!, isMocked) : null,
    () => api!.fetchTransitFeeTier({ userAddress: account! }),
    { refreshInterval: FEE_TIER_REFRESH_INTERVAL, onErrorRetry: retryAtRefreshCadence }
  );
  const isWhitelisted = feeTierData?.feeTier === "zeroFee" && !isWhitelistIgnored;

  const minOrderSizes = useTransitMinOrderSizes({
    api,
    chainId,
    offerAsset: tokenInAddress,
    wantAsset: tokenOutAddress,
    isActive,
    isZeroFeeEligible: isWhitelisted,
  });

  const amountInUsd =
    (fromToken ? convertToUsd(fromTokenAmount, fromToken.decimals, getMidPrice(fromToken.prices)) : undefined) ?? 0n;
  const thresholdUsd = thresholdUsdOverride ?? paxosTransitConfig?.thresholdUsd ?? 0n;
  const isPaxosAvailable = isActive && isByPay && !feeTierError;

  const quotedRouteStates = getPaxosRouteStates({
    isWhitelisted,
    isStandardForced,
    isUsdcToUsdg: direction === "usdcToUsdg",
    amountIn: isPaxosAvailable ? fromTokenAmount : 0n,
    amountInUsd,
    thresholdUsd,
    isZeroFeeAvailable: feeTierData?.isZeroFeeAvailable,
    zeroFeeExpectedReopenAt: feeTierData?.zeroFeeExpectedReopenAt,
    zeroFeeCapacity: feeTierData?.zeroFeeCapacity,
    zeroFeeMinOrderSize: minOrderSizes.zeroFee,
    standardMinOrderSize: minOrderSizes.standardFee,
  });

  const getQuoteParams = useCallback(
    (offerAmount: bigint, feeTier: TransitFeeTier): TransitQuoteParams => ({
      userAddress: account!,
      offerAsset: tokenInAddress!,
      wantAsset: tokenOutAddress!,
      offerAmount,
      sourceChainId: chainId,
      destinationChainId: chainId,
      feeTier,
    }),
    [account, chainId, tokenInAddress, tokenOutAddress]
  );

  const priceRequest = {
    api,
    isActive: isPaxosAvailable && feeTierData !== undefined && isAmountSettled,
    paxosRouteStates: quotedRouteStates,
    chainId,
    account,
    tokenInAddress,
    tokenOutAddress,
    amount: fromTokenAmount,
    isMocked,
    getQuoteParams,
  };
  const zeroFeePriceResult = useTradeboxPaxosPrice({ ...priceRequest, route: "paxosZeroFee" });
  const standardPriceResult = useTradeboxPaxosPrice({ ...priceRequest, route: "paxosStandard" });
  const isZeroFeePriceRejected = getIsZeroFeeRejection(zeroFeePriceResult.error);
  const zeroFeePrice = isZeroFeePriceRejected ? undefined : zeroFeePriceResult.data;
  const standardPrice = standardPriceResult.data;

  useEffect(
    function refreshFeeTierAfterZeroFeeRejection() {
      if (isZeroFeePriceRejected) {
        refreshFeeTier();
      }
    },
    [isZeroFeePriceRejected, refreshFeeTier]
  );

  const minSavingAmount =
    toToken && paxosTransitConfig
      ? convertToTokenAmount(paxosTransitConfig.autoMinSavingUsd, toToken.decimals, toToken.prices.maxPrice) ?? 0n
      : 0n;

  const progressForAccount =
    transitRouteProgress?.account === account && transitRouteProgress?.chainId === chainId
      ? transitRouteProgress
      : undefined;
  const isConversionStatusUnknown =
    progressForAccount?.glvOrMarketAddress === undefined &&
    paxosTransitOrder === undefined &&
    isPaxosTransitOrderStatusUnknown;
  const isConversionInProgress =
    progressForAccount?.conversion !== undefined &&
    !getIsTransitOrderFinal(paxosTransitOrder) &&
    !isConversionStatusUnknown &&
    !isPaxosTransitOrderLookupExpired;

  const { paxosRouteStates, routes, buttonState, zeroFeeCapacityToConvert } = getTradeboxPaxosDecision({
    isPaxosAvailable,
    isFeeTierUnknown: isActive && feeTierError !== undefined,
    isFeeTierLoading: isActive && feeTierData === undefined && feeTierError === undefined,
    isReceiveAmountTyped: isActive && !isByPay,
    isWhitelisted,
    isStandardForced,
    isUsdcToUsdg: direction === "usdcToUsdg",
    amountIn: fromTokenAmount,
    amountInUsd,
    thresholdUsd,
    isZeroFeeAvailable: feeTierData?.isZeroFeeAvailable,
    zeroFeeExpectedReopenAt: feeTierData?.zeroFeeExpectedReopenAt,
    zeroFeeCapacity: feeTierData?.zeroFeeCapacity,
    zeroFeeMinOrderSize: minOrderSizes.zeroFee,
    standardMinOrderSize: minOrderSizes.standardFee,
    zeroFee: { quote: zeroFeePrice, isError: zeroFeePriceResult.error !== undefined },
    standard: { quote: standardPrice, isError: standardPriceResult.error !== undefined },
    instantAmountOut,
    isInstantLoading,
    minSavingAmount,
    preference,
    walletBalance: fromToken?.walletBalance,
    tokenIn: { symbol: fromToken?.symbol ?? "", decimals: fromToken?.decimals ?? 0 },
    isAmountSettled,
    isConversionInProgress,
    step,
  });

  useEffect(
    function resetPreferenceForNewPair() {
      setPreference("auto");
    },
    [selectedFromTokenAddress, selectedToTokenAddress]
  );

  useEffect(
    function resetPreferenceWhenPaxosIsNotOffered() {
      // only the trader or a new pair drops a zero-fee pick, so Auto never moves it to a fee route
      if (
        isActive &&
        !routes.isPaxosOffered &&
        !routes.isAutoPending &&
        preference !== "auto" &&
        preference !== "paxosZeroFee"
      ) {
        setPreference("auto");
      }
    },
    [isActive, preference, routes.isAutoPending, routes.isPaxosOffered]
  );

  const activeRoute = routes.activeRoute;
  const activePaxosRoute = activeRoute === "instant" ? undefined : activeRoute;
  const activePaxosPrice: TransitPrice | undefined =
    activePaxosRoute === "paxosZeroFee"
      ? zeroFeePrice
      : activePaxosRoute === "paxosStandard"
        ? standardPrice
        : undefined;
  const activeOption = routes.options.find((option) => option.route === activeRoute);

  const { isApprovalProposalPending, onProposeNewApproval } = useTransitApprovalProposal({
    chainId,
    account,
    tokenAddress: fromToken?.address,
    spender: paxosTransitConfig?.stationAddress,
    amount: fromTokenAmount,
    isEnabled: enabled && isSmartWallet && step === "idle" && activePaxosRoute !== undefined,
  });

  const pendingConversion = useMemo(() => {
    if (
      !isConversionInProgress ||
      !progressForAccount ||
      !paxosTransitOrder ||
      paxosTransitOrder.remainingAmountDue <= 0n ||
      !paxosTransitConfig ||
      progressForAccount.glvOrMarketAddress !== undefined
    ) {
      return undefined;
    }

    const wantTokenAddress =
      progressForAccount.direction === "usdcToUsdg" ? paxosTransitConfig.usdgAddress : paxosTransitConfig.usdcAddress;

    return { tokenAddress: wantTokenAddress, amount: paxosTransitOrder.remainingAmountDue };
  }, [isConversionInProgress, paxosTransitConfig, paxosTransitOrder, progressForAccount]);

  const onSubmit = useCallback(async (): Promise<boolean> => {
    if (!activePaxosRoute || !activePaxosPrice || !api || !signer || !account || !direction || !fromToken || !toToken) {
      return false;
    }

    const shownPrice = activePaxosPrice;

    try {
      const conversion = await submitTransitOrder({
        api,
        chainId,
        signer,
        account,
        params: getQuoteParams(fromTokenAmount, PAXOS_ROUTE_FEE_TIERS[activePaxosRoute]),
        isMocked,
        onStep: setStep,
        validateSubmitQuote: (quote) => {
          if (getIsPaxosQuoteWorseThanShown({ shownQuote: shownPrice, quote, tokenIn: fromToken, tokenOut: toToken })) {
            throw new PaxosQuoteChangedError();
          }
        },
      });

      startTransitRouteProgress({
        chainId,
        account,
        direction,
        glvOrMarketAddress: undefined,
        withdrawalTxnHash: undefined,
        conversion,
        addMarginPositionKey: direction === "usdcToUsdg" ? addMarginReturnPositionKey : undefined,
      });
      setFromTokenInputValue("", true);

      return true;
    } catch (error) {
      if (error instanceof PaxosQuoteChangedError) {
        helperToast.error(t`The Paxos quote changed. Review the new amount and fee, then confirm again.`);
      } else if (getIsTooManyOpenQuotesError(error)) {
        helperToast.error(t`Too many pending Paxos quotes. Try again in a few minutes.`);
      } else if (activePaxosRoute === "paxosZeroFee" && getIsZeroFeeRejection(error)) {
        refreshFeeTier();
        helperToast.error(t`Paxos zero-fee is no longer available. Review the route options and confirm again.`);
      } else if (error instanceof TransitApprovalClaimedError) {
        return false;
      } else if (error instanceof TransitConversionPendingError) {
        helperToast.error(t`A conversion is already waiting in your wallet. Try again after it executes.`);
      } else if (error instanceof TransitApprovalPendingError) {
        helperToast.error(t`The approval has not executed yet. Convert again after it executes.`);
      } else if (parseError(error as Error)?.isUserRejectedError) {
        helperToast.error(t`Transaction canceled`);
      } else {
        helperToast.error(t`Conversion failed: ${(error as Error).message}`);
      }

      return false;
    } finally {
      setStep("idle");
    }
  }, [
    account,
    activePaxosPrice,
    activePaxosRoute,
    addMarginReturnPositionKey,
    api,
    chainId,
    direction,
    fromToken,
    fromTokenAmount,
    getQuoteParams,
    isMocked,
    refreshFeeTier,
    setFromTokenInputValue,
    signer,
    startTransitRouteProgress,
    toToken,
  ]);

  const zeroFeeState = paxosRouteStates.paxosZeroFee;
  const zeroFeeCapacity = zeroFeeState.status === "capacityShort" ? zeroFeeState.capacity : undefined;

  const onReduceToZeroFeeCapacity = useCallback(() => {
    if (zeroFeeCapacityToConvert === undefined || !fromToken) {
      return;
    }

    setFocusedInput("from");
    setFromTokenInputValue(formatAmountFree(zeroFeeCapacityToConvert, fromToken.decimals), true);
    setPreference("paxosZeroFee");
  }, [fromToken, setFocusedInput, setFromTokenInputValue, zeroFeeCapacityToConvert]);

  const onUsePayAmount = useCallback(() => setFocusedInput("from"), [setFocusedInput]);

  return {
    direction,
    isActive,
    isByPay,
    isSmartWallet,
    isApprovalProposalPending,
    onProposeNewApproval,
    routes,
    paxosRouteStates,
    preference,
    setPreference,
    activeRoute,
    activePaxosRoute,
    activeOption,
    instantAmountOut,
    minSavingUsd: paxosTransitConfig?.autoMinSavingUsd,
    zeroFeeAvailableCapacity:
      isPaxosAvailable && isWhitelisted && direction === "usdcToUsdg" && feeTierData?.isZeroFeeAvailable
        ? feeTierData.zeroFeeCapacity
        : undefined,
    zeroFeeCapacityShortBy: zeroFeeCapacity !== undefined ? fromTokenAmount - zeroFeeCapacity : undefined,
    zeroFeeCapacity,
    zeroFeeCapacityToConvert,
    isPayAmountHintShown:
      isActive &&
      !isByPay &&
      fromTokenAmount > 0n &&
      feeTierData !== undefined &&
      (isWhitelisted || amountInUsd >= thresholdUsd),
    buttonState: isActive && buttonState ? { ...buttonState, onSubmit } : undefined,
    pendingConversion,
    onReduceToZeroFeeCapacity,
    onUsePayAmount,
  };
}

function useTradeboxPaxosPrice(p: {
  api: TransitApi | undefined;
  isActive: boolean;
  route: PaxosSwapRoute;
  paxosRouteStates: Record<PaxosSwapRoute, PaxosRouteState>;
  chainId: number;
  account: string | undefined;
  tokenInAddress: string | undefined;
  tokenOutAddress: string | undefined;
  amount: bigint;
  isMocked: boolean;
  getQuoteParams: (offerAmount: bigint, feeTier: TransitFeeTier) => TransitQuoteParams;
}) {
  const isNeeded = p.isActive && p.paxosRouteStates[p.route].status === "quote";

  return useSWR(
    isNeeded ? getTradeboxPaxosPriceKey(p) : null,
    () => p.api!.fetchTransitPrice(p.getQuoteParams(p.amount, PAXOS_ROUTE_FEE_TIERS[p.route])),
    { refreshInterval: PRICE_REFRESH_INTERVAL, onErrorRetry: retryAtRefreshCadence }
  );
}
