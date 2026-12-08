import type { IHttp } from "sdk/utils/http/types";

import { parseStatsPageChart, type StatsPageChartData, type StatsPageDataId } from "./statsPageData";

/**
 * Fetches one document of the stats API and reads it as the page's data. A document that doesn't match its format is
 * rejected like a failed request.
 */
export async function fetchStatsPageChart<Id extends StatsPageDataId>(
  api: IHttp,
  id: Id
): Promise<StatsPageChartData[Id]> {
  return parseStatsPageChart(id, await api.fetchJson<unknown>(`/v1/stats/charts/${id}`));
}
