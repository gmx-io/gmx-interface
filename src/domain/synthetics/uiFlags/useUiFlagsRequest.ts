import { useMemo } from "react";
import useSWR from "swr";

import { type ContractsChainId, isSolanaNetwork } from "config/chains";
import { useChainId } from "lib/chains";
import { getOracleKeeperFetcher } from "lib/oracleKeeperFetcher";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";

import { getUiFlagsKey } from "./arbitrumUiFlags";
import { UiFlags, confirmRelayControlFlags, persistApiFlags, readPersistedUiFlags } from "./uiFlags";

export * from "./uiFlags";

export function useUiFlagsRequest(overrideChainId?: ContractsChainId) {
  const { chainId: selectedChainId, networkId } = useChainId();
  const chainId = overrideChainId ?? selectedChainId;

  const fallbackData = useMemo(() => readPersistedUiFlags(chainId), [chainId]);

  // These are the EVM flags, Solana reads its own. The fetcher is created lazily, as creating it starts endpoint probes
  const {
    data: uiFlags,
    error,
    isLoading,
  } = useSWR<UiFlags>(
    isSolanaNetwork(networkId) ? null : getUiFlagsKey(chainId),
    async () => {
      const result = await confirmRelayControlFlags(chainId, await getOracleKeeperFetcher(chainId).fetchUiFlags());
      persistApiFlags(chainId, result);
      return result;
    },
    {
      refreshInterval: CONFIG_UPDATE_INTERVAL,
      fallbackData,
    }
  );

  // the fallback is the previous session's subset, so only a keeper response tells which flags it publishes
  const isLoaded = uiFlags !== fallbackData;

  return { uiFlags, error, isLoading, isLoaded };
}
