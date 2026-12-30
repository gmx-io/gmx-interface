import { useCallback, useEffect, useState } from "react";
import useSWR from "swr";

import { getPaxosTransitConfig } from "config/paxosTransit";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { useStableRequestAmountIn } from "domain/synthetics/externalSwaps/useExternalSwapOutputRequest";
import { convertToTokenAmount, convertToUsd, getMidPrice, type TokenData } from "domain/synthetics/tokens";
import { useDebounce } from "lib/debounce/useDebounce";
import { retryAtRefreshCadence } from "lib/useSWRWithFreshness";
import useWallet from "lib/wallets/useWallet";
import type { ContractsChainId } from "sdk/configs/chains";
import type { TransitFeeTier, TransitOrder, TransitPrice, TransitQuoteParams } from "sdk/utils/paxos/types";

import { mockTransitApi } from "./mockTransitApi";
import { submitTransitOrder } from "./submitTransitOrder";
import { findPendingTransitOrder, TRANSIT_RECENT_ORDERS_PAGE_SIZE } from "./transitOrders";
import type { PaxosTransitConversion } from "./transitRouteProgress";
import type { TransitApi } from "./types";
import { useTransitMinOrderSizes } from "./useTransitMinOrderSizes";
import { getIsTransitQuoteNeeded, getIsZeroFeeRejection, getShouldUseTransit, getTransitFeeTier } from "./utils";

type PaxosTransitSubmitStep = "idle" | "approving" | "submitting";

const FEE_TIER_REFRESH_INTERVAL = 60_000;
const PRICE_REFRESH_INTERVAL = 30_000;

