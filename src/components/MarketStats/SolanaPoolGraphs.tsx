import { msg, t, Trans } from "@lingui/macro";
import { useMemo, useState } from "react";

import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import {
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsGlvOrMarketInfo,
} from "context/PoolsDetailsContext/selectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useSolanaGlvPriceSnapshots } from "domain/solana/useSolanaGlvPriceSnapshots";
import { useSolanaPoolAprHistory } from "domain/solana/useSolanaPoolAprHistory";
import { useSolanaPoolPriceHistory } from "domain/solana/useSolanaPoolPriceHistory";
import { isGlvInfo } from "domain/synthetics/markets/glv";
import { POOLS_TIME_RANGE_OPTIONS, convertPoolsTimeRangeToPeriod } from "domain/synthetics/markets/usePoolsTimeRange";
import { useLocalizedMap } from "lib/i18n";
import { formatPercentage, formatUsd } from "lib/numbers";
import { EMPTY_ARRAY } from "lib/objects";
import { EntityType } from "sdk/codegen/subsquid";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import { PoolsTabs } from "components/PoolsTabs/PoolsTabs";
import Tabs from "components/Tabs/Tabs";

import { GraphChart } from "./MarketGraphs";
import type { MarketGraphType } from "./marketGraphUtils";

const GRAPH_LABELS = { performance: msg`Performance`, price: msg`Price`, feeApr: msg`Fee APR` };

export function SolanaPoolGraphs() {
  const selectedAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const currentPool = useSelector(selectPoolsDetailsGlvOrMarketInfo);
  const { timeRange, setTimeRange, timeRangeOptions, detailsDisplaySnapshot } = usePoolsData();
  const pool = currentPool ?? (selectedAddress ? detailsDisplaySnapshot?.glvData[selectedAddress] : undefined);
  const isGlv = isGlvInfo(pool);
  const address = isGlv ? pool.glvTokenAddress : pool?.marketTokenAddress;
  const [graphType, setGraphType] = useState<MarketGraphType>("feeApr");
  const period = convertPoolsTimeRangeToPeriod(timeRange);
  const glvPrices = useSolanaGlvPriceSnapshots(
    graphType === "price" && isGlv ? address : undefined,
    period.periodStart,
    period.periodEnd
  );
  const { gmPrices, performance } = useSolanaPoolPriceHistory({
    gmPriceMint: graphType === "price" && !isGlv ? address : undefined,
    performanceMint: graphType === "performance" ? address : undefined,
    benchmarkMarket: isGlv ? pool.marketAddresses?.[0] : address,
    isGlv,
    timeRange,
  });
  const prices = isGlv ? glvPrices : gmPrices;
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
  const query = graphType === "price" ? prices : graphType === "performance" ? performance : history;
  const performanceSnapshots = performance.freshness.isStale ? EMPTY_ARRAY : performance.data?.snapshots ?? EMPTY_ARRAY;
  const priceSnapshots = prices.data ?? EMPTY_ARRAY;
  const snapshots =
    graphType === "price" ? priceSnapshots : graphType === "performance" ? performanceSnapshots : aprSnapshots;
  const lastApr = history.data?.filter((point) => point.apr !== undefined).at(-1)?.apr;
  const annualized = !performance.error && !performance.freshness.isStale ? performance.data?.annualized : undefined;
  const gmPrice = !gmPrices.error && !gmPrices.freshness.isStale ? priceSnapshots.at(-1)?.minPrice : undefined;
  let value: string | undefined;
  if (graphType === "price") {
    if (isGlv) value = formatUsd(pool.glvToken.prices.minPrice);
    else if (gmPrice !== undefined) value = formatUsd(BigInt(gmPrice));
  } else if (graphType === "performance" && annualized !== undefined) {
    value = formatPercentage(annualized, { bps: false, signed: true });
  } else if (graphType === "feeApr" && lastApr !== undefined) {
    value = formatPercentage(lastApr, { bps: false });
  }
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
          <div>
            {graphType === "performance" && (
              <div>
                <Trans>Annualized performance</Trans>
              </div>
            )}
            <span className="text-24 numbers">{value ?? "N/A"}</span>
          </div>
          <PoolsTabs
            tabs={(timeRangeOptions ?? POOLS_TIME_RANGE_OPTIONS).map((value) => ({
              value,
              label: value === "total" ? t`Total` : value,
            }))}
            selected={timeRange}
            setSelected={setTimeRange}
          />
        </div>
        {query.error || ("freshness" in query && query.freshness.isStale) ? (
          <AlertInfo type="warning">
            <Trans>Pool history is unavailable. Please try again.</Trans>
          </AlertInfo>
        ) : query.isLoading ? (
          <div className="py-32 text-center">
            <Trans>Loading...</Trans>
          </div>
        ) : snapshots.length === 0 ? (
          <div className="py-32 text-center text-typography-secondary">
            <Trans>Not enough data</Trans>
          </div>
        ) : (
          <GraphChart
            key={`${address}:${graphType}:${timeRange}`}
            performanceSnapshots={performanceSnapshots}
            aprSnapshots={aprSnapshots}
            priceSnapshots={priceSnapshots}
            marketGraphType={graphType}
            hiddenState={undefined}
            isLoading={false}
            hasError={false}
          />
        )}
        {graphType === "price" && !isGlv && (
          <div className="text-typography-secondary">
            <Trans>GM price history uses prices implied by deposits.</Trans>
          </div>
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
