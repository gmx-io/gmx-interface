import { useEffect } from "react";
import useSWR from "swr";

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
  const enabled = getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId) && Boolean(owner);

  let minimumSlot = 0n;
  let slotError: Error | undefined;
  try {
    minimumSlot = getMinimumSlot?.() ?? 0n;
  } catch (error) {
    slotError = error instanceof Error ? error : new Error(String(error));
  }
  const scope = JSON.stringify([networkId, owner, getSolanaRpcUrl()]);
  const result = useSWR<SolanaBalances | QualifiedBalances, Error>(
    enabled && owner
      ? [...getSolanaBalancesKey(networkId, owner), ...(getMinimumSlot ? [getSolanaRpcUrl(), "qualified"] : [])]
      : null,
    async () => {
      if (!getMinimumSlot) return fetchSolanaBalances({ owner: owner!, tokens: GMSOL_TOKENS });
      try {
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
    },
    { keepPreviousData: false, onErrorRetry: retryAtRefreshCadence }
  );
  const { mutate } = result;
  const hasMinimumSlot = getMinimumSlot !== undefined;
  useEffect(() => {
    if (enabled && hasMinimumSlot) void mutate().catch(() => undefined);
  }, [enabled, scope, minimumSlot, hasMinimumSlot, mutate]);
  if (!getMinimumSlot) return { ...result, data: result.data as SolanaBalances | undefined };
  const qualified = result.data as QualifiedBalances | undefined;
  const snapshot = qualified?.snapshot;
  const error = slotError ?? result.error ?? qualified?.error;
  const current = snapshots.isCurrent(scope, snapshot, minimumSlot);
  return {
    ...result,
    data: current && !error ? snapshot?.data : undefined,
    error: error ?? (snapshot && !current ? new Error("Solana wallet balances are synchronizing") : undefined),
  };
}