export function usePaxosTransit({
  chainId,
  tokenIn,
  tokenOut,
  amount,
  routeAmount,
  collateralSwapTotalFeesDeltaUsd,
  isTransitRequired = false,
  isAmountEstimated = false,
  isWhitelistIgnored = false,
  thresholdUsdOverride,
  isMocked,
  enabled,
  onPendingOrderFound,
}: {
  chainId: ContractsChainId;
  tokenIn: TokenData | undefined;
  tokenOut: TokenData | undefined;
  amount: bigint;
  /** Chooses the route instead of `amount`, for an `amount` that itself depends on the route */
  routeAmount?: bigint;
  collateralSwapTotalFeesDeltaUsd: bigint | undefined;
  isTransitRequired?: boolean;
  isAmountEstimated?: boolean;
  isWhitelistIgnored?: boolean;
  thresholdUsdOverride?: bigint;
  isMocked: boolean;
  enabled: boolean;
  onPendingOrderFound: (order: TransitOrder) => void;
}) {
  const sdk = useGmxSdk(chainId);
  const api: TransitApi | undefined = isMocked ? mockTransitApi : sdk;
  const { account, signer } = useWallet();
  const paxosTransitConfig = getPaxosTransitConfig(chainId);
  const thresholdUsd = thresholdUsdOverride ?? paxosTransitConfig?.thresholdUsd;
  const isActive = Boolean(enabled && paxosTransitConfig && api && account && tokenIn && tokenOut);
  const tokenInAddress = tokenIn?.address;
  const tokenOutAddress = tokenOut?.address;

  const [step, setStep] = useState<PaxosTransitSubmitStep>("idle");
  const [isStandardFeeForced, setIsStandardFeeForced] = useState(false);

  const requestAmount =
    useStableRequestAmountIn(amount, `${tokenInAddress}:${tokenOutAddress}`, isAmountEstimated) ?? 0n;
  const debouncedAmount: bigint = useDebounce(requestAmount, 500);
  const debouncedRouteAmount: bigint = useDebounce(routeAmount ?? requestAmount, 500);

  const {
    data: feeTierData,
    error: feeTierError,
    mutate: refreshFeeTier,
  } = useSWR(
    isActive ? ["paxosTransitFeeTier", chainId, account] : null,
    () => api!.fetchTransitFeeTier({ userAddress: account! }),
    { refreshInterval: FEE_TIER_REFRESH_INTERVAL, onErrorRetry: retryAtRefreshCadence }
  );

  const minOrderSizes = useTransitMinOrderSizes({
    api,
    chainId,
    offerAsset: tokenInAddress,
    wantAsset: tokenOutAddress,
    isActive,
    isZeroFeeEligible: feeTierData?.feeTier === "zeroFee",
  });

  const { isWhitelisted, isZeroFeePaused, isZeroFeeCapacityShort, feeTier } = getTransitFeeTier({
    feeTierData,
    isWhitelistIgnored,
    isUsdcToUsdg: tokenInAddress === paxosTransitConfig?.usdcAddress,
    amount,
    zeroFeeMinOrderSize: minOrderSizes.zeroFee,
    isStandardFeeForced,
  });

  const amountUsd = tokenIn ? convertToUsd(debouncedRouteAmount, tokenIn.decimals, getMidPrice(tokenIn.prices)) : 0n;
  const minOrderSize = feeTier === "zeroFee" ? minOrderSizes.zeroFee : minOrderSizes.standardFee;
  const getIsBelowMinOrderSize = (value: bigint) => minOrderSize !== undefined && value > 0n && value < minOrderSize;
  const isBelowMinOrderSize = getIsBelowMinOrderSize(amount);
  const isPriceNeeded =
    isActive &&
    debouncedRouteAmount > 0n &&
    !getIsBelowMinOrderSize(routeAmount ?? amount) &&
    feeTierData !== undefined &&
    getIsTransitQuoteNeeded({
      isTransitRequired,
      isWhitelisted,
      collateralSwapTotalFeesDeltaUsd,
      amountUsd,
      thresholdUsd: thresholdUsd!,
    });

  const getQuoteParams = useCallback(
    (offerAmount: bigint): TransitQuoteParams => ({
      userAddress: account!,
      offerAsset: tokenInAddress!,
      wantAsset: tokenOutAddress!,
      offerAmount,
      sourceChainId: chainId,
      destinationChainId: chainId,
      feeTier,
    }),
    [account, chainId, feeTier, tokenInAddress, tokenOutAddress]
  );

  const priceRequestParams = {
    chainId,
    account,
    tokenInAddress,
    feeTier,
    isEnabled: isPriceNeeded && step === "idle",
    getIsBelowMinOrderSize,
    fetchPrice: (offerAmount: bigint) => api!.fetchTransitPrice(getQuoteParams(offerAmount)),
  };
  const {
    price,
    quotedAmount,
    priceError,
    isZeroFeeRejected: isZeroFeePriceRejected,
  } = useTransitPrice({ ...priceRequestParams, amount, debouncedAmount });
  const { price: routePrice, priceError: routePriceError } = useTransitPrice({
    ...priceRequestParams,
    amount: routeAmount ?? amount,
    debouncedAmount: debouncedRouteAmount,
  });

  useEffect(
    function allowZeroFeeAgainAfterFeeTierChange() {
      setIsStandardFeeForced(false);
    },
    [feeTierData]
  );

  useEffect(
    function refreshFeeTierAfterZeroFeeRejection() {
      if (isZeroFeePriceRejected) {
        refreshFeeTier();
      }
    },
    [isZeroFeePriceRejected, refreshFeeTier]
  );

  const getFeesUsd = (transitPrice: TransitPrice | undefined) =>
    transitPrice && tokenIn
      ? convertToUsd(transitPrice.totalFees, tokenIn.decimals, getMidPrice(tokenIn.prices))
      : undefined;
  const transitFeesUsd = getFeesUsd(price);

  const estimatedUsdIn = convertToUsd(amount, tokenIn?.decimals, tokenIn?.prices.minPrice);
  const estimatedAmountOut = convertToTokenAmount(estimatedUsdIn, tokenOut?.decimals, tokenOut?.prices.maxPrice);
  const amountOut = price?.amountOut ?? estimatedAmountOut;

  const shouldUseTransit =
    isActive &&
    ((isTransitRequired && price !== undefined) ||
      getShouldUseTransit({
        amountUsd: amountUsd ?? 0n,
        isWhitelisted,
        transitFeesUsd: getFeesUsd(routePrice),
        collateralSwapTotalFeesDeltaUsd,
        thresholdUsd: thresholdUsd!,
      }));

  useSWR(
    isActive ? ["paxosTransitPendingOrder", chainId, account, tokenInAddress] : null,
    async function resumePendingOrder() {
      const { orders } = await api!.fetchTransitOrders({
        userAddress: account!,
        pageSize: TRANSIT_RECENT_ORDERS_PAGE_SIZE,
      });
      const pendingOrder = findPendingTransitOrder(orders, {
        offerAsset: tokenInAddress!,
        wantAsset: tokenOutAddress!,
      });

      if (pendingOrder) {
        onPendingOrderFound(pendingOrder);
      }

      return pendingOrder ?? null;
    },
    {
      refreshInterval: 0,
      revalidateOnMount: true,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    }
  );

  const submitTransit = useCallback(async (): Promise<PaxosTransitConversion | undefined> => {
    if (!isActive || !signer || amount <= 0n) return undefined;

    try {
      const conversion = await submitTransitOrder({
        api: api!,
        chainId,
        signer,
        account: account!,
        params: getQuoteParams(amount),
        isMocked,
        onStep: setStep,
      });

      setStep("idle");

      return conversion;
    } catch (error) {
      setStep("idle");

      if (feeTier === "zeroFee" && getIsZeroFeeRejection(error)) {
        setIsStandardFeeForced(true);
        refreshFeeTier();
      }

      throw error;
    }
  }, [account, amount, api, chainId, feeTier, getQuoteParams, isActive, isMocked, refreshFeeTier, signer]);

  return {
    shouldUseTransit,
    thresholdUsd,
    isPriceNeeded,
    isFeeTierLoaded: feeTierData !== undefined,
    isWhitelisted,
    feeTier,
    zeroFeeCapacity: feeTierData?.zeroFeeCapacity,
    zeroFeeExpectedReopenAt: feeTierData?.zeroFeeExpectedReopenAt,
    feeTierError,
    isZeroFeePaused,
    isZeroFeeCapacityShort,
    isBelowMinOrderSize,
    minOrderSize,
    price,
    quotedAmount,
    priceError,
    isRouteQuoted: routePrice !== undefined,
    isRoutePriceLoading: isPriceNeeded && !routePrice && !routePriceError,
    transitFeesUsd,
    amountOut,
    step,
    submitTransit,
  };
}

