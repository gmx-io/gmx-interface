import type { IHttp } from "sdk/utils/http/types";

import type { StatsPageChartId, StatsPageDocumentById, StatsPageDocuments } from "./types";

export function fetchStatsPageChart<Id extends StatsPageChartId>(
  api: IHttp,
  id: Id
): Promise<StatsPageDocumentById[Id]> {
  return api.fetchJson(`/v1/stats/charts/${id}`);
}

/**
 * Fetches the documents in parallel. A document that fails (or is not published yet) is left out, so its cards show
 * "No data available"; the call fails only when every document fails.
 */
export async function fetchStatsPageCharts(api: IHttp, ids: readonly StatsPageChartId[]): Promise<StatsPageDocuments> {
  const results = await Promise.allSettled(ids.map((id) => fetchStatsPageChart(api, id)));
  const docs: Partial<Record<StatsPageChartId, unknown>> = {};

  results.forEach((result, i) => {
    if (result.status === "fulfilled") {
      docs[ids[i]] = result.value;
    }
  });

  const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");

  if (failed && Object.keys(docs).length === 0) {
    throw failed.reason;
  }

  return docs as StatsPageDocuments;
}
