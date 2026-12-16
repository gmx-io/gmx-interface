import { useEffect, useReducer } from "react";
import useSWR from "swr";

import { getUiApiCacheKey, getUiApiUrl } from "config/api";
import { isSolanaNetwork, SOLANA_NETWORK_ID } from "config/chains";
import type {
  GtMintingHistoryMeta,
  ParsedGtMintingHistory,
} from "domain/gmsol/gtPoints/reads/fetchGmsolGtMintingHistory";
import { useChainId } from "lib/chains";
import { retryAtRefreshCadence } from "lib/useSWRWithFreshness";

import type { GtMintingPoint } from "components/GtPoints/gtPointsTypes";

import { getGtMintingHistoryKey } from "./gtPointsKeys";

export const GT_MINTING_HISTORY_REFRESH_INTERVAL = 5 * 60_000;
export const GT_MINTING_FRESH_MAX_AGE_SECONDS = 1_800;
export const GT_MINTING_UNAVAILABLE_MAX_AGE_SECONDS = 21_600;

export type GtMintingHistoryStatus = {
  isStale: boolean;
  isUnavailable: boolean;
  hasRefreshError: boolean;
  isExpiredPastHardLimit: boolean;
};

/**
 * Evaluates chart freshness independently of `meta.completeness`.
 * Historical `null` gaps (`completeness === "partial"`) never mark a fresh response as stale.
 */
export function getGtMintingHistoryStatus({
  meta,
  hasPoints,
  error,
  nowSeconds = Math.floor(Date.now() / 1000),
}: {
  meta: GtMintingHistoryMeta | undefined;
  hasPoints: boolean;
  error: Error | undefined;
  nowSeconds?: number;
}): GtMintingHistoryStatus {
  const ageSeconds = meta !== undefined ? nowSeconds - meta.asOf : undefined;
  const isExpiredPastHardLimit = ageSeconds !== undefined && ageSeconds > GT_MINTING_UNAVAILABLE_MAX_AGE_SECONDS;

  if (isExpiredPastHardLimit) {
    return {
      isStale: false,
      isUnavailable: true,
      hasRefreshError: false,
      isExpiredPastHardLimit: true,
    };
  }

  if (error !== undefined) {
    if (!hasPoints) {
      return {
        isStale: false,
        isUnavailable: true,
        hasRefreshError: false,
        isExpiredPastHardLimit: false,
      };
    }
    return {
      isStale: true,
      isUnavailable: false,
      hasRefreshError: true,
      isExpiredPastHardLimit: false,
    };
  }

  const isMetaStale =
    meta !== undefined &&
    (meta.health === "stale" || (ageSeconds !== undefined && ageSeconds > GT_MINTING_FRESH_MAX_AGE_SECONDS));

  return {
    isStale: hasPoints && isMetaStale,
    isUnavailable: Boolean(!hasPoints && isMetaStale),
    hasRefreshError: false,
    isExpiredPastHardLimit: false,
  };
}

/**
 * The server time (Unix seconds) when a response arrived, taken from the response rather than the device clock.
 * gmx-api sets `health` from its lag `now - min(asOf, fetchedAt)`, so `health` bounds the server time to a window;
 * the device time at receipt is clamped into it. A device clock that is off by hours can then neither hide
 * a fresh chart nor flag it as out of date; afterwards only the time elapsed on the device is added.
 */
export function getGtMintingServerSecondsAtReceipt(meta: GtMintingHistoryMeta, receivedAtMs: number): number {
  const syncedAt = Math.min(meta.asOf, meta.fetchedAt);
  const isFresh = meta.health === "fresh";
  const earliest = Math.max(meta.asOf, meta.fetchedAt, isFresh ? 0 : syncedAt + GT_MINTING_FRESH_MAX_AGE_SECONDS);
  const latest = syncedAt + (isFresh ? GT_MINTING_FRESH_MAX_AGE_SECONDS : GT_MINTING_UNAVAILABLE_MAX_AGE_SECONDS);

  return Math.min(Math.max(Math.floor(receivedAtMs / 1000), earliest), latest);
}

type GtMintingHistorySnapshot = ParsedGtMintingHistory & {
  /** Device time of the response, ms; only differences from it are used */
  receivedAtMs: number;
};

