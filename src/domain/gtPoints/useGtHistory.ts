import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useChainId } from "lib/chains";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";

import type { GtHistoryAction, GtHistoryItem } from "components/GtPoints/gtPointsTypes";

import { getGtHistoryPageKey, getGtHistoryTotalsKey } from "./gtPointsKeys";

export function useGtHistoryPage({
  owner,
  page,
  pageSize = 10,
  actions,
}: {
  owner: string | undefined;
  page: number;
  pageSize?: number;
  actions: readonly GtHistoryAction[];
}) {
  const { networkId } = useChainId();
  const isSolana = networkId === SOLANA_NETWORK_ID && Boolean(owner);

  const swr = useSWR<{ items: GtHistoryItem[]; hasMore: boolean }>(
    isSolana ? getGtHistoryPageKey(owner!, page, pageSize, actions) : null,
    async () => {
      const { fetchGmsolGtHistoryPage } = await import("domain/gmsol/gtPoints/sqd/mainSqdReads");
      return fetchGmsolGtHistoryPage({
        owner: owner!,
        page,
        pageSize,
        actions,
      });
    },
    {
      refreshInterval: FREQUENT_UPDATE_INTERVAL,
      revalidateOnFocus: false,
    }
  );

  return {
    items: isSolana ? swr.data?.items : undefined,
    hasMore: isSolana ? (swr.data?.hasMore ?? false) : false,
    isLoading: isSolana && !swr.data && !swr.error,
    error: isSolana ? (swr.error as Error | undefined) : undefined,
  };
}

export function useGtHistoryTotals({
  owner,
  onChainTotalMinted,
  enabled,
}: {
  owner: string | undefined;
  onChainTotalMinted: bigint | undefined;
  enabled: boolean;
}) {
  const { networkId } = useChainId();
  const isSolana = networkId === SOLANA_NETWORK_ID && Boolean(owner) && enabled;

  const swr = useSWR<Record<GtHistoryAction, bigint>>(
    isSolana ? getGtHistoryTotalsKey(owner!, onChainTotalMinted) : null,
    async () => {
      const { fetchGmsolGtHistoryTotals } = await import("domain/gmsol/gtPoints/sqd/mainSqdReads");
      return fetchGmsolGtHistoryTotals({
        owner: owner!,
        onChainTotalMinted,
      });
    },
    {
      revalidateOnFocus: false,
    }
  );

  return {
    totals: isSolana ? swr.data : undefined,
    isLoading: isSolana && !swr.data && !swr.error,
    error: isSolana ? (swr.error as Error | undefined) : undefined,
  };
}
