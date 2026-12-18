import { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/macro";
import { useMemo } from "react";

import { POOLS_TIME_RANGE_OPTIONS, PoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { useLocalizedMap } from "lib/i18n";

import { PoolsTabs } from "components/PoolsTabs/PoolsTabs";

const LABEL_BY_POOLS_TIME_RANGE: Record<PoolsTimeRange, MessageDescriptor> = {
  total: msg`Total`,
  "7d": msg`Last 7d`,
  "30d": msg`Last 30d`,
  "90d": msg`Last 90d`,
  "180d": msg`Last 180d`,
};

export default function PoolsTimeRangeFilter({
  setTimeRange,
  timeRange,
  options = POOLS_TIME_RANGE_OPTIONS,
}: {
  setTimeRange: (timeRange: PoolsTimeRange) => void;
  timeRange: PoolsTimeRange;
  options?: readonly PoolsTimeRange[];
}) {
  const labelsMap = useLocalizedMap(LABEL_BY_POOLS_TIME_RANGE);

  const tabs = useMemo(
    () =>
      options.map((item) => ({
        label: labelsMap[item],
        value: item,
      })),
    [labelsMap, options]
  );

  return (
    <PoolsTabs<PoolsTimeRange>
      tabs={tabs}
      selected={timeRange}
      setSelected={setTimeRange}
      itemClassName="bg-slate-700 text-typography-secondary"
    />
  );
}
