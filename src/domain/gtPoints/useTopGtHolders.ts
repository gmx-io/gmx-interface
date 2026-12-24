import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useChainId } from "lib/chains";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";

import type { GtHolder } from "components/GtPoints/gtPointsTypes";

import { getGtTopHoldersKey } from "./gtPointsKeys";

/**
 * Standalone reusable hook fetching the Top 1,000 Solana GT holders from SQD.
 */
export function useTopGtHolders({ enabled = true }: { enabled?: boolean } = {}) {
  const { networkId } = useChainId();
  const isSolana = networkId === SOLANA_NETWORK_ID && enabled;

  const swr = useSWR<GtHolder[]>(
    isSolana ? getGtTopHoldersKey() : null,
    async () => {
      const { fetchGmsolTopGtHolders } = await import("domain/gmsol/gtPoints/sqd/mainSqdReads");
      return fetchGmsolTopGtHolders();
    },
    {
      refreshInterval: CONFIG_UPDATE_INTERVAL,
      revalidateOnFocus: false,
    }
  );

  return {
    holders: isSolana ? swr.data : undefined,
    isLoading: isSolana && !swr.data && !swr.error,
    error: isSolana ? (swr.error as Error | undefined) : undefined,
    refetch: swr.mutate,
  };
}
