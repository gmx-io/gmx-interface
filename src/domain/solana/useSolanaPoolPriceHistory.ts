import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import type { PoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { useChainId } from "lib/chains";
import { SECONDS_IN_DAY } from "lib/dates";
import { useSWRWithFreshness } from "lib/useSWRWithFreshness";

export function useSolanaPoolPriceHistory({
  gmPriceMint,
  performanceMint,
  benchmarkMarket,
  isGlv,
  timeRange,
}: {
  gmPriceMint?: string;
  performanceMint?: string;
  benchmarkMarket?: string;
  isGlv: boolean;
  timeRange: PoolsTimeRange;
}) {
  const { networkId } = useChainId();
  const enabled = getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId);
  const day = Math.floor(Date.now() / 1000 / SECONDS_IN_DAY) * SECONDS_IN_DAY;
  const from = timeRange === "total" ? 0 : day - Number.parseInt(timeRange, 10) * SECONDS_IN_DAY;
  const to = day + SECONDS_IN_DAY - 1;
  const options = { keepPreviousData: false, refreshInterval: 300_000, maxAgeMs: 600_000 };
  const gmPrices = useSWRWithFreshness(
    enabled && gmPriceMint
      ? (["gmsolGmPriceHistory", networkId, GMSOL_GRAPHQL_URL, gmPriceMint, from, to] as const)
      : null,
    async ([, , , mint, from, to]) => {
      const { fetchGmsolGmPriceSnapshots } = await import("domain/gmsol/pools/fetchPoolPriceHistory");
      return fetchGmsolGmPriceSnapshots({ mint, from, to });
    },
    options
  );
  const performance = useSWRWithFreshness(
    enabled && performanceMint && benchmarkMarket
      ? ([
          "gmsolPoolPerformance",
          networkId,
          GMSOL_GRAPHQL_URL,
          performanceMint,
          benchmarkMarket,
          isGlv,
          from,
          to,
        ] as const)
      : null,
    async ([, , , mint, benchmarkMarket, isGlv, from, to]) => {
      const { fetchGmsolPoolPerformance } = await import("domain/gmsol/pools/fetchPoolPriceHistory");
      return fetchGmsolPoolPerformance({ mint, benchmarkMarket, isGlv, from, to });
    },
    options
  );
  return { gmPrices, performance };
}
