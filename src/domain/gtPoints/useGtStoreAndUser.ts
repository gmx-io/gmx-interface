import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import type { GmsolStoreAndUserGtSnapshot } from "domain/gmsol/gtPoints/reads/fetchGmsolStoreAndUserGt";
import { useChainId } from "lib/chains";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { getGtStoreAndUserKey } from "./gtPointsKeys";

export function useGtStoreAndUser(ownerOverride?: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { networkId } = useChainId();
  const solanaWallet = useSolanaWalletSession();
  const isSolana = networkId === SOLANA_NETWORK_ID;
  const isActive = isSolana && enabled;
  const owner = ownerOverride ?? solanaWallet.address;

  const swr = useSWR<GmsolStoreAndUserGtSnapshot>(
    isActive ? getGtStoreAndUserKey(owner) : null,
    async () => {
      const { fetchGmsolStoreAndUserGt } = await import("domain/gmsol/gtPoints/reads/fetchGmsolStoreAndUserGt");
      return fetchGmsolStoreAndUserGt(owner);
    },
    {
      refreshInterval: FREQUENT_UPDATE_INTERVAL,
      revalidateOnFocus: false,
    }
  );

  return {
    data: isActive ? swr.data : undefined,
    isLoading: isActive && !swr.data && !swr.error,
    error: isActive ? (swr.error as Error | undefined) : undefined,
    refetch: swr.mutate,
    owner,
    isSolana,
  };
}