function useTransitPrice(p: {
  chainId: ContractsChainId;
  account: string | undefined;
  tokenInAddress: string | undefined;
  feeTier: TransitFeeTier;
  amount: bigint;
  debouncedAmount: bigint;
  isEnabled: boolean;
  getIsBelowMinOrderSize: (amount: bigint) => boolean;
  fetchPrice: (offerAmount: bigint) => Promise<TransitPrice>;
}) {
  const { feeTier, debouncedAmount } = p;
  const isRequestBelowMinOrderSize = p.getIsBelowMinOrderSize(debouncedAmount);

  const { data, error } = useSWR(
    p.isEnabled && debouncedAmount > 0n && !isRequestBelowMinOrderSize
      ? ["paxosTransitPrice", p.chainId, p.account, p.tokenInAddress, debouncedAmount.toString(), feeTier]
      : null,
    async () => ({ feeTier, offerAmount: debouncedAmount, price: await p.fetchPrice(debouncedAmount) }),
    {
      refreshInterval: PRICE_REFRESH_INTERVAL,
      onErrorRetry: retryAtRefreshCadence,
      keepPreviousData: !p.getIsBelowMinOrderSize(p.amount) && !isRequestBelowMinOrderSize,
    }
  );
  const isZeroFeeRejected = feeTier === "zeroFee" && getIsZeroFeeRejection(error);
  const result = data?.feeTier === feeTier && !isZeroFeeRejected ? data : undefined;

  return {
    price: result?.price,
    quotedAmount: result?.offerAmount,
    priceError: isZeroFeeRejected ? undefined : error,
    isZeroFeeRejected,
  };
}
