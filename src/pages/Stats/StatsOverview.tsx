import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { type ReactNode, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { type DateRange, toUtcDayEndByCalendarDate, toUtcDayStartByCalendarDate } from "lib/dates";
import { useBreakpoints } from "lib/useBreakpoints";

import {
  ACTIVE_BAR,
  ACTIVE_DOT,
  AXIS_TICK,
  BandCursor,
  BAR_RADIUS_TOP,
  ChartTip,
  ChartTipRow,
  GRID_PROPS,
  LINE_CURSOR,
  PARTIAL_OPACITY,
  TOOLTIP_WRAPPER_STYLE,
} from "./StatsChartParts";
import { InfoTitle, RangeButton, Segmented, type SegOption } from "./StatsControls";
import {
  aggregate,
  CHART_COLORS,
  fmtCompact,
  fmtDate,
  fmtFull,
  type Grain,
  pctChange,
  sliceRows,
  type StatsData,
  type StatsRow,
  type Unit,
} from "./statsData";
import { NO_VALUE, StatsStatus, useStatsData, useStatsDataState } from "./statsDataState";
import { seriesMotion, useChartMotion, useFadeIn } from "./statsMotion";

function intervalOptions(): SegOption<Grain>[] {
  return [
    { id: "D", label: t({ message: "1D", comment: "Chart interval button: one bar per day" }), title: t`Daily` },
    { id: "W", label: t({ message: "7D", comment: "Chart interval button: one bar per week" }), title: t`Weekly` },
    { id: "M", label: t({ message: "1M", comment: "Chart interval button: one bar per month" }), title: t`Monthly` },
    {
      id: "Q",
      label: t({ message: "3M", comment: "Chart interval button: one bar per quarter" }),
      title: t`Quarterly`,
    },
    { id: "Y", label: t({ message: "1Y", comment: "Chart interval button: one bar per year" }), title: t`Yearly` },
  ];
}

const OV_MARGIN = { top: 10, right: 4, bottom: 0, left: 0 };
const SPARK_MARGIN = { top: 6, right: 0, bottom: 0, left: 0 };
const SPARK_DOMAIN: [string, string] = ["dataMin", "dataMax"];

/** A period's value and running total; usd and cumUsd are USD estimates of them, shown in brackets. */
export type OvRow = StatsRow & { v: number; cum: number; usd?: number; cumUsd?: number };

function useOvRows(a: Float64Array, iv: Grain, fromIdx: number) {
  const { axis } = useStatsData();
  return useMemo(() => {
    const r = aggregate(axis, [{ key: "v", label: "", color: "", arr: a }], "flow", iv, fromIdx) as OvRow[];
    let c = 0;
    for (const x of r) {
      c += x.v;
      x.cum = c;
    }
    return r;
  }, [axis, a, iv, fromIdx]);
}

/** Change against an earlier day, e.g. "1d +0.30%". Hidden until the data is ready. */
export function Delta({ label, v }: { label: string; v: number }) {
  return (
    <span className="text-body-small flex items-center gap-4 text-typography-secondary">
      {label}
      <span className={cx("font-medium numbers", v >= 0 ? "text-green-500" : "text-red-500")}>
        {v >= 0 ? "+" : "−"}
        {Math.abs(v).toFixed(2)}%
      </span>
    </span>
  );
}

function Deltas({ a }: { a: Float64Array }) {
  const { n } = useStatsData().axis;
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
  const period = fmtDate(r.d, grain, true);
  const value = (v: number, usd?: number) =>
    usd === undefined ? fmtFull(v, unit) : `${fmtFull(v, unit)} (${fmtFull(usd, "usd")})`;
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
  const yTick = (v: number) => fmtCompact(v, unit);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={view} margin={OV_MARGIN} barCategoryGap="14%">
        <CartesianGrid {...GRID_PROPS} />
        <XAxis
          dataKey="d"
          tickFormatter={(v: number) => fmtDate(v, grain)}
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
        <Bar
          dataKey="v"
          fill={CHART_COLORS.s1}
          radius={BAR_RADIUS_TOP}
          maxBarSize={48}
          {...motion}
          activeBar={ACTIVE_BAR}
        >
          {view.map((r, i) => (
            <Cell key={i} fillOpacity={r.p ? PARTIAL_OPACITY : 1} />
          ))}
        </Bar>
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

function VolumeHeroCard() {
  const dataState = useStatsDataState();
  const { axis, totals, firstIdx, lastDay } = useStatsData();
  const { isMobile } = useBreakpoints();
  const [iv, setIv] = useState<Grain>("W");
  // null = all time, like the prototype
  const [range, setRange] = useState<DateRange | null>(null);
  const fromIdx = firstIdx["total-volume"] ?? 0;
  const rows = useOvRows(totals.volume, iv, fromIdx);
  const start = axis.days[fromIdx] ?? axis.start;
  const from = range?.[0] ? Math.max(start, toUtcDayStartByCalendarDate(range[0])) : start;
  const to = range?.[1] ? Math.min(axis.end, toUtcDayEndByCalendarDate(range[1])) : axis.end;
  const [si, ei] = sliceRows(rows, iv, from, to);
  // a stable array, so the chart only re-animates when the shown data really changes
  const view = useMemo(() => rows.slice(si, ei + 1), [rows, si, ei]);
  const ready = dataState === "ready";
  const latestDay = ready && lastDay ? fmtDate(lastDay.day, "D", true) : NO_VALUE;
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
          note={t`The headline is the latest full UTC day (${latestDay}): perps and swaps on all chains. The bars are the same volume per UTC day, by the selected interval; the line is the running total since the first day (right axis).`}
          className="text-body-medium font-medium text-typography-secondary"
        />
        <div className="flex flex-wrap items-center gap-8">
          <Segmented
            label={t`Interval`}
            options={intervalOptions()}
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
      <div className="text-h1 numbers">{ready && lastDay ? fmtCompact(lastDay.volume, "usd", 2) : NO_VALUE}</div>
      <div ref={fadeRef} className="grow">
        {ready ? (
          <OvBarChart view={view} grain={iv} height={chartHeight} unit="usd" animate={motion.animate} cumulative />
        ) : (
          <StatsStatus state={dataState} className={isMobile ? "h-[260px]" : "h-[380px]"} />
        )}
      </div>
    </OvCard>
  );
}

export function StatSparkCard({
  title,
  a,
  unit,
  meta,
  note,
}: {
  title: string;
  a: Float64Array;
  unit: Unit;
  meta?: string;
  note?: string;
}) {
  const dataState = useStatsDataState();
  const { axis } = useStatsData();
  const ready = dataState === "ready";
  const data = useMemo(() => {
    const out: { d: number; v: number }[] = [];
    for (let i = Math.max(0, axis.n - 30); i < axis.n; i++) out.push({ d: axis.days[i], v: a[i] });
    return out;
  }, [axis, a]);
  return (
    <OvCard className="overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-x-16 gap-y-8">
        <div className="flex flex-col gap-8">
          <InfoTitle
            heading
            title={title}
            note={note}
            className="text-body-medium font-medium text-typography-secondary"
          />
          <div className="text-h2 numbers">{ready ? fmtCompact(a[axis.n - 1], unit, 2) : NO_VALUE}</div>
          {ready ? <Deltas a={a} /> : null}
          {meta ? <div className="text-body-small text-typography-secondary">{meta}</div> : null}
        </div>
      </div>
      {/* the sparkline runs to the card's bottom edge and fills any extra height in the row */}
      <div className="relative -mx-16 -mb-16 mt-4 min-h-[96px] flex-1 md:-mx-20 md:-mb-20">
        <div className="absolute inset-0">
          {ready ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={SPARK_MARGIN}>
                <YAxis hide domain={SPARK_DOMAIN} />
                <XAxis dataKey="d" hide />
                <Tooltip
                  cursor={LINE_CURSOR}
                  isAnimationActive={false}
                  wrapperStyle={TOOLTIP_WRAPPER_STYLE}
                  content={({ active, payload }) =>
                    active && payload?.length ? (
                      <ChartTip head={fmtDate(payload[0].payload.d, "D", true)}>
                        <ChartTipRow label={t`Value`} value={fmtFull(payload[0].payload.v, unit)} />
                      </ChartTip>
                    ) : null
                  }
                />
                <Area
                  dataKey="v"
                  type="linear"
                  stroke={CHART_COLORS.s1}
                  strokeWidth={1.6}
                  fill={CHART_COLORS.s1}
                  fillOpacity={0.12}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <StatsStatus state={dataState} className="h-full overflow-hidden" />
          )}
        </div>
      </div>
    </OvCard>
  );
}

