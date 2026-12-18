import useSWR from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { useChainId } from "lib/chains";

export function useSolanaGlvPriceSnapshots(mint: string | undefined, from: number, to: number) {
  const { networkId } = useChainId();
  return useSWR(
    getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId) && mint
      ? (["gmsolGlvPriceHistory", networkId, GMSOL_GRAPHQL_URL, mint, from, to] as const)
      : null,
    async ([, , , mint, from, to]) => {
      const { fetchGmsolGlvPriceSnapshots } = await import("domain/gmsol/pools/fetchGlvPriceSnapshots");
      return fetchGmsolGlvPriceSnapshots({ mint, from, to });
    },
    { keepPreviousData: false, refreshInterval: 60_000 }
  );
}
