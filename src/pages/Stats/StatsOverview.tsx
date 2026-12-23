import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { type ReactNode, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { USD_DECIMALS } from "config/factors";
import { useProtocolStatsSummary } from "domain/protocolStats/useProtocolStatsSummary";
import { getProtocolStatsCompleteTotals } from "domain/protocolStats/utils";
import {
  addArrays,
  aggregate,
  type DailyValues,
  EMPTY_AXIS,
  type Grain,
  sliceRows,
  type StatsAxis,
  type StatsRow,
  sumOf,
} from "domain/stats/statsPage/dailySeries";
import type { StatsPageChartData, TradingSummary } from "domain/stats/statsPage/statsPageData";
import { STATS_PAGE_SWR_OPTIONS, useStatsPageChart } from "domain/stats/statsPage/useStatsPageChart";
import { type DateRange, toUtcDayEndByCalendarDate, toUtcDayStartByCalendarDate } from "lib/dates";
import { bigintToNumber } from "lib/numbers";
import { useBreakpoints } from "lib/useBreakpoints";

import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipRow, TooltipRows, TooltipTotal } from "components/Tooltip/TooltipBlocks";

import { grainOptions } from "./StatsChartCard";
import {
  ACTIVE_DOT,
  AXIS_TICK,
  BandCursor,
  BAR_RADIUS_TOP,
  barShapes,
  ChartTip,
  ChartTipRow,
  GRID_PROPS,
  LINE_CURSOR,
  partialFade,
  TOOLTIP_WRAPPER_STYLE,
} from "./StatsChartParts";
import { InfoTitle, RangeButton, Segmented, SMALL_CARD_TITLE } from "./StatsControls";
import { CardBoundary, NO_VALUE, type StatsDataState, StatsStatus } from "./statsDataState";
import { formatChange, formatCompact, formatFull, formatPeriod, pctChange, type Unit } from "./statsFormat";
import { seriesMotion, useChartMotion, useFadeIn } from "./statsMotion";
import { CHART_COLORS, defaultChartStart } from "./statsTabs";

/** The bar sizes of the Volume and Fees cards: the same D / W / M / Y buttons as the other charts. */
const OV_GRAINS: Grain[] = ["D", "W", "M", "Y"];

const OV_MARGIN = { top: 10, right: 4, bottom: 0, left: 0 };
const SPARK_MARGIN = { top: 6, right: 0, bottom: 0, left: 0 };
/**
 * Room under a sparkline's lowest day, as a share of its range: the lowest day sits a fifth of the way up, so a fall
 * doesn't look like a drop to zero.
 */
const SPARK_FLOOR = 0.25;

/** The sparkline's scale: its days' range, with SPARK_FLOOR of room below. A flat line sits in the middle. */
function sparkDomain(points: { v: number }[]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const { v } of points) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  if (!points.length) return [0, 1];
  const span = max - min || Math.abs(max) || 1;
  return [min - span * SPARK_FLOOR, max > min ? max : max + span * SPARK_FLOOR];
}
const NO_VALUES: DailyValues = new Float64Array(0);
const OV_BARS = barShapes(partialFade);

/** A period's value and running total; usd and cumUsd are USD estimates of them, shown in brackets. */
export type OvRow = StatsRow & { v: number; cum: number; usd?: number; cumUsd?: number };

function useOvRows(axis: StatsAxis, a: DailyValues, iv: Grain) {
  return useMemo(() => {
    const r = aggregate(axis, [{ key: "v", arr: a }], "flow", iv, 0) as OvRow[];
    let c = 0;
    for (const x of r) {
      c += x.v;
      x.cum = c;
    }
    return r;
  }, [axis, a, iv]);
}

/** Change against an earlier day, e.g. "1d +0.30%". */
export function Delta({ label, v }: { label: string; v: number }) {
  return (
    <span className="text-body-small flex items-center gap-4 text-typography-secondary">
      {label}
      <span className={cx("font-medium numbers", v >= 0 ? "text-green-500" : "text-red-500")}>{formatChange(v)}</span>
    </span>
  );
}

function Deltas({ a }: { a: DailyValues }) {
  const n = a.length;
  const v = a[n - 1];
  return (
    <div className="flex flex-wrap gap-x-16 gap-y-4">
      <Delta label={t({ message: "1d", comment: "Change against one day earlier" })} v={pctChange(v, a[n - 2])} />
      <Delta label={t({ message: "30d", comment: "Change against 30 days earlier" })} v={pctChange(v, a[n - 31])} />
    </div>
  );
}

