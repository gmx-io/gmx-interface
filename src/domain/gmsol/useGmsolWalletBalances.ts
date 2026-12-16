import useSWR from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork, type NetworkId } from "config/chains";
import { GMSOL_TOKENS } from "config/gmsol/tokens";
import { useChainId } from "lib/chains";
import { fetchSolanaWalletState } from "lib/solana/balances";
import { retryAtRefreshCadence } from "lib/useSWRWithFreshness";

export function getSolanaBalancesKey(networkId: NetworkId, owner: string) {
  return ["solanaBalances", networkId, owner] as const;
}

export function useGmsolWalletBalances(owner: string | undefined) {
  const { networkId } = useChainId();
  const enabled = getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId) && Boolean(owner);

  const result = useSWR<Awaited<ReturnType<typeof fetchSolanaWalletState>>, Error>(
    enabled && owner ? getSolanaBalancesKey(networkId, owner) : null,
    ([, , owner]: ReturnType<typeof getSolanaBalancesKey>) => fetchSolanaWalletState({ owner, tokens: GMSOL_TOKENS }),
    { keepPreviousData: false, onErrorRetry: retryAtRefreshCadence }
  );
  return { ...result, data: result.data?.balances, initializedTokenMints: result.data?.initializedTokenMints };
}
