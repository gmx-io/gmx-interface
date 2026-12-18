import useSWR from "swr";

import { getStatsPageApiUrl } from "config/api";
import { HttpClient } from "sdk/utils/http/http";

import { fetchStatsPageChart } from "./api";
import type { StatsPageChartData, StatsPageDataId } from "./statsPageData";
import { useGmxBlockTesterState } from "pages/Stats/tester/gmxBlockTester"; // rewards-tester

/**
 * How the Stats page reads its data. The documents change once a day (snapshots every 10 minutes), and the API lets
 * clients cache them for 5 minutes. A tab remounts its cards: data already loaded is shown from the cache without being
 * fetched and parsed again, and the 5-minute refresh keeps it current.
 */
export const STATS_PAGE_SWR_OPTIONS = {
  refreshInterval: 5 * 60 * 1000,
  revalidateOnFocus: false,
  revalidateIfStale: false,
};

/**
 * - "loading": the document hasn't answered yet (HttpClient gives up after 30 s).
 * - "ready": its data is there.
 * - "empty": it failed, isn't published yet or doesn't match its format.
 */
export type StatsPageChartState = "loading" | "ready" | "empty";

/**
 * One document of the Stats page, with its own request and cache entry, so a slow or failed document holds up only
 * the cards that read it. Cards that read the same document share one request. A failed refresh keeps the last good
 * data on screen.
 */
export function useStatsPageChart<Id extends StatsPageDataId>(id: Id) {
  const apiUrl = getStatsPageApiUrl();

  const { data, error } = useSWR<StatsPageChartData[Id]>(
    ["statsPageChart", apiUrl, id],
    () => fetchStatsPageChart(new HttpClient(apiUrl), id),
    STATS_PAGE_SWR_OPTIONS
  );

  const state: StatsPageChartState = data !== undefined ? "ready" : error ? "empty" : "loading";
  const testerState = useGmxBlockTesterState(id); // rewards-tester
  if (testerState) return { data: undefined, state: testerState }; // rewards-tester

  return { data, state };
}
