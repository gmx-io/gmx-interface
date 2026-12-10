import { useMemo } from "react";
import useSWR from "swr";

import { getUiApiCacheKey } from "config/api";
import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import type { GmsolStakeSnapshot } from "domain/gmsol/gtPoints/reads/fetchGmsolStakeData";
import { useChainId } from "lib/chains";
import { useOracleKeeperFetcher } from "lib/oracleKeeperFetcher/useOracleKeeperFetcher";
import { CONFIG_UPDATE_INTERVAL, FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { mergeMarketsConfigValues } from "sdk/utils/markets";
import type { RawMarketConfig, RawMarketValues } from "sdk/utils/markets/types";

import { getGtStakeKey } from "./gtPointsKeys";
import { useGtStoreAndUser } from "./useGtStoreAndUser";

const STAKE_REFRESH_INTERVAL = 20_000;

export function useGtStakeData(ownerOverride?: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { networkId } = useChainId();
  const solanaWallet = useSolanaWalletSession();
  const isSolana = networkId === SOLANA_NETWORK_ID && enabled;
  const owner = ownerOverride ?? solanaWallet.address;

  const storeAndUser = useGtStoreAndUser(owner);
  const store = storeAndUser.data?.store;

  const sdk = useGmxSdk(SOLANA_NETWORK_ID);
  const apiCacheKey = getUiApiCacheKey(SOLANA_NETWORK_ID);
  const oracleFetcher = useOracleKeeperFetcher(ARBITRUM);

  const marketsConfigSwr = useSWR<RawMarketConfig[]>(
    isSolana && sdk ? ["gmsolMarketsConfig", SOLANA_NETWORK_ID, apiCacheKey] : null,
    () => sdk!.fetchMarketsConfig(),
    { refreshInterval: CONFIG_UPDATE_INTERVAL, revalidateOnFocus: false }
  );

  const marketsValuesSwr = useSWR<RawMarketValues[]>(
    isSolana && sdk ? ["gmsolMarketsValues", SOLANA_NETWORK_ID, apiCacheKey] : null,
    () => sdk!.fetchMarketsValues(),
    { refreshInterval: FREQUENT_UPDATE_INTERVAL, revalidateOnFocus: false }
  );

  const rawMarketsInfoData = useMemo(() => {
    if (!marketsConfigSwr.data || !marketsValuesSwr.data) return undefined;
    return mergeMarketsConfigValues(marketsConfigSwr.data, marketsValuesSwr.data);
  }, [marketsConfigSwr.data, marketsValuesSwr.data]);

  const swr = useSWR<GmsolStakeSnapshot>(
    isSolana && store ? getGtStakeKey(owner, rawMarketsInfoData !== undefined) : null,
    async () => {
      const { fetchGmsolStakeData } = await import("domain/gmsol/gtPoints/reads/fetchGmsolStakeData");
      return fetchGmsolStakeData({
        owner,
        storeGt: store!,
        rawMarketsInfoData,
        oracleFetcher,
      });
    },
    {
      refreshInterval: STAKE_REFRESH_INTERVAL,
      revalidateOnFocus: false,
      keepPreviousData: false,
    }
  );

  const isLoading =
    isSolana &&
    (storeAndUser.isLoading || (store !== undefined && !swr.data && !swr.error));

  return {
    data: isSolana ? swr.data : undefined,
    isLoading,
    error: isSolana ? ((swr.error as Error | undefined) ?? storeAndUser.error) : undefined,
    refetch: swr.mutate,
  };
}
