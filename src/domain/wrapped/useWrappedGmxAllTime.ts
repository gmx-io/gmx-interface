import { useMemo } from "react";

import { useProtocolStatsSummary } from "domain/protocolStats/useProtocolStatsSummary";
import { getProtocolStatsCompleteTotals } from "domain/protocolStats/utils";
import { STATS_PAGE_SWR_OPTIONS } from "domain/stats/statsPage/useStatsPageChart";
import type { ProtocolStatsSummaryResponse } from "sdk/utils/stats/types";

/** GMX's all-time totals, as the Stats page's "All time" row shows them */
export type WrappedGmxAllTime = { users: number; volumeUsd: string; feesUsd: string };

/** undefined while loading, on error, or when a source is missing (the Stats page then shows a dash too) */
export function getWrappedGmxAllTime(summary: ProtocolStatsSummaryResponse | undefined): WrappedGmxAllTime | undefined {
  const totals = getProtocolStatsCompleteTotals(summary);

  if (!totals || totals.users.all === null) {
    return undefined;
  }

  return { users: totals.users.all, volumeUsd: totals.volume.total, feesUsd: totals.fees.total };
}

export function useWrappedGmxAllTime() {
  const { data } = useProtocolStatsSummary(undefined, STATS_PAGE_SWR_OPTIONS);

  return useMemo(() => getWrappedGmxAllTime(data), [data]);
}