export function OvCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cx("flex min-w-0 flex-col gap-8 rounded-8 bg-slate-900 p-adaptive", className)}>
      {children}
    </section>
  );
}

function OvTip({
  active,
  payload,
  grain,
  unit,
  showCum,
  barLabel,
}: {
  active?: boolean;
  payload?: { payload: OvRow }[];
  grain: Grain;
  unit: Unit;
  showCum: boolean;
  barLabel?: string;
}) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  const period = formatPeriod(r.d, grain, true);
  const value = (v: number, usd?: number) =>
    usd === undefined ? formatFull(v, unit) : `${formatFull(v, unit)} (${formatFull(usd, "usd")})`;
  return (
    <ChartTip head={r.p ? t`${period} · partial` : period}>
      <ChartTipRow label={barLabel ?? (grain === "D" ? t`Day` : t`Period`)} value={value(r.v, r.usd)} />
      {showCum ? <ChartTipRow label={t`Cumulative`} value={value(r.cum, r.cumUsd)} /> : null}
    </ChartTip>
  );
}

export function OvBarChart({
  view,
  grain,
  height,
  unit,
  animate,
  cumulative,
  barLabel,
}: {
  view: OvRow[];
  grain: Grain;
  height: number;
  unit: Unit;
  animate: boolean;
  /** Adds the running total as a line, on its own axis at the right. */
  cumulative?: boolean;
  /** The tooltip's label for a bar ("Period" when not set). */
  barLabel?: string;
}) {
  const motion = seriesMotion(animate);
  const yTick = (v: number) => formatCompact(v, unit);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={view} margin={OV_MARGIN} barCategoryGap="14%">
        <CartesianGrid {...GRID_PROPS} />
        <XAxis
          dataKey="d"
          tickFormatter={(v: number) => formatPeriod(v, grain)}
          tick={AXIS_TICK}
          axisLine={false}
          tickLine={false}
          minTickGap={30}
          tickMargin={8}
        />
        <YAxis tickFormatter={yTick} tick={AXIS_TICK} axisLine={false} tickLine={false} width={64} />
        {cumulative ? (
          <YAxis
            yAxisId="cum"
            orientation="right"
            tickFormatter={yTick}
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={64}
          />
        ) : null}
        <Tooltip
          cursor={<BandCursor count={view.length} />}
          isAnimationActive={false}
          wrapperStyle={TOOLTIP_WRAPPER_STYLE}
          content={<OvTip grain={grain} unit={unit} showCum={Boolean(cumulative)} barLabel={barLabel} />}
        />
        <Bar dataKey="v" fill={CHART_COLORS.s1} radius={BAR_RADIUS_TOP} maxBarSize={48} {...motion} {...OV_BARS} />
        {cumulative ? (
          <Line
            yAxisId="cum"
            dataKey="cum"
            type="monotone"
            stroke={CHART_COLORS.muted}
            strokeWidth={2}
            dot={false}
            activeDot={ACTIVE_DOT}
            {...motion}
          />
        ) : null}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** The headline is the trading summary's last day; the bars come from total-volume, up to its own last day. */
function VolumeHeroCard({ summary }: { summary: TradingSummary | undefined }) {
  const volume = useStatsPageChart("total-volume");
  const axis = volume.data?.axis ?? EMPTY_AXIS;
  const { isMobile } = useBreakpoints();
  const [iv, setIv] = useState<Grain>("W");
  // null = all time, like the prototype; daily bars open on the last days
  const [range, setRange] = useState<DateRange | null>(null);
  const rows = useOvRows(axis, volume.data?.series.total ?? NO_VALUES, iv);
  const from = range?.[0]
    ? Math.max(axis.start, toUtcDayStartByCalendarDate(range[0]))
    : defaultChartStart(axis.start, axis.end, iv);
  const to = range?.[1] ? Math.min(axis.end, toUtcDayEndByCalendarDate(range[1])) : axis.end;
  const [si, ei] = sliceRows(rows, iv, from, to);
  // a stable array, so the chart only re-animates when the shown data really changes
  const view = useMemo(() => rows.slice(si, ei + 1), [rows, si, ei]);
  const latestDay = summary ? formatPeriod(summary.day, "D", true) : NO_VALUE;
  const chartHeight = isMobile ? 260 : 380;
  // interval and dates fade the chart
  const motion = useChartMotion();
  const [swap, setSwap] = useState(0);
  const bump = () => setSwap((n) => n + 1);
  const fadeRef = useFadeIn<HTMLDivElement>(swap);
  return (
    <OvCard className="lg:row-span-2">
      <div className="flex flex-wrap items-start justify-between gap-12">
        <InfoTitle
          heading
          title={t`Volume`}
          note={t`The headline is the latest full UTC day (${latestDay}): perps and swaps on all chains. The bars are the same volume per UTC day, by the selected interval; the line is the running total of GMX V2 and Solana since July 2023 (right axis). The all-time total below also includes GMX V1.`}
          className={SMALL_CARD_TITLE}
        />
        <div className="flex flex-wrap items-center gap-8">
          <Segmented
            label={t`Granularity`}
            options={grainOptions(OV_GRAINS)}
            value={iv}
            onChange={(v) => {
              bump();
              setIv(v);
            }}
          />
          <RangeButton
            range={range}
            onChange={(v) => {
              bump();
              setRange(v);
            }}
          />
        </div>
      </div>
      <div className="text-h1 numbers">{summary ? formatCompact(summary.volume, "usd", 2) : NO_VALUE}</div>
      <div ref={fadeRef} className="grow">
        {volume.state === "ready" ? (
          <OvBarChart view={view} grain={iv} height={chartHeight} unit="usd" animate={motion.animate} cumulative />
        ) : (
          <StatsStatus state={volume.state} className={isMobile ? "h-[260px]" : "h-[380px]"} />
        )}
      </div>
    </OvCard>
  );
}

/**
 * A figure with its last 30 days. It shows the last day of its own document: when that is behind the latest day of the
 * section, the card says which day it is.
 */
export function StatSparkCard({
  title,
  unit,
  note,
  axis,
  values,
  state,
  latestDay,
  headlineTip,
}: {
  title: string;
  unit: Unit;
  note?: string;
  axis: StatsAxis;
  values: DailyValues;
  state: StatsDataState;
  latestDay?: number;
  /** Opens from the figure, like the open interest per network. */
  headlineTip?: ReactNode;
}) {
  const ready = state === "ready" && values.length > 0;
  const headline = ready ? formatCompact(values[values.length - 1], unit, 2) : NO_VALUE;
  const data = useMemo(() => {
    const out: { d: number; v: number }[] = [];
    for (let i = Math.max(0, axis.n - 30); i < axis.n; i++) out.push({ d: axis.days[i], v: values[i] });
    return out;
  }, [axis, values]);
  const domain = useMemo(() => sparkDomain(data), [data]);
  const behind = ready && latestDay !== undefined && axis.end < latestDay;
  const ownDay = formatPeriod(axis.end, "D", true);
  return (
    <OvCard className="overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-x-16 gap-y-8">
        <div className="flex flex-col gap-8">
          <InfoTitle heading title={title} note={note} className={SMALL_CARD_TITLE} />
          <div className="text-h2 numbers">
            {ready && headlineTip ? (
              <StandardTooltip handle={headline} content={headlineTip} variant="underline" position="bottom-start" />
            ) : (
              headline
            )}
          </div>
          {ready ? <Deltas a={values} /> : null}
          {behind ? <div className="text-body-small text-typography-secondary">{t`As of ${ownDay} (UTC)`}</div> : null}
        </div>
      </div>
      {/* the sparkline runs to the card's bottom edge and fills any extra height in the row */}
      <div className="relative -mx-16 -mb-16 mt-4 min-h-[96px] flex-1 md:-mx-20 md:-mb-20">
        <div className="absolute inset-0">
          {ready ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={SPARK_MARGIN}>
                <YAxis hide domain={domain} />
                <XAxis dataKey="d" hide />
                <Tooltip
                  cursor={LINE_CURSOR}
                  isAnimationActive={false}
                  wrapperStyle={TOOLTIP_WRAPPER_STYLE}
                  content={({ active, payload }) =>
                    active && payload?.length ? (
                      <ChartTip head={formatPeriod(payload[0].payload.d, "D", true)}>
                        <ChartTipRow label={t`Value`} value={formatFull(payload[0].payload.v, unit)} />
                      </ChartTip>
                    ) : null
                  }
                />
                {/* the fill reaches the card's bottom edge, under the room below the lowest day */}
                <Area
                  dataKey="v"
                  type="linear"
                  baseValue="dataMin"
                  stroke={CHART_COLORS.s1}
                  strokeWidth={1.6}
                  fill={CHART_COLORS.s1}
                  fillOpacity={0.12}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <StatsStatus state={state === "ready" ? "empty" : state} className="h-full overflow-hidden" />
          )}
        </div>
      </div>
    </OvCard>
  );
}

