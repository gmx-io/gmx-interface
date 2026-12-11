import { MessageDescriptor } from "@lingui/core";
import { msg, t, Trans } from "@lingui/macro";
import cx from "classnames";
import { format } from "date-fns/format";
import { ReactNode, useMemo, useState } from "react";
import Skeleton from "react-loading-skeleton";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { USD_DECIMALS } from "config/factors";
import { GlvOrMarketInfo, MarketTokensAPRData, useMarketTokensData } from "domain/synthetics/markets";
import { isGlvInfo } from "domain/synthetics/markets/glv";
import { useAprSnapshots } from "domain/synthetics/markets/useGmGlvAprSnapshots";
import { useGmMarketsApy } from "domain/synthetics/markets/useGmMarketsApy";
import { usePerformanceAnnualized } from "domain/synthetics/markets/usePerformanceAnnualized";
import { PerformanceSnapshot, usePerformanceSnapshots } from "domain/synthetics/markets/usePerformanceSnapshots";
import { POOLS_TIME_RANGE_OPTIONS, convertPoolsTimeRangeToPeriod } from "domain/synthetics/markets/usePoolsTimeRange";
import { PoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { usePriceSnapshots } from "domain/synthetics/markets/usePriceSnapshots";
import { getIsPoolTokenPriceInvalid } from "domain/synthetics/markets/utils";
import { getMidPrice } from "domain/synthetics/tokens";
import { useChainId } from "lib/chains";
import { useLocalizedMap } from "lib/i18n";
import {
  bigintToNumber,
  formatPercentage,
  formatUsdPriceParts,
  NumberPart,
  parseValue,
  PRECISION_DECIMALS,
} from "lib/numbers";
import { EMPTY_ARRAY, getByKey } from "lib/objects";
import { usePoolsIsMobilePage } from "pages/Pools/usePoolsIsMobilePage";
import { AprSnapshot, Price as PriceSnapshot } from "sdk/codegen/subsquid";

import Loader from "components/Loader/Loader";
import { NumericText } from "components/NumericValue/NumericValue";
import Tabs from "components/Tabs/Tabs";

import { formatPriceGraphYAxisTick, getMarketGraphState, getPriceGraphYAxisDomain } from "./marketGraphUtils";
import type { MarketGraphYAxisDomain } from "./marketGraphUtils";
import { FeeApyLabel } from "../GmList/FeeApyLabel";
import { PerformanceLabel } from "../GmList/PerformanceLabel";
import { PoolsTabs } from "../PoolsTabs/PoolsTabs";

import "react-loading-skeleton/dist/skeleton.css";

const MARKET_GRAPHS_TYPES = ["performance", "price", "feeApr"] as const;

export type MarketGraphType = (typeof MARKET_GRAPHS_TYPES)[number];

const MARKET_GRAPHS_TABS_LABELS: Record<MarketGraphType, MessageDescriptor> = {
  performance: msg`Performance`,
  price: msg`Price`,
  feeApr: msg`Fee APR`,
};

const getGraphValue = ({
  marketGraphType,
  glvOrMarketInfo,
  performance,
  marketsTokensApyData,
  glvApyInfoData,
  tokenPrice,
}: {
  marketGraphType: MarketGraphType;
  glvOrMarketInfo: GlvOrMarketInfo;
  performance: Record<string, bigint>;
  marketsTokensApyData: MarketTokensAPRData | undefined;
  glvApyInfoData: MarketTokensAPRData | undefined;
  tokenPrice: bigint | undefined;
}) => {
  const isGlv = isGlvInfo(glvOrMarketInfo);
  const address = isGlv ? glvOrMarketInfo.glvTokenAddress : glvOrMarketInfo.marketTokenAddress;
  const apy = isGlv
    ? getByKey(glvApyInfoData, glvOrMarketInfo.glvTokenAddress)
    : getByKey(marketsTokensApyData, glvOrMarketInfo.marketTokenAddress);
  const marketPerformance = performance[address];
  const valuesMap: Record<MarketGraphType, string | NumberPart[] | undefined> = {
    performance: marketPerformance
      ? formatPercentage(marketPerformance, { bps: false, signed: true, showPlus: false })
      : undefined,
    price: tokenPrice ? formatUsdPriceParts(tokenPrice) : undefined,
    feeApr: apy ? formatPercentage(apy, { bps: false }) : undefined,
  };

  return valuesMap[marketGraphType];
};

export function MarketGraphs({
  glvOrMarketInfo,
  timeRange,
  setTimeRange,
}: {
  glvOrMarketInfo: GlvOrMarketInfo;
  timeRange: PoolsTimeRange;
  setTimeRange: (timeRange: PoolsTimeRange) => void;
}) {
  const [marketGraphType, setMarketGraphType] = useState<MarketGraphType>(MARKET_GRAPHS_TYPES[0]);

  const isGlv = isGlvInfo(glvOrMarketInfo);
  const address = isGlv ? glvOrMarketInfo.glvTokenAddress : glvOrMarketInfo.marketTokenAddress;

  const { chainId, srcChainId } = useChainId();

  const {
    marketsTokensApyData,
    glvApyInfoData,
    error: apyError,
  } = useGmMarketsApy(chainId, srcChainId, { period: timeRange });

  const { marketTokensData, error: marketTokensError } = useMarketTokensData(chainId, srcChainId, {
    isDeposit: true,
    withGlv: false,
    enabled: !isGlv,
  });

  const { performance, isLoading: isPerformanceLoading } = usePerformanceAnnualized({
    chainId,
    period: timeRange,
    address,
  });

  const performanceRequest = usePerformanceSnapshots({
    chainId,
    period: timeRange,
    address,
  });

  const priceRequest = usePriceSnapshots({
    chainId,
    period: convertPoolsTimeRangeToPeriod(timeRange),
    marketOrGlvTokenAddress: address,
  });

  const aprRequest = useAprSnapshots({
    chainId,
    period: convertPoolsTimeRangeToPeriod(timeRange),
    tokenAddresses: [address],
  });

  const aprSnapshotsByAddress = aprRequest.aprSnapshots?.[address] ?? EMPTY_ARRAY;

  const marketToken = isGlv ? glvOrMarketInfo.glvToken : getByKey(marketTokensData, address);
  // wait for the token too, otherwise an invalid-price pool flashes its broken values while loading
  const isMarketTokenLoading = !isGlv && marketTokensData === undefined && !marketTokensError;
  const isGraphHidden =
    !isMarketTokenLoading && (marketToken === undefined || getIsPoolTokenPriceInvalid(glvOrMarketInfo, marketToken));

  const isApyLoading = (isGlv ? glvApyInfoData : marketsTokensApyData) === undefined && apyError === undefined;

  const isValueLoadingByType: Record<MarketGraphType, boolean> = {
    performance: isPerformanceLoading,
    price: isMarketTokenLoading,
    feeApr: isApyLoading,
  };

  const chartRequest = { performance: performanceRequest, price: priceRequest, feeApr: aprRequest }[marketGraphType];

  const isMobile = usePoolsIsMobilePage();

  const timeRangeTabs = useMemo(
    () =>
      POOLS_TIME_RANGE_OPTIONS.map((timeRange) => ({
        label: timeRange === "total" ? t`Total` : timeRange,
        value: timeRange,
      })),
    []
  );

  const graphTitleLabelMap = {
    performance: <PerformanceLabel short={false} variant="iconStroke" />,
    price: t`Current price`,
    feeApr: <FeeApyLabel variant="iconStroke" />,
  };

  const poolsTabs = (
    <PoolsTabs<PoolsTimeRange>
      tabs={timeRangeTabs}
      selected={timeRange}
      setSelected={setTimeRange}
      className={isMobile ? "w-full gap-4" : undefined}
      itemClassName={isMobile ? "text-center grow" : undefined}
    />
  );

  const marketGraphsTabsLabelMap = useLocalizedMap(MARKET_GRAPHS_TABS_LABELS);

  const marketGraphsTabs = useMemo(
    () =>
      MARKET_GRAPHS_TYPES.map((type) => ({
        label: marketGraphsTabsLabelMap[type],
        value: type,
      })),
    [marketGraphsTabsLabelMap]
  );

  return (
    <div className="flex flex-col rounded-8 bg-slate-900">
      <Tabs<MarketGraphType>
        type="block"
        options={marketGraphsTabs}
        selectedValue={marketGraphType}
        onChange={setMarketGraphType}
      />
      <div className="flex p-20">
        <div className="flex grow flex-col gap-20">
          <div className={cx("grid", { "grid-cols-1": isMobile, "grid-cols-2": !isMobile })}>
            <GraphValue
              value={
                isGraphHidden
                  ? undefined
                  : getGraphValue({
                      marketGraphType,
                      glvOrMarketInfo,
                      performance,
                      glvApyInfoData,
                      marketsTokensApyData,
                      tokenPrice: marketToken?.prices.minPrice,
                    })
              }
              isLoading={!isGraphHidden && (isMarketTokenLoading || isValueLoadingByType[marketGraphType])}
              label={graphTitleLabelMap[marketGraphType]}
              valueClassName={cx("normal-nums", {
                "text-green-300": !isGraphHidden && marketGraphType === "performance" && performance[address] > 0n,
              })}
            />
            {!isMobile ? <div className="ml-auto">{poolsTabs}</div> : null}
          </div>
          <GraphChart
            performanceSnapshots={performanceRequest.performanceSnapshots[address] ?? EMPTY_ARRAY}
            priceSnapshots={priceRequest.priceSnapshots}
            marketGraphType={marketGraphType}
            aprSnapshots={aprSnapshotsByAddress}
            hiddenState={isGraphHidden ? (marketToken ? "empty" : "error") : undefined}
            isLoading={isMarketTokenLoading || chartRequest.isLoading}
            hasError={Boolean(chartRequest.error)}
          />
        </div>
      </div>
      {isMobile ? (
        <div className="flex justify-center border-t-1/2 border-t-slate-600 px-16 py-12">{poolsTabs}</div>
      ) : null}
    </div>
  );
}

const ACTIVE_DOT_PROPS = {
  r: 4,
  strokeWidth: 2,
  stroke: "var(--color-blue-300)",
  fill: "var(--color-slate-900)",
};

const DOT_PROPS = {
  r: 0,
};

const GRAPH_MARGIN = { top: 5, right: 16, bottom: 0, left: 0 };

type GraphData = {
  value: number;
  snapshotTimestamp: Date;
};

const formatPerformanceBps = (performance: number): string => {
  return Number((performance * 100).toFixed(2)) + "%";
};

const formatPriceTooltipValue = (value: number): NumberPart[] | undefined => {
  return formatUsdPriceParts(parseValue(value.toFixed(USD_DECIMALS), USD_DECIMALS) ?? 0n);
};

const valueFormatter = (marketGraphType: MarketGraphType) => (value: number) => {
  if (value === 0) {
    return "0";
  }

  const valueMap: Record<MarketGraphType, string | NumberPart[] | undefined> = {
    performance: formatPerformanceBps(value),
    price: formatPriceTooltipValue(value),
    feeApr: `${Number(value.toFixed(2))}%`,
  };

  return valueMap[marketGraphType];
};

const axisValueFormatter =
  (marketGraphType: MarketGraphType, yAxisDomain?: MarketGraphYAxisDomain) => (value: number) => {
    if (value === 0) {
      return "0";
    }

    const valueMap: Record<MarketGraphType, string> = {
      performance: formatPerformanceBps(value),
      price: formatPriceGraphYAxisTick(value, yAxisDomain),
      feeApr: `${Number(value.toFixed(2))}%`,
    };

    return valueMap[marketGraphType];
  };

const CHART_CURSOR_PROPS = {
  stroke: "var(--color-slate-500)",
  strokeWidth: 1,
  strokeDasharray: "2 2",
};

const AXIS_TICK_PROPS = { fill: "var(--color-slate-100)", fontSize: 12, fontWeight: 500 };
const Y_AXIS_WIDTH = 56;

const GraphChart = ({
  performanceSnapshots,
  priceSnapshots,
  marketGraphType,
  aprSnapshots,
  hiddenState,
  isLoading,
  hasError,
}: {
  performanceSnapshots: PerformanceSnapshot[];
  priceSnapshots: PriceSnapshot[];
  marketGraphType: MarketGraphType;
  aprSnapshots: AprSnapshot[];
  hiddenState: "empty" | "error" | undefined;
  isLoading: boolean;
  hasError: boolean;
}) => {
  const performanceData = useMemo(
    () =>
      performanceSnapshots.map((snapshot) => ({
        snapshotTimestamp: new Date(snapshot.snapshotTimestamp * 1000),
        value: bigintToNumber(snapshot.performance, PRECISION_DECIMALS),
      })),
    [performanceSnapshots]
  );

  const priceData = useMemo(
    () =>
      priceSnapshots
        .map((snapshot) => ({
          snapshotTimestamp: new Date((snapshot.snapshotTimestamp ?? 0) * 1000),
          value: bigintToNumber(
            getMidPrice({
              minPrice: BigInt(snapshot.minPrice),
              maxPrice: BigInt(snapshot.maxPrice),
            }),
            USD_DECIMALS
          ),
        }))
        .filter((item) => Number.isFinite(item.value) && item.value > 0),
    [priceSnapshots]
  );

  const apyData = useMemo(
    () =>
      aprSnapshots.map((snapshot) => ({
        snapshotTimestamp: new Date(snapshot.snapshotTimestamp * 1000),
        value: bigintToNumber(BigInt(snapshot.aprByFee) + BigInt(snapshot.aprByBorrowingFee), 28),
      })),
    [aprSnapshots]
  );

  const formatValue = useMemo(() => valueFormatter(marketGraphType), [marketGraphType]);

  const isMobile = usePoolsIsMobilePage();

  const dataMap: Record<MarketGraphType, GraphData[]> = {
    performance: performanceData,
    price: priceData,
    feeApr: apyData,
  };
  const data = dataMap[marketGraphType];

  const yAxisDomain = useMemo(
    () => (marketGraphType === "price" ? getPriceGraphYAxisDomain(data) : undefined),
    [data, marketGraphType]
  );
  const formatAxisValue = useMemo(
    () => axisValueFormatter(marketGraphType, yAxisDomain),
    [marketGraphType, yAxisDomain]
  );

  const state = getMarketGraphState({ hiddenState, isLoading, hasError, points: data.length });

  if (state !== "ready") {
    return (
      <div className={cx("flex items-center justify-center", { "h-[260px]": isMobile, "h-[300px]": !isMobile })}>
        {state === "loading" ? (
          <Loader />
        ) : (
          <p className="text-body-medium text-typography-secondary">
            {state === "error" ? <Trans>Unable to load chart data</Trans> : <Trans>Not enough data yet</Trans>}
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      <ResponsiveContainer height={isMobile ? 260 : 300} width="100%">
        {/* @ts-expect-error */}
        <AreaChart data={data} margin={GRAPH_MARGIN} key={marketGraphType} overflow="visible">
          <defs>
            <linearGradient id="market-graph-gradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="-45%" stopColor="var(--color-blue-300)" stopOpacity={0.5} />
              <stop offset="100%" stopColor="var(--color-blue-300)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="5 3" strokeWidth={0.5} stroke="var(--color-slate-600)" />

          <Tooltip cursor={CHART_CURSOR_PROPS} content={<GraphTooltip formatValue={formatValue} />} />
          <Area
            key={marketGraphType}
            type="linear"
            dataKey="value"
            stroke="var(--color-blue-300)"
            fill="url(#market-graph-gradient)"
            strokeWidth={2}
            dot={DOT_PROPS}
            activeDot={ACTIVE_DOT_PROPS}
            animationEasing="ease-in-out"
            animationDuration={750}
            animateNewValues={true}
            baseValue="dataMin"
          />
          <XAxis
            dataKey="snapshotTimestamp"
            tickFormatter={(value) => format(value, "dd/MM")}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK_PROPS}
            minTickGap={isMobile ? 16 : 32}
            interval="equidistantPreserveStart"
            tickMargin={8}
          />
          <YAxis
            dataKey="value"
            domain={yAxisDomain}
            tickFormatter={formatAxisValue}
            tickLine={false}
            axisLine={false}
            tick={AXIS_TICK_PROPS}
            width={Y_AXIS_WIDTH}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

const GraphTooltip = ({ active, payload, formatValue }: any) => {
  if (active && payload && payload.length) {
    const item = payload[0].payload as GraphData;

    return (
      <div
        className={`backdrop-blur-100 text-body-small flex flex-col rounded-4 bg-[rgba(160,163,196,0.1)] bg-slate-800
      px-12 py-8 mix-blend-overlay shadow-lg`}
      >
        <span className=" text-typography-secondary">{format(item.snapshotTimestamp.getTime(), "MMMM dd, yyyy")}</span>
        <NumericText text={formatValue(item.value)} className="numbers" />
      </div>
    );
  }

  return null;
};

const GraphValue = ({
  value,
  isLoading,
  label,
  valueClassName,
}: {
  value: string | NumberPart[] | undefined;
  isLoading: boolean;
  label: ReactNode;
  valueClassName?: string;
}) => {
  return (
    <div className="flex items-center gap-8">
      {isLoading ? (
        <span className="text-h2">
          <Skeleton width={80} baseColor="#B4BBFF1A" highlightColor="#B4BBFF1A" inline />
        </span>
      ) : (
        <NumericText text={value ?? "N/A"} className={cx("text-h2", valueClassName)} />
      )}
      <span className="text-body-small text-typography-secondary">{label}</span>
    </div>
  );
};
