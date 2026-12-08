import { useMemo } from "react";

import { SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_GLVS } from "config/gmsol/glvs";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { useSWRWithFreshness } from "lib/useSWRWithFreshness";

import { fetchGmsolPoolFeeRates } from "./fetchPoolFeeMetrics";

const markets = GMSOL_MARKETS.map((market) => market.marketTokenAddress);
const glvs = GMSOL_GLVS.map((glv) => glv.address);

export function useGmsolPoolFeeMetrics() {
  const result = useSWRWithFreshness(
    ["gmsolPoolFeeRates", SOLANA_NETWORK_ID, GMSOL_GRAPHQL_URL, markets.join(","), glvs.join(",")],
    () => fetchGmsolPoolFeeRates({ markets, glvs, now: Math.floor(Date.now() / 1000) }),
    { refreshInterval: 60_000, maxAgeMs: 120_000, keepPreviousData: false }
  );
  const current = !result.error && !result.freshness.isStale ? result.data : undefined;
  return useMemo(() => {
    const marketsTokensApyData: Record<string, bigint> = {};
    const glvApyInfoData: Record<string, bigint> = {};
    for (const mint of markets) if (current?.[mint]?.apy !== undefined) marketsTokensApyData[mint] = current[mint].apy!;
    for (const mint of glvs) if (current?.[mint]?.apy !== undefined) glvApyInfoData[mint] = current[mint].apy!;
    return { marketsTokensApyData, glvApyInfoData, rates: current, isLoading: result.isLoading, error: result.error };
  }, [current, result.isLoading, result.error]);
}