/** Open interest per network on the figure's day, as on the previous Stats page. */
function OpenInterestByNetwork({
  series,
  day,
}: {
  series: StatsPageChartData["open-interest-by-chain"]["series"];
  day: number;
}) {
  const usd = (value: number) => formatCompact(value, "usd", 2);
  return (
    <TooltipRows>
      <TooltipRow label="Arbitrum" value={usd(series.arbitrum[day])} />
      <TooltipRow label="Avalanche" value={usd(series.avalanche[day])} />
      <TooltipRow label="Solana" value={usd(series.sol[day])} />
      <TooltipTotal label={t`Total`} value={usd(series.evm[day] + series.sol[day])} />
    </TooltipRows>
  );
}

function OpenInterestCard({ latestDay }: { latestDay?: number }) {
  const { data, state } = useStatsPageChart("open-interest-by-chain");
  const values = useMemo(() => (data ? addArrays(data.axis.n, data.series.evm, data.series.sol) : NO_VALUES), [data]);
  return (
    <StatSparkCard
      title={t`Open interest`}
      unit="usd"
      note={t`End of day, last 30 days.`}
      axis={data?.axis ?? EMPTY_AXIS}
      values={values}
      state={state}
      latestDay={latestDay}
      headlineTip={data?.axis.n ? <OpenInterestByNetwork series={data.series} day={data.axis.n - 1} /> : undefined}
    />
  );
}

