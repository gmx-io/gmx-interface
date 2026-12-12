import { afterEach, expect, it, vi } from "vitest";

import { convertPoolsTimeRangeToPeriod, POOLS_TIME_RANGE_OPTIONS } from "../usePoolsTimeRange";

afterEach(() => vi.useRealTimers());
it("advances rolling windows across midnight without changing EVM range choices", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
  const first = convertPoolsTimeRangeToPeriod("7d");
  const evm = convertPoolsTimeRangeToPeriod("30d");
  vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
  expect(convertPoolsTimeRangeToPeriod("7d").periodStart - first.periodStart).toBe(86400);
  expect(convertPoolsTimeRangeToPeriod("30d").periodStart - evm.periodStart).toBe(86400);
  expect(POOLS_TIME_RANGE_OPTIONS).toEqual(["30d", "90d", "180d", "total"]);
  expect(convertPoolsTimeRangeToPeriod("total").periodStart).toBe(0);
});
