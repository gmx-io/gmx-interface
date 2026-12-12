import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { useChainId } from "lib/chains";
import { useSWRWithFreshness } from "lib/useSWRWithFreshness";

export function useSolanaPoolAprHistory(mint: string | undefined, isGlv: boolean, from: number, to: number) {
  const { networkId } = useChainId();
  const result = useSWRWithFreshness(
    getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId) && mint
      ? ["gmsolPoolAprHistory", networkId, GMSOL_GRAPHQL_URL, mint, isGlv, from, to]
      : null,
    async () => {
      const { fetchGmsolPoolAprHistory } = await import("domain/gmsol/pools/fetchPoolFeeMetrics");
      return fetchGmsolPoolAprHistory({ mint: mint!, isGlv, from, to });
    },
    { keepPreviousData: false, refreshInterval: 60_000, maxAgeMs: 120_000 }
  );
  return { ...result, data: !result.error && !result.freshness.isStale ? result.data : undefined };
}
