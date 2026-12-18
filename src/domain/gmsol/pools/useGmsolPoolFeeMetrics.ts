import { useMemo } from "react";

import { SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_GLVS } from "config/gmsol/glvs";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import type { PoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { useSWRWithFreshness } from "lib/useSWRWithFreshness";

import { fetchGmsolPoolFeeRates } from "./fetchPoolFeeMetrics";
import { fetchGmsolPoolPeriodApy } from "./fetchPoolPeriodApy";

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

export function useGmsolPoolPeriodFeeMetrics(period: PoolsTimeRange) {
  const result = useSWRWithFreshness(
    period === "7d" ? null : ["gmsolPoolPeriodApy", SOLANA_NETWORK_ID, GMSOL_GRAPHQL_URL, period],
    () =>
      period === "7d"
        ? Promise.resolve({})
        : fetchGmsolPoolPeriodApy({ markets, glvs, period, now: Math.floor(Date.now() / 1000) }),
    { refreshInterval: 300_000, maxAgeMs: 600_000, keepPreviousData: false }
  );
  const rates: Record<string, bigint> | undefined = result.error || result.freshness.isStale ? undefined : result.data;
  return useMemo(() => {
    const marketsTokensApyData: Record<string, bigint> = {};
    const glvApyInfoData: Record<string, bigint> = {};
    for (const mint of markets) if (rates?.[mint] !== undefined) marketsTokensApyData[mint] = rates[mint];
    for (const mint of glvs) if (rates?.[mint] !== undefined) glvApyInfoData[mint] = rates[mint];
    return { marketsTokensApyData, glvApyInfoData, isLoading: result.isLoading };
  }, [rates, result.isLoading]);
}