function TvlCard({ latestDay }: { latestDay?: number }) {
  const { data, state } = useStatsPageChart("tvl-total");
  const values = useMemo(
    () => (data ? addArrays(data.axis.n, data.series.evm, data.series.sol, data.series.stakedGmx) : NO_VALUES),
    [data]
  );
  return (
    <StatSparkCard
      title={t`TVL`}
      unit="usd"
      note={t`The GM pools on all chains plus the GMX staked on Arbitrum and Avalanche, at the day's GMX closing price. End of day, last 30 days.`}
      axis={data?.axis ?? EMPTY_AXIS}
      values={values}
      state={state}
      latestDay={latestDay}
    />
  );
}

/** The headline is the trading summary's last day; the 30-day average and the bars come from the fees document. */
function FeesHeroCard({ summary }: { summary: TradingSummary | undefined }) {
  const fees = useStatsPageChart("fees");
  const axis = fees.data?.axis ?? EMPTY_AXIS;
  const values = fees.data?.series.total ?? NO_VALUES;
  const [iv, setIv] = useState<Grain>("W");
  const fadeRef = useFadeIn<HTMLDivElement>(iv);
  const rows = useOvRows(axis, values, iv);
  const [si, ei] = sliceRows(rows, iv, defaultChartStart(axis.start, axis.end, iv), axis.end);
  const view = useMemo(() => rows.slice(si, ei + 1), [rows, si, ei]);
  const latestDay = summary ? formatPeriod(summary.day, "D", true) : NO_VALUE;
  return (
    <OvCard>
      <div className="flex flex-wrap items-start justify-between gap-12">
        <InfoTitle
          heading
          title={t`Fees`}
          note={t`The headline is the latest full day (${latestDay}); the daily average is over the last 30 days. Gross fees, funding excluded.`}
          className={SMALL_CARD_TITLE}
        />
        <Segmented label={t`Granularity`} options={grainOptions(OV_GRAINS)} value={iv} onChange={setIv} />
      </div>
      <div className="flex flex-wrap items-start gap-x-24 gap-y-8">
        <KV k={t`Latest day`} v={summary ? formatCompact(summary.fees, "usd", 2) : NO_VALUE} headline />
        <KV k={t`30d daily avg`} v={fees.data ? formatCompact(sumOf(values, 30) / 30, "usd", 2) : NO_VALUE} />
      </div>
      <div ref={fadeRef}>
        {fees.state === "ready" ? (
          <OvBarChart view={view} grain={iv} height={150} unit="usd" animate={false} />
        ) : (
          <StatsStatus state={fees.state} className="h-[150px]" />
        )}
      </div>
    </OvCard>
  );
}

