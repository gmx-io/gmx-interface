import useSWR from "swr";

import { ARBITRUM } from "config/chains";
import { useOracleKeeperFetcher } from "lib/oracleKeeperFetcher";

import { STATS_PAGE_SWR_OPTIONS, type StatsPageChartState } from "./useStatsPageChart";

/** The GMX price in USD at the end of a day (today's is the latest price). d is the day's start in UTC seconds. */
export type GmxPricePoint = { d: number; price: number };

/**
 * The GMX price per day for the last `days` days, oldest first. It comes from the oracle prices behind the trade page's
 * chart: the stats API only has the current price.
 */
export function useGmxPriceHistory(days: number) {
  const oracleKeeperFetcher = useOracleKeeperFetcher(ARBITRUM);

  const { data, error } = useSWR<GmxPricePoint[]>(
    ["statsPageGmxPriceHistory", days],
    async () => {
      const candles = await oracleKeeperFetcher.fetchOracleCandles("GMX", "1d", days);
      return candles.map(({ time, close }) => ({ d: time, price: close })).reverse();
    },
    STATS_PAGE_SWR_OPTIONS
  );

  const state: StatsPageChartState = data !== undefined ? "ready" : error ? "empty" : "loading";

  return { data, state };
}
