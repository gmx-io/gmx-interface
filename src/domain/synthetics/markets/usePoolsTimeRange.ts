import { getTimestampByDaysAgo, normalizeDateRange } from "lib/dates";
import { useLocalStorageSerializeKey } from "lib/localStorage";

export const POOLS_TIME_RANGE_OPTIONS = ["30d", "90d", "180d", "total"] as const;

export type PoolsTimeRange = (typeof POOLS_TIME_RANGE_OPTIONS)[number] | "7d";

export type Period = {
  periodStart: number;
  periodEnd: number;
};

export function usePoolsTimeRange() {
  const [timeRange, setTimeRange] = useLocalStorageSerializeKey<PoolsTimeRange>("pools-time-range", "90d");
  const isValidTimeRange = timeRange && POOLS_TIME_RANGE_OPTIONS.some((option) => option === timeRange);
  return { timeRange: isValidTimeRange ? timeRange : "90d", setTimeRange };
}

const TIME_RANGE_TO_DAYS = { "7d": 7, "30d": 30, "90d": 90, "180d": 180 } as const;

export function convertPoolsTimeRangeToPeriod(timeRange: PoolsTimeRange): Period {
  const start =
    timeRange === "total" ? new Date(0) : new Date(getTimestampByDaysAgo(TIME_RANGE_TO_DAYS[timeRange] ?? 90) * 1000);
  const [periodStart, periodEnd] = normalizeDateRange(start, new Date());
  return {
    periodStart: Math.max(periodStart, 0),
    periodEnd: Math.min(periodEnd, Date.now()),
  };
}