/** A value with its label above it, in large type for a card's headline (like the fees of the latest day). */
function KV({ k, v, headline }: { k: string; v: string; headline?: boolean }) {
  return (
    <div className="flex flex-col">
      <span className="text-body-small text-typography-secondary">{k}</span>
      <span className={cx("numbers", headline ? "text-h2" : "text-body-large font-medium")}>{v}</span>
    </div>
  );
}

/**
 * k = label, v = value (a dash until its data is ready), sub = second value after it.
 * Each item shows its own data: one missing document leaves only its own items without a value.
 */
export type StatItem = { k: string; v: string | undefined; sub?: string };

export function StatRow({ items }: { items: StatItem[] }) {
  return (
    <div
      className={cx("grid gap-8", {
        "md:grid-cols-3": items.length === 3,
        "grid-cols-2 lg:grid-cols-4": items.length === 4,
      })}
    >
      {items.map((it) => (
        <div key={it.k} className="flex min-w-0 flex-col gap-4 rounded-8 bg-slate-900 p-adaptive">
          <div className="text-body-medium font-medium text-typography-secondary">{it.k}</div>
          <div className="flex flex-wrap items-baseline gap-x-8">
            <span className="text-h2 numbers">{it.v ?? NO_VALUE}</span>
            {it.sub && it.v !== undefined ? (
              <span className="text-body-medium text-typography-secondary numbers">{it.sub}</span>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SectionHeading({ children }: { children: ReactNode }) {
  return <h2 className="text-h3 mb-4 mt-12 text-typography-primary max-lg:mb-0 max-lg:mt-4">{children}</h2>;
}

const formatUsdTotal = (value: string) => formatCompact(bigintToNumber(BigInt(value), USD_DECIMALS), "usd", 2);

function totalsItems(users: string | undefined, volume: string | undefined, fees: string | undefined): StatItem[] {
  return [
    { k: t`Total users`, v: users },
    { k: t`Total volume`, v: volume },
    { k: t`Total fees`, v: fees },
  ];
}

/**
 * All-time totals of GMX V1 and V2 on every EVM chain and of Solana, from the GMX API's protocol summary: the stats
 * API starts with GMX V2 in July 2023. Users are wallets with any trade, swap or liquidity action, counted once per
 * network and version, as on the previous Stats page; volume is perps and swaps, without liquidity deposits and
 * withdrawals. The summary leaves a source it has no data from out of its sums, so the totals then show a dash.
 */
function TotalsRow() {
  const { data } = useProtocolStatsSummary(undefined, STATS_PAGE_SWR_OPTIONS);
  const totals = getProtocolStatsCompleteTotals(data);
  const users = totals?.users.all ?? undefined;
  return (
    <StatRow
      items={totalsItems(
        users === undefined ? undefined : formatCompact(users, "count", 2),
        totals ? formatUsdTotal(totals.volume.total) : undefined,
        totals ? formatUsdTotal(totals.fees.total) : undefined
      )}
    />
  );
}

/** The Overview's top: the latest full UTC day, then the totals. Each card loads and fails with its own documents. */
export function OverviewTop() {
  const { data: summary } = useStatsPageChart("trading-summary");
  const latestDay = summary ? formatPeriod(summary.day, "D", true) : undefined;
  return (
    <div className="flex flex-col gap-8">
      <SectionHeading>{latestDay ? <Trans>Latest day · {latestDay}</Trans> : <Trans>Latest day</Trans>}</SectionHeading>
      <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
        <CardBoundary id="volume">
          <VolumeHeroCard summary={summary} />
        </CardBoundary>
        <div className="grid gap-8 md:grid-cols-2">
          <CardBoundary id="openInterest">
            <OpenInterestCard latestDay={summary?.day} />
          </CardBoundary>
          <CardBoundary id="tvl">
            <TvlCard latestDay={summary?.day} />
          </CardBoundary>
        </div>
        <CardBoundary id="fees">
          <FeesHeroCard summary={summary} />
        </CardBoundary>
      </div>
      <SectionHeading>
        <Trans>All time</Trans>
      </SectionHeading>
      <CardBoundary id="totals">
        <TotalsRow />
      </CardBoundary>
    </div>
  );
}
