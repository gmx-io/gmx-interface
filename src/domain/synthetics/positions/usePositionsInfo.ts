import { useMemo } from "react";

import { useIsApiHealthy } from "domain/api/apiHealthTracker";
import { useApiDataFallbackState } from "domain/api/useApiDataFallbackState";
import { useUserReferralInfoRequest } from "domain/referrals";
import { API_UI_FLAGS, useIsApiSdkEnabled } from "domain/synthetics/uiFlags/useIsApiSdkEnabled";
import { ApiDataSource, FailedDataSource } from "lib/metrics/types";
import { useApiDataFallbackCounter } from "lib/metrics/useApiDataFallbackCounter";
import { getByKey } from "lib/objects";
import { getCurrentRpcUrls } from "lib/rpc/useRpcUrls";
import { getUrlHost } from "lib/url";
import { ContractsChainId } from "sdk/configs/chains";
import { isContractsV2_2_1 } from "sdk/configs/contracts";
import { ApiPositionInfo, getLiquidationPrice, getPositionInfo, PositionInfo } from "sdk/utils/positions";
import { convertToUsd, getIsTokenTrackingPrice } from "sdk/utils/tokens";

import useUiFeeFactorRequest from "../fees/utils/useUiFeeFactor";
import { MarketsData, MarketsInfoData } from "../markets";
import { TokensData } from "../tokens";
import { PositionsInfoData } from "./types";
import { useApiPositionsInfoRequest } from "./useApiPositionsInfoRequest";
import { getAllPossiblePositionsKeys, useOptimisticPositionsInfo } from "./useOptimisticPositions";
import { usePositions } from "./usePositions";
import { usePositionsConstantsRequest } from "./usePositionsConstants";
import { usePositionsLastSrcChainIds, withPositionsLastSrcChainIds } from "./usePositionsLastSrcChainIds";

// Wait this long for API positions before warming the RPC backup. The API is usually fast and a
// cold RPC detour is slower than waiting, so we give API a grace window before paying RPC load.
const RPC_WARMUP_DELAY_MS = 5_000;

export function composeApiPositionInfo(
  apiPosition: ApiPositionInfo,
  marketsInfoData: MarketsInfoData
): PositionInfo | null {
  const marketInfo = getByKey(marketsInfoData, apiPosition.marketAddress);

  if (!marketInfo) {
    return null;
  }

  const { indexToken, longToken, shortToken } = marketInfo;
  const collateralToken = apiPosition.collateralTokenAddress === longToken.address ? longToken : shortToken;
  const pnlToken = apiPosition.isLong ? longToken : shortToken;

  return {
    ...apiPosition,
    marketInfo,
    market: marketInfo,
    indexToken,
    longToken,
    shortToken,
    collateralToken,
    pnlToken,
  };
}

function getPrimaryRpcHost(chainId: ContractsChainId) {
  try {
    return getUrlHost(getCurrentRpcUrls(chainId).primary);
  } catch {
    return undefined;
  }
}

export type PositionsInfoResult = {
  isSyncing?: boolean;
  positionsInfoData?: PositionsInfoData;
  isLoading: boolean;
  error?: Error;
  failedDataSource?: FailedDataSource;
  dataSource?: ApiDataSource;
  refetch?: () => Promise<unknown>;
};