function FeesHeroCard() {
  const dataState = useStatsDataState();
  const { axis, daily, firstIdx, lastDay } = useStatsData();
  const ready = dataState === "ready";
  const [iv, setIv] = useState<Grain>("W");
  const fadeRef = useFadeIn<HTMLDivElement>(iv);
  const rows = useOvRows(daily.fees, iv, firstIdx.fees ?? 0);
  let s30 = 0;
  for (let i = Math.max(0, axis.n - 30); i < axis.n; i++) s30 += daily.fees[i];
  const fig = (v: number) => (ready ? fmtCompact(v, "usd", 2) : NO_VALUE);
  const latestDay = ready && lastDay ? fmtDate(lastDay.day, "D", true) : NO_VALUE;
  return (
    <OvCard>
      <div className="flex flex-wrap items-start justify-between gap-12">
        <InfoTitle
          heading
          title={t`Fees`}
          note={t`The headline is the latest full day (${latestDay}); the daily average is over the last 30 days. Gross fees, funding excluded.`}
          className="text-body-medium font-medium text-typography-secondary"
        />
        <Segmented label={t`Interval`} options={intervalOptions()} value={iv} onChange={setIv} />
      </div>
      <div className="flex flex-wrap items-start gap-x-24 gap-y-8">
        <KV k={t`Latest day`} v={lastDay ? fig(lastDay.fees) : NO_VALUE} headline />
        <KV k={t`30d daily avg`} v={fig(s30 / 30)} />
      </div>
      <div ref={fadeRef}>
        {ready ? (
          <OvBarChart view={rows} grain={iv} height={150} unit="usd" animate={false} />
        ) : (
          <StatsStatus state={dataState} className="h-[150px]" />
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

/** k = label, v = value, sub = second value after it, m = small note below. Values show a dash until data is ready. */
export type StatItem = { k: string; v: string; sub?: string; m?: string };

export function StatRow({ items, twoCols }: { items: StatItem[]; twoCols?: boolean }) {
  const ready = useStatsDataState() === "ready";
  return (
    <div
      className={cx("grid gap-8", {
        "md:grid-cols-3": items.length === 3,
        "grid-cols-2 lg:grid-cols-4": items.length === 4 && !twoCols,
        "grid-cols-2": twoCols,
      })}
    >
      {items.map((it) => (
        <div key={it.k} className="flex min-w-0 flex-col gap-4 rounded-8 bg-slate-900 p-adaptive">
          <div className="text-body-medium font-medium text-typography-secondary">{it.k}</div>
          <div className="flex flex-wrap items-baseline gap-x-8">
            <span className="text-h2 numbers">{ready ? it.v : NO_VALUE}</span>
            {it.sub && ready ? (
              <span className="text-body-medium text-typography-secondary numbers">{it.sub}</span>
            ) : null}
          </div>
          {it.m ? <div className="text-body-small text-typography-secondary">{it.m}</div> : null}
        </div>
      ))}
    </div>
  );
}

export function SectionHeading({ children }: { children: ReactNode }) {
  return <h2 className="text-h3 mb-4 mt-12 text-typography-primary max-lg:mb-0 max-lg:mt-4">{children}</h2>;
}

export function OverviewTop() {
  const { totals, allTime } = useStatsData();
  return (
    <div className="flex flex-col gap-8">
      <SectionHeading>
        <Trans>Latest day</Trans>
      </SectionHeading>
      <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
        <VolumeHeroCard />
        <div className="grid gap-8 md:grid-cols-2">
          <StatSparkCard
            title={t`Open interest`}
            a={totals.openInterest}
            unit="usd"
            note={t`End of day, last 30 days.`}
          />
          <StatSparkCard
            title={t`TVL`}
            a={totals.tvl}
            unit="usd"
            note={t`The GM pools on all chains plus the GMX staked on Arbitrum and Avalanche, at the day's GMX closing price. End of day, last 30 days.`}
          />
        </div>
        <FeesHeroCard />
      </div>
      <SectionHeading>
        <Trans>All-time</Trans>
      </SectionHeading>
      <StatRow items={allTimeItems(allTime)} />
    </div>
  );
}

function allTimeItems(allTime: StatsData["allTime"]): StatItem[] {
  return [
    { k: t`Total users`, v: fmtCompact(allTime.users, "count", 2) },
    { k: t`Total volume`, v: fmtCompact(allTime.volume, "usd", 2) },
    { k: t`Total fees`, v: fmtCompact(allTime.fees, "usd", 2) },
  ];
}
