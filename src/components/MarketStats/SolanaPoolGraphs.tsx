import { msg, t, Trans } from "@lingui/macro";
import { useMemo, useState } from "react";

import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import { selectPoolsDetailsGlvOrMarketInfo } from "context/PoolsDetailsContext/selectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useSolanaGlvPriceSnapshots } from "domain/solana/useSolanaGlvPriceSnapshots";
import { useSolanaPoolAprHistory } from "domain/solana/useSolanaPoolAprHistory";
import { isGlvInfo } from "domain/synthetics/markets/glv";
import { POOLS_TIME_RANGE_OPTIONS, convertPoolsTimeRangeToPeriod } from "domain/synthetics/markets/usePoolsTimeRange";
import { useLocalizedMap } from "lib/i18n";
import { formatPercentage, formatUsd } from "lib/numbers";
import { EMPTY_ARRAY } from "lib/objects";
import { EntityType } from "sdk/codegen/subsquid";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import { PoolsTabs } from "components/PoolsTabs/PoolsTabs";
import Tabs from "components/Tabs/Tabs";

import { GraphChart, type MarketGraphType } from "./MarketGraphs";

const GRAPH_LABELS = { performance: msg`Performance`, price: msg`Price`, feeApr: msg`Fee APR` };

export function SolanaPoolGraphs() {
  const pool = useSelector(selectPoolsDetailsGlvOrMarketInfo);
  const isGlv = isGlvInfo(pool);
  const address = isGlv ? pool.glvTokenAddress : pool?.marketTokenAddress;
  const { timeRange, setTimeRange, timeRangeOptions } = usePoolsData();
  const [graphType, setGraphType] = useState<MarketGraphType>("feeApr");
  const period = convertPoolsTimeRangeToPeriod(timeRange);
  const prices = useSolanaGlvPriceSnapshots(
    graphType === "price" && isGlv ? address : undefined,
    period.periodStart,
    period.periodEnd
  );
  const history = useSolanaPoolAprHistory(
    graphType === "feeApr" ? address : undefined,
    isGlv,
    period.periodStart,
    period.periodEnd
  );
  const aprSnapshots = useMemo(
    () =>
      (history.data ?? []).flatMap((point) =>
        point.apr === undefined
          ? []
          : [
              {
                address: address!,
                id: `${address}:${point.snapshotTimestamp}`,
                entityType: isGlv ? EntityType.Glv : EntityType.Market,
                snapshotTimestamp: point.snapshotTimestamp,
                // SQD's APR already includes pool borrowing fees. Do not add them a second time.
                aprByFee: point.apr.toString(),
                aprByBorrowingFee: "0",
              },
            ]
      ),
    [history.data, address, isGlv]
  );
  const query = graphType === "price" ? prices : history;
  const unsupported = graphType === "performance" || (graphType === "price" && !isGlv);
  const lastApr = history.data?.filter((point) => point.apr !== undefined).at(-1)?.apr;
  const value =
    graphType === "price" && isGlv
      ? formatUsd(pool.glvToken.prices.minPrice)
      : graphType === "feeApr" && lastApr !== undefined
        ? formatPercentage(lastApr, { bps: false })
        : "N/A";
  const labels = useLocalizedMap(GRAPH_LABELS);
  const tabs = useMemo(
    () => [
      { value: "performance" as const, label: labels.performance },
      { value: "price" as const, label: labels.price },
      { value: "feeApr" as const, label: labels.feeApr },
    ],
    [labels]
  );
  return (
    <div className="flex flex-col rounded-8 bg-slate-900">
      <Tabs type="block" options={tabs} selectedValue={graphType} onChange={setGraphType} />
      <div className="flex flex-col gap-16 p-20">
        <div className="flex flex-wrap items-center justify-between gap-16">
          <span className="text-24 numbers">{value}</span>
          <PoolsTabs
            tabs={(timeRangeOptions ?? POOLS_TIME_RANGE_OPTIONS).map((value) => ({
              value,
              label: value === "total" ? t`Total` : value,
            }))}
            selected={timeRange}
            setSelected={setTimeRange}
          />
        </div>
        {unsupported ? (
          <div className="py-32 text-center text-typography-secondary">
            <Trans>Additional historical pool metrics are unavailable.</Trans>
          </div>
        ) : query.error || ("freshness" in query && query.freshness.isStale) ? (
          <AlertInfo type="warning">
            <Trans>Pool history is unavailable. Please try again.</Trans>
          </AlertInfo>
        ) : query.isLoading ? (
          <div className="py-32 text-center">
            <Trans>Loading...</Trans>
          </div>
        ) : (graphType === "feeApr" ? aprSnapshots.length === 0 : !prices.data?.length) ? (
          <div className="py-32 text-center text-typography-secondary">
            <Trans>Not enough data</Trans>
          </div>
        ) : (
          <GraphChart
            key={`${address}:${graphType}:${timeRange}`}
            performanceSnapshots={EMPTY_ARRAY}
            aprSnapshots={aprSnapshots}
            priceSnapshots={prices.data ?? EMPTY_ARRAY}
            marketGraphType={graphType}
            isChartHidden={false}
          />
        )}
        {graphType === "feeApr" && (
          <div className="text-typography-secondary">
            <Trans>Each point is a rolling 7-day Fee APR. The date range selects historical points.</Trans>
          </div>
        )}
      </div>
    </div>
  );
}
