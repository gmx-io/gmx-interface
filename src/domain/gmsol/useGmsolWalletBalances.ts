import { useCallback, useEffect, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork, type NetworkId } from "config/chains";
import { GMSOL_TOKENS } from "config/gmsol/tokens";
import { getSolanaRpcUrl } from "config/rpc";
import { useChainId } from "lib/chains";
import { SolanaAccountSnapshotTracker, type SolanaAccountSnapshot } from "lib/solana/accountSnapshot";
import { fetchSolanaBalances, type SolanaBalances } from "lib/solana/balances";
import { retryAtRefreshCadence } from "lib/useSWRWithFreshness";

export function getSolanaBalancesKey(networkId: NetworkId, owner: string) {
  return ["solanaBalances", networkId, owner] as const;
}

const snapshots = new SolanaAccountSnapshotTracker();
type QualifiedBalances = { snapshot?: SolanaAccountSnapshot<SolanaBalances>; error?: Error };

export function useGmsolWalletBalances(owner: string | undefined, getMinimumSlot?: () => bigint) {
  const { networkId } = useChainId();
  const { mutate: mutateCache } = useSWRConfig();
  const enabled = getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId) && Boolean(owner);
  const rpcUrl = getSolanaRpcUrl();
  const hasMinimumSlot = getMinimumSlot !== undefined;
  const key = useMemo(
    () =>
      enabled && owner
        ? [...getSolanaBalancesKey(networkId, owner), ...(hasMinimumSlot ? [rpcUrl, "qualified"] : [])]
        : null,
    [enabled, networkId, owner, hasMinimumSlot, rpcUrl]
  );

  let minimumSlot = 0n;
  let slotError: Error | undefined;
  try {
    minimumSlot = getMinimumSlot?.() ?? 0n;
  } catch (error) {
    slotError = error instanceof Error ? error : new Error(String(error));
  }
  const scope = JSON.stringify([networkId, owner, rpcUrl]);
  const read = useCallback(async () => {
    if (!getMinimumSlot) return fetchSolanaBalances({ owner: owner!, tokens: GMSOL_TOKENS });
    try {
      if (rpcUrl !== getSolanaRpcUrl()) throw new Error("Solana balance RPC changed");
      return {
        snapshot: await snapshots.read({
          key: scope,
          getMinimumSlot,
          read: (readOptions) => fetchSolanaBalances({ owner: owner!, tokens: GMSOL_TOKENS, readOptions }),
        }),
      };
    } catch (error) {
      // Publish failures too: a rejected manual mutate otherwise retains usable old data.
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [owner, getMinimumSlot, rpcUrl, scope]);
  const result = useSWR<SolanaBalances | QualifiedBalances, Error>(key, read, {
    keepPreviousData: false,
    onErrorRetry: retryAtRefreshCadence,
  });
  const { mutate } = result;
  // Pending operations retain this owner/key even after a wallet switch or unmount.
  const refetch = useCallback(
    async () => (key ? mutateCache(key, read(), { revalidate: false }) : undefined),
    [key, read, mutateCache]
  );
  useEffect(() => {
    if (enabled && hasMinimumSlot) void mutate().catch(() => undefined);
  }, [enabled, scope, minimumSlot, hasMinimumSlot, mutate]);
  if (!getMinimumSlot) return { ...result, refetch, data: result.data as SolanaBalances | undefined };
  const qualified = result.data as QualifiedBalances | undefined;
  const snapshot = qualified?.snapshot;
  const error = slotError ?? result.error ?? qualified?.error;
  const current = snapshots.isCurrent(scope, snapshot, minimumSlot);
  return {
    ...result,
    refetch,
    data: current && !error ? snapshot?.data : undefined,
    error: error ?? (snapshot && !current ? new Error("Solana wallet balances are synchronizing") : undefined),
  };
}