export type UseGtMintingHistoryResult = {
  points: GtMintingPoint[] | undefined;
  meta: GtMintingHistoryMeta | undefined;
  isLoading: boolean;
  isStale: boolean;
  isUnavailable: boolean;
  hasRefreshError: boolean;
  error: Error | undefined;
  refetch: () => Promise<ParsedGtMintingHistory | undefined>;
};

export function useGtMintingHistory({ enabled = true }: { enabled?: boolean } = {}): UseGtMintingHistoryResult {
  const { networkId } = useChainId();
  const isActive = isSolanaNetwork(networkId) && enabled;

  const apiUrl = isActive ? getUiApiUrl(SOLANA_NETWORK_ID) : undefined;
  const key = apiUrl ? getGtMintingHistoryKey(getUiApiCacheKey(SOLANA_NETWORK_ID)) : null;

  const swr = useSWR<GtMintingHistorySnapshot>(
    key,
    async () => {
      // domain/gmsol is loaded lazily outside its own directories (local-rules/solana-import-boundaries)
      const { fetchGmsolGtMintingHistory } = await import("domain/gmsol/gtPoints/reads/fetchGmsolGtMintingHistory");
      return { ...(await fetchGmsolGtMintingHistory(apiUrl!)), receivedAtMs: Date.now() };
    },
    {
      refreshInterval: GT_MINTING_HISTORY_REFRESH_INTERVAL,
      revalidateOnFocus: false,
      onErrorRetry: retryAtRefreshCadence,
    }
  );

  const snapshot = isActive ? swr.data : undefined;
  const meta = snapshot?.meta;
  const receivedAtMs = snapshot?.receivedAtMs;
  const serverSecondsAtReceipt =
    meta !== undefined && receivedAtMs !== undefined
      ? getGtMintingServerSecondsAtReceipt(meta, receivedAtMs)
      : undefined;

  const [freshnessTick, bumpFreshnessTick] = useReducer((tick: number) => tick + 1, 0);
  const asOf = meta?.asOf;

  useEffect(() => {
    if (asOf === undefined || receivedAtMs === undefined || serverSecondsAtReceipt === undefined) {
      return;
    }
    const toDeviceMs = (serverSeconds: number) => receivedAtMs + (serverSeconds - serverSecondsAtReceipt) * 1000;
    const nowMs = Date.now();
    const staleAtMs = toDeviceMs(asOf + GT_MINTING_FRESH_MAX_AGE_SECONDS + 1);
    const unavailableAtMs = toDeviceMs(asOf + GT_MINTING_UNAVAILABLE_MAX_AGE_SECONDS + 1);
    const nextCheckMs = nowMs < staleAtMs ? staleAtMs : nowMs < unavailableAtMs ? unavailableAtMs : undefined;
    if (nextCheckMs === undefined) {
      return;
    }

    const timeout = setTimeout(bumpFreshnessTick, Math.max(0, nextCheckMs - nowMs));
    return () => clearTimeout(timeout);
  }, [asOf, freshnessTick, receivedAtMs, serverSecondsAtReceipt]);

  const refetch = async () => {
    const next = await swr.mutate();
    return next && { meta: next.meta, points: next.points };
  };

  if (!isActive) {
    return {
      points: undefined,
      meta: undefined,
      isLoading: false,
      isStale: false,
      isUnavailable: false,
      hasRefreshError: false,
      error: undefined,
      refetch,
    };
  }

  const error = swr.error instanceof Error ? swr.error : swr.error ? new Error(String(swr.error)) : undefined;
  const rawPoints = snapshot?.points;
  const status = getGtMintingHistoryStatus({
    meta,
    hasPoints: Boolean(rawPoints && rawPoints.length > 0),
    error,
    nowSeconds:
      serverSecondsAtReceipt !== undefined && receivedAtMs !== undefined
        ? serverSecondsAtReceipt + Math.floor((Date.now() - receivedAtMs) / 1000)
        : undefined,
  });
  const points = status.isExpiredPastHardLimit ? undefined : rawPoints;

  return {
    points,
    meta,
    isLoading: Boolean(apiUrl) && snapshot === undefined && error === undefined,
    isStale: status.isStale,
    isUnavailable: !apiUrl || status.isUnavailable,
    hasRefreshError: status.hasRefreshError,
    error,
    refetch,
  };
}
