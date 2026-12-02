import useSWR from "swr";

import { getStatsPageApiUrl } from "config/api";
import { HttpClient } from "sdk/utils/http/http";

import { fetchStatsPageChart } from "./api";
import type { StatsPageChartData, StatsPageDataId } from "./statsPageData";

// The documents change once a day (snapshots every 10 minutes), and the API lets clients cache them for 5 minutes.
const STATS_PAGE_REFRESH_INTERVAL = 5 * 60 * 1000;

/**
 * - "loading": the document hasn't answered yet (HttpClient gives up after 30 s).
 * - "ready": its data is there.
 * - "empty": it failed, isn't published yet or doesn't match its format.
 */
export type StatsPageChartState = "loading" | "ready" | "empty";

/**
 * One document of the Stats page, with its own request and cache entry, so a slow or failed document holds up only
 * the cards that read it. Cards that read the same document share one request. A failed refresh keeps the last good
 * data on screen. Each tab remounts its cards: a document already loaded is shown from the cache without being
 * fetched and parsed again, and the 5-minute refresh keeps it current.
 */
export function useStatsPageChart<Id extends StatsPageDataId>(id: Id) {
  const apiUrl = getStatsPageApiUrl();

  const { data, error } = useSWR<StatsPageChartData[Id]>(
    ["statsPageChart", apiUrl, id],
    () => fetchStatsPageChart(new HttpClient(apiUrl), id),
    {
      refreshInterval: STATS_PAGE_REFRESH_INTERVAL,
      revalidateOnFocus: false,
      revalidateIfStale: false,
    }
  );

  const state: StatsPageChartState = data !== undefined ? "ready" : error ? "empty" : "loading";

  return { data, state };
}
