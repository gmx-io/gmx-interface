import useSWR from "swr";

import { getStatsPageApiUrl } from "config/api";
import { HttpClient } from "sdk/utils/http/http";

import { fetchStatsPageCharts } from "./api";
import type { StatsPageChartId, StatsPageDocuments } from "./types";

// The documents change once a day (snapshots every 10 minutes), and the API lets clients cache them for 5 minutes.
const STATS_PAGE_REFRESH_INTERVAL = 5 * 60 * 1000;

/** The documents of one Stats tab, fetched together: a tab's cards appear when its documents have answered. */
export function useStatsPageCharts(ids: readonly StatsPageChartId[]) {
  const apiUrl = getStatsPageApiUrl();

  const { data, error, isLoading } = useSWR<StatsPageDocuments>(
    ["statsPageCharts", apiUrl, ids.join(",")],
    () => fetchStatsPageCharts(new HttpClient(apiUrl), ids),
    {
      refreshInterval: STATS_PAGE_REFRESH_INTERVAL,
      revalidateOnFocus: false,
    }
  );

  return { docs: data, error, isLoading };
}