export function usePositionsInfoRequest(
  chainId: ContractsChainId,
  p: {
    account: string | undefined;
    marketsData?: MarketsData;
    marketsInfoData?: MarketsInfoData;
    tokensData?: TokensData;
    showPnlInLeverage: boolean;
    skipLocalReferralCode?: boolean;
    proDiscountFactor: bigint | undefined;
  }
): PositionsInfoResult {
  const {
    showPnlInLeverage,
    marketsInfoData,
    tokensData,
    account,
    skipLocalReferralCode = false,
    proDiscountFactor,
  } = p;

  // Stale markets ⇒ gmx-api unhealthy ⇒ positions fall back to RPC globally too.
  const isApiHealthy = useIsApiHealthy(chainId);
  const isApiSdkEnabled = useIsApiSdkEnabled(API_UI_FLAGS.positions) && isApiHealthy;

  const {
    positionsInfoData: apiPositionsInfoData,
    isStale: isApiStale,
    error: apiError,
  } = useApiPositionsInfoRequest(chainId, { account, enabled: isApiSdkEnabled });

  const { shouldFallbackToRpc, isWaitingForInitialApiData, isInitialFallback } = useApiDataFallbackState({
    chainId,
    apiEnabled: isApiSdkEnabled,
    apiData: apiPositionsInfoData,
    isApiStale,
    apiError,
    isEnabled: Boolean(account),
    resetKey: account,
    initialFallbackTimeout: RPC_WARMUP_DELAY_MS,
  });

  const { positionsData, error: positionsError } = usePositions(chainId, {
    account,
    marketsData: p.marketsData,
    tokensData,
    enabled: shouldFallbackToRpc,
  });

  const { positionsConstants, error: positionsConstantsError } = usePositionsConstantsRequest(chainId);
  const { minCollateralUsd } = positionsConstants || {};
  const { uiFeeFactor, error: uiFeeFactorError } = useUiFeeFactorRequest(chainId);
  const userReferralInfo = useUserReferralInfoRequest(chainId, account, skipLocalReferralCode);

  const rpcError = positionsError || positionsConstantsError || uiFeeFactorError || userReferralInfo?.error;

  const rpcPositionsInfoData = useMemo(() => {
    if (!shouldFallbackToRpc) {
      return undefined;
    }

    if (!marketsInfoData || !tokensData || !positionsData || minCollateralUsd === undefined) {
      return undefined;
    }

    return Object.keys(positionsData).reduce((acc: PositionsInfoData, positionKey: string) => {
      const position = getByKey(positionsData, positionKey)!;
      const marketInfo = getByKey(marketsInfoData, position.marketAddress);

      if (!marketInfo) {
        return acc;
      }

      acc[positionKey] = getPositionInfo({
        position,
        marketInfo,
        minCollateralUsd,
        userReferralInfo: userReferralInfo ?? undefined,
        proDiscountFactor,
        showPnlInLeverage,
        uiFeeFactor,
      });

      return acc;
    }, {} as PositionsInfoData);
  }, [
    shouldFallbackToRpc,
    tokensData,
    positionsData,
    minCollateralUsd,
    marketsInfoData,
    showPnlInLeverage,
    userReferralInfo,
    proDiscountFactor,
    uiFeeFactor,
  ]);

  const composedApiPositionsInfoData = useMemo(() => {
    if (!apiPositionsInfoData || !marketsInfoData) {
      return undefined;
    }

    return Object.entries(apiPositionsInfoData).reduce((acc: PositionsInfoData, [key, apiPosition]) => {
      const positionInfo = composeApiPositionInfo(apiPosition, marketsInfoData);
      if (positionInfo) {
        positionInfo.leverage = showPnlInLeverage ? positionInfo.leverageWithPnl : positionInfo.leverageWithoutPnl;
        acc[key] = positionInfo;
      }
      return acc;
    }, {} as PositionsInfoData);
  }, [apiPositionsInfoData, marketsInfoData, showPnlInLeverage]);

  const allPossiblePositionsKeys = useMemo(
    () => getAllPossiblePositionsKeys(account, marketsInfoData),
    [account, marketsInfoData]
  );

  const optimisticApiPositionsInfoData = useOptimisticPositionsInfo({
    positionsInfoData: composedApiPositionsInfoData,
    allPositionsKeys: allPossiblePositionsKeys.length > 0 ? allPossiblePositionsKeys : undefined,
    isLoading: !composedApiPositionsInfoData && isApiSdkEnabled && !apiError && !isApiStale,
    marketsInfoData,
  });

  const recomputedApiPositionsInfoData = useMemo(() => {
    if (!optimisticApiPositionsInfoData || !marketsInfoData || minCollateralUsd === undefined) {
      return undefined;
    }

    let hasRecomputed = false;
    const result: PositionsInfoData = {};

    for (const [key, position] of Object.entries(optimisticApiPositionsInfoData)) {
      const original = composedApiPositionsInfoData?.[key];

      const wasModifiedByEvent =
        !original ||
        original.sizeInUsd !== position.sizeInUsd ||
        original.collateralAmount !== position.collateralAmount ||
        original.sizeInTokens !== position.sizeInTokens;

      const marketInfo = getByKey(marketsInfoData, position.marketAddress);
      // gmx-api prices the closing fee without the account's pro tier discount
      const hasProDiscount = proDiscountFactor !== undefined && proDiscountFactor > 0n;
      if (
        marketInfo &&
        (wasModifiedByEvent || hasProDiscount || getIsTokenTrackingPrice(position.collateralToken, position.indexToken))
      ) {
        result[key] = getPositionInfo({
          position,
          marketInfo,
          minCollateralUsd,
          userReferralInfo: userReferralInfo ?? undefined,
          proDiscountFactor,
          showPnlInLeverage,
          uiFeeFactor,
        });
        hasRecomputed = true;
        continue;
      }

      if (marketInfo && isContractsV2_2_1(chainId)) {
        const { decimals, prices } = position.collateralToken;
        const liquidationPrice = getLiquidationPrice({
          ...position,
          marketInfo,
          collateralUsd: convertToUsd(position.collateralAmount, decimals, prices.minPrice)!,
          pendingFundingFeesUsd: convertToUsd(position.fundingFeeAmount, decimals, prices.minPrice)!,
          minCollateralUsd,
          userReferralInfo: userReferralInfo ?? undefined,
          proDiscountFactor,
          cappedPnlHistory: position,
        });
        if (liquidationPrice !== position.liquidationPrice) {
          result[key] = { ...position, liquidationPrice };
          hasRecomputed = true;
          continue;
        }
      }

      result[key] = position;
    }

    return hasRecomputed ? result : optimisticApiPositionsInfoData;
  }, [
    chainId,
    optimisticApiPositionsInfoData,
    composedApiPositionsInfoData,
    marketsInfoData,
    minCollateralUsd,
    userReferralInfo,
    proDiscountFactor,
    showPnlInLeverage,
    uiFeeFactor,
  ]);

  const fallbackPositionsInfoData = rpcPositionsInfoData;
  // Prefer API data that exists (including data retained across api-health flips) and hand over to
  // RPC only once the fallback actually has data — a rendered list must never fall back to loading.
  const shouldUseApiPositionsInfoData =
    Boolean(apiPositionsInfoData) &&
    Boolean(recomputedApiPositionsInfoData) &&
    (!shouldFallbackToRpc || !fallbackPositionsInfoData);

  const sourcePositionsInfoData = useMemo(() => {
    if (shouldUseApiPositionsInfoData) {
      return recomputedApiPositionsInfoData;
    }
    return fallbackPositionsInfoData;
  }, [recomputedApiPositionsInfoData, fallbackPositionsInfoData, shouldUseApiPositionsInfoData]);

  const positionsLastSrcChainIds = usePositionsLastSrcChainIds(chainId, sourcePositionsInfoData);

  const positionsInfoData = useMemo(
    () => withPositionsLastSrcChainIds(sourcePositionsInfoData, positionsLastSrcChainIds),
    [sourcePositionsInfoData, positionsLastSrcChainIds]
  );

  const isLoading =
    Boolean(account) &&
    !positionsInfoData &&
    (isWaitingForInitialApiData
      ? true
      : shouldFallbackToRpc
        ? !fallbackPositionsInfoData && !shouldUseApiPositionsInfoData
        : isApiSdkEnabled);

  const dataSource: ApiDataSource | undefined = positionsInfoData
    ? shouldUseApiPositionsInfoData
      ? "api"
      : "rpc"
    : undefined;
  const error = shouldFallbackToRpc ? (fallbackPositionsInfoData ? undefined : rpcError) : apiError;
  const isRpcError = shouldFallbackToRpc && Boolean(error);

  const failedDataSource = useMemo(
    (): FailedDataSource | undefined =>
      isRpcError ? { id: "rpcPositions", host: getPrimaryRpcHost(chainId) } : undefined,
    [chainId, isRpcError]
  );

  useApiDataFallbackCounter({
    domain: "positions",
    chainId,
    apiEnabled: isApiSdkEnabled,
    apiData: apiPositionsInfoData,
    isApiStale,
    apiError,
    isInitialFallback,
    resetKey: account,
  });

  return {
    positionsInfoData,
    isLoading,
    error,
    failedDataSource,
    dataSource,
  };
}
