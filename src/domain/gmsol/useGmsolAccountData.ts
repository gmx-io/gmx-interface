import { useMemo, useSyncExternalStore } from "react";
import { mutate } from "swr";

import { getUiApiCacheKey } from "config/api";
import { SOLANA_NETWORK_ID } from "config/chains";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { API_STALE_MS, mutateSWRWithFreshness, useSWRWithFreshness } from "lib/useSWRWithFreshness";
import type { FeeDiscount, GmxApiSdk } from "sdk/clients/v2";
import type { ApiOrderInfo } from "sdk/utils/orders/types";
import type { ApiPositionInfo } from "sdk/utils/positions/types";

import { fetchGmsolOrders, fetchGmsolPositions } from "./api/fetchGmsolAccountAtSlot";
import { GmsolAccountSlotTracker } from "./api/GmsolAccountSlotTracker";

const POSITIONS_REFRESH_INTERVAL = 15_000;
// Rank and referrer discounts move slowly. At 5 s the host answers 429 around 120 wallets.
const FEE_DISCOUNT_REFRESH_INTERVAL = 60_000;

type GmsolAccountRequest = "gmsolPositions" | "gmsolOrders" | "gmsolFeeDiscount";
type GmsolAccountKeyParams = { request: GmsolAccountRequest; apiCacheKey: string; owner: string };
type GmsolAccountRead = { sdk: GmxApiSdk; owner: string; apiCacheKey: string };

const accountSlots = new GmsolAccountSlotTracker();
const subscribeToAccountSlots = (listener: () => void) => accountSlots.subscribe(listener);

function getAccountSlotKey({ request, apiCacheKey, owner }: GmsolAccountKeyParams) {
  return `${apiCacheKey}:${request}:${owner}`;
}

export function getGmsolAccountDataKey({ request, apiCacheKey, owner }: GmsolAccountKeyParams) {
  return [request, SOLANA_NETWORK_ID, apiCacheKey, owner] as const;
}

export type GmsolAccountDataResult<T> = {
  data: T | undefined;
  isLoading: boolean;
  isSyncing: boolean;
  error: Error | undefined;
  refetch: () => Promise<T | undefined>;
};

function useGmsolAccountRequest<T>({
  request,
  owner,
  fetcher,
  refreshInterval = FREQUENT_UPDATE_INTERVAL,
}: {
  request: GmsolAccountRequest;
  owner: string | undefined;
  fetcher: (read: GmsolAccountRead) => Promise<T>;
  refreshInterval?: number;
}): GmsolAccountDataResult<T> {
  const apiCacheKey = getUiApiCacheKey(SOLANA_NETWORK_ID);
  const sdk = useGmxSdk(SOLANA_NETWORK_ID);
  const key = owner && sdk ? getGmsolAccountDataKey({ request, apiCacheKey, owner }) : null;
  const slotKey = owner ? getAccountSlotKey({ request, apiCacheKey, owner }) : undefined;
  const isSyncing = useSyncExternalStore(subscribeToAccountSlots, () => accountSlots.isSyncing(slotKey));
  const refreshError = useSyncExternalStore(subscribeToAccountSlots, () => accountSlots.getError(slotKey));

  const { data, error, isLoading, freshness, refetch } = useSWRWithFreshness<T>(
    key,
    ([, , keyApiCacheKey, keyOwner]: NonNullable<typeof key>) =>
      fetcher({ sdk: sdk!, owner: keyOwner, apiCacheKey: keyApiCacheKey }),
    { refreshInterval, maxAgeMs: refreshInterval + API_STALE_MS }
  );
  const isOverdue = freshness.isStale && !error && !isSyncing;
  const overdueError = useMemo(
    () => (isOverdue ? new Error(`${request} has not refreshed within its grace period`) : undefined),
    [isOverdue, request]
  );

  return {
    data: key ? data : undefined,
    isLoading: key ? isLoading : false,
    isSyncing: Boolean(key && isSyncing),
    error: key ? error ?? refreshError ?? overdueError : undefined,
    refetch,
  };
}

function fetchPositions({ sdk, owner, apiCacheKey }: GmsolAccountRead) {
  return accountSlots.read(getAccountSlotKey({ request: "gmsolPositions", apiCacheKey, owner }), (minContextSlot) =>
    fetchGmsolPositions(sdk, owner, minContextSlot)
  );
}

function fetchOrders({ sdk, owner, apiCacheKey }: GmsolAccountRead) {
  return accountSlots.read(getAccountSlotKey({ request: "gmsolOrders", apiCacheKey, owner }), (minContextSlot) =>
    fetchGmsolOrders(sdk, owner, minContextSlot)
  );
}

export async function refreshGmsolAccountDataAfterTransaction({
  sdk,
  owner,
  slot,
}: {
  sdk: GmxApiSdk;
  owner: string;
  slot: number;
}) {
  const apiCacheKey = getUiApiCacheKey(SOLANA_NETWORK_ID);
  for (const request of ["gmsolPositions", "gmsolOrders"] as const) {
    accountSlots.requireSlot(getAccountSlotKey({ request, apiCacheKey, owner }), slot);
  }
  // SWR drops a poll that started before the refresh mutation ended, even when the tracker accepted its newer slot.
  const revalidateAfterOverlappingReads = (request: GmsolAccountRequest) => {
    void accountSlots
      .acceptsNewerSlotInFlight(getAccountSlotKey({ request, apiCacheKey, owner }))
      .then((accepted) => accepted && mutate(getGmsolAccountDataKey({ request, apiCacheKey, owner })));
  };
  await Promise.all([
    mutateSWRWithFreshness(
      getGmsolAccountDataKey({ request: "gmsolPositions", apiCacheKey, owner }),
      fetchPositions({ sdk, owner, apiCacheKey })
    ).finally(() => revalidateAfterOverlappingReads("gmsolPositions")),
    mutateSWRWithFreshness(
      getGmsolAccountDataKey({ request: "gmsolOrders", apiCacheKey, owner }),
      fetchOrders({ sdk, owner, apiCacheKey })
    ).finally(() => revalidateAfterOverlappingReads("gmsolOrders")),
  ]);
}

// `owner` is the Solana wallet from GMX's connect flow; without one nothing is requested.
export function useGmsolPositions(owner: string | undefined) {
  return useGmsolAccountRequest<ApiPositionInfo[]>({
    request: "gmsolPositions",
    owner,
    fetcher: fetchPositions,
    refreshInterval: POSITIONS_REFRESH_INTERVAL,
  });
}

export function useGmsolOrders(owner: string | undefined) {
  return useGmsolAccountRequest<ApiOrderInfo[]>({ request: "gmsolOrders", owner, fetcher: fetchOrders });
}

export function useGmsolFeeDiscount(owner: string | undefined) {
  const result = useGmsolAccountRequest<FeeDiscount>({
    request: "gmsolFeeDiscount",
    owner,
    fetcher: ({ sdk, owner }) => sdk.fetchFeeDiscount({ address: owner }),
    refreshInterval: FEE_DISCOUNT_REFRESH_INTERVAL,
  });

  return result.error ? { ...result, data: undefined } : result;
}
