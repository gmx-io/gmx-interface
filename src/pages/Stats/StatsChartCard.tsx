import { plural, t, Trans } from "@lingui/macro";
import cx from "classnames";
import { Fragment, useMemo, useState } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  aggregate,
  bucketEnd,
  EMPTY_AXIS,
  type Grain,
  sliceRows,
  type StatsRow,
} from "domain/stats/statsPage/dailySeries";
import { useStatsPageChart } from "domain/stats/statsPage/useStatsPageChart";
import {
  type DateRange,
  toCalendarDateByUtcDay,
  toUtcDayEndByCalendarDate,
  toUtcDayStartByCalendarDate,
} from "lib/dates";

import { Table, TableTd, TableTh, TableTheadTr, TableTr } from "components/Table/Table";

import {
  ACTIVE_DOT,
  AXIS_TICK,
  BandCursor,
  BAR_RADIUS_ALL,
  BAR_RADIUS_TOP,
  BAR_RADIUS_TOP_THIN,
  barShapes,
  CHART_MARGIN,
  ChartTip,
  ChartTipRow,
  GRID_PROPS,
  LINE_CURSOR,
  PanelLabel,
  PARTIAL_OPACITY,
  SHORTENED_OPACITY,
  stackShapes,
  TOOLTIP_WRAPPER_STYLE,
} from "./StatsChartParts";
import {
  CARD_TITLE,
  InfoTitle,
  LegendChip,
  RangeButton,
  Segmented,
  SegToggle,
  SelectDropdown,
  TbdBadge,
  TextButton,
  type SegOption,
} from "./StatsControls";
import { NO_VALUE, type StatsDataState, StatsStatus } from "./statsDataState";
import { formatCompact, formatFull, formatPeriod, formatShare, type Unit } from "./statsFormat";
import { MAX_ANIMATED_BARS, seriesMotion, useChartMotion, useFadeIn } from "./statsMotion";
import { StatsRangeSelector } from "./StatsRangeSelector";
import {
  ALL_KEY,
  CHART_COLORS,
  type ChartCardConfig,
  type ChartType,
  COUNT_KEY,
  defaultChartStart,
  OTHER_KEY,
  overlapsSpike,
  pickTopSeries,
  spikeScale,
  type StatsSeries,
  topSeriesRow,
  topSlices,
} from "./statsTabs";

type Domain = [number | string, number | string];
const DOMAIN_PCT: Domain = [0, 100];
const DOMAIN_AUTO: Domain = ["auto", "auto"];
const DOMAIN_FROM_ZERO: Domain = [0, "auto"];

function typeLabel(type: ChartType) {
  switch (type) {
    case "stackedBar":
      return t`Stacked bar`;
    case "bar":
      return t`Bar`;
    case "line":
      return t`Line`;
    case "area":
      return t`Area`;
    case "pct":
      return t`% share`;
    case "barCum":
      return t`Bar + cumulative line`;
    default:
      return t`Net flow bars + total line`;
  }
}

export function grainOptions(grains: Grain[]): SegOption<Grain>[] {
  const all: SegOption<Grain>[] = [
    { id: "D", label: t({ message: "D", comment: "Chart granularity button: one bar per day" }), title: t`Day` },
    { id: "W", label: t({ message: "W", comment: "Chart granularity button: one bar per week" }), title: t`Week` },
    { id: "M", label: t({ message: "M", comment: "Chart granularity button: one bar per month" }), title: t`Month` },
    { id: "Y", label: t({ message: "Y", comment: "Chart granularity button: one bar per year" }), title: t`Year` },
  ];
  return all.map((o) => ({ ...o, disabled: !grains.includes(o.id) }));
}

type ViewRow = StatsRow & { cum?: number };

const num = (r: ViewRow, k: string) => (r[k] as number) ?? 0;
/** A row's real value: a shortened spike row keeps it under `<key>Real`. */
const real = (r: ViewRow, k: string) => (r[k + "Real"] as number | undefined) ?? num(r, k);

/** A period's largest series with a value, by size (TopSeries). */
const byValue = (r: ViewRow, series: StatsSeries[]) =>
  series.filter((s) => num(r, s.key) > 0).sort((a, b) => num(r, b.key) - num(r, a.key));

/** "3 other codes": a period's codes outside the largest ones (TopSeries). */
const otherCodes = (n: number) => plural(n, { one: "# other code", other: "# other codes" });

/** The series drawn below the axis (cfg.mirror), or null. The % share view keeps every series above it. */
function mirroredKeys(cfg: ChartCardConfig, type: ChartType) {
  return cfg.mirror?.length && type !== "pct" ? new Set(cfg.mirror) : null;
}

/** Round ticks for a chart drawn on both sides of the axis: two steps above it and two below, covering ±max. */
function mirrorTicks(max: number) {
  const raw = max / 2;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  return [-2 * step, -step, 0, step, 2 * step];
}

/** The card's variant switch: buttons, or a dropdown when the card asks for one (GLV vaults). */
function VariantPicker({
  dropdown,
  ...props
}: {
  dropdown?: boolean;
  label: string;
  options: { id: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return dropdown ? <SelectDropdown {...props} /> : <Segmented {...props} />;
}

const NO_SERIES: StatsSeries[] = [];

export function StatsChartCard({ cfg }: { cfg: ChartCardConfig }) {
  const { data, state } = useStatsPageChart(cfg.doc);
  const selection = useMemo(() => (data === undefined ? undefined : cfg.select(data)), [cfg, data]);
  const axis = selection?.axis ?? EMPTY_AXIS;
  const variants = selection?.variants;
  const grains = cfg.grains || ["D", "W", "M", "Y"];
  const [grain, setGrain] = useState<Grain>(cfg.defaultGrain ?? (grains.includes("W") ? "W" : grains[0]));
  const [type, setType] = useState<ChartType>(cfg.types[0]);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [range, setRange] = useState<DateRange | null>(null);
  const [table, setTable] = useState(false);
  const [variant, setVariant] = useState<string | null>(null);
  // Type, legend and variant clicks ease the chart; interval, dates and the table view fade it (see statsMotion.ts).
  const motion = useChartMotion();
  const [swap, setSwap] = useState(0);
  const bump = () => setSwap((n) => n + 1);
  const fadeRef = useFadeIn<HTMLDivElement>(swap);

  // the variants come from the data (GLV vaults), so a picked variant can be gone after a reload: show the first one
  const src = variants ? variants.find((v) => v.id === variant) ?? variants[0] : undefined;
  const sourceSeries: StatsSeries[] = src ? src.series : selection?.series ?? NO_SERIES;
  const fromIdx = src?.fromIdx ?? 0;
  const rowsByGrain = src?.rowsByGrain ?? selection?.rowsByGrain;
  const top = src?.top;

  const rows = useMemo(() => {
    const r: ViewRow[] = rowsByGrain?.[grain] ?? aggregate(axis, sourceSeries, cfg.kind, grain, fromIdx);
    if (!cfg.cumulative) return r;
    let cum = 0;
    return r.map((x) => {
      cum += sourceSeries.reduce((a, s) => a + num(x, s.key), 0);
      return { ...x, cum };
    });
  }, [axis, sourceSeries, grain, fromIdx, cfg.kind, cfg.cumulative, rowsByGrain]);

  // The date range holds calendar dates (the picker's UTC days); rows are keyed by UTC seconds. Without one, a daily
  // chart opens on its last days.
  const firstTs = axis.days[fromIdx] ?? axis.start;
  const from = range?.[0]
    ? Math.max(firstTs, toUtcDayStartByCalendarDate(range[0]))
    : defaultChartStart(firstTs, axis.end, grain);
  const to = range?.[1] ? Math.min(axis.end, toUtcDayEndByCalendarDate(range[1])) : axis.end;
  const [si, ei] = sliceRows(rows, grain, from, to);

  // with too many series to draw (referral codes), the largest of the shown periods; the rest is added up in each row
  const series = useMemo(
    () => (top ? pickTopSeries(top, rows[si].d, bucketEnd(rows[ei].d, grain)) : sourceSeries),
    [top, rows, si, ei, grain, sourceSeries]
  );
  // a document without any series (no GLV vault yet) has nothing to draw; shown periods without any code are zeros
  const isEmpty = top ? !top.labels.size : !series.length;
  const dataState: StatsDataState = state === "ready" && isEmpty ? "empty" : state;

  let shown = series.filter((s) => !hidden.has(s.key));
  if (cfg.composite && (type === "line" || type === "area")) shown = series.filter((s) => s.key === "total");
  const shownKey = shown.map((s) => s.key).join();

  const spike = cfg.spike;
  const view = useMemo(
    () => {
      const out = rows.slice(si, ei + 1).map((r) => {
        const o: ViewRow = top ? topSeriesRow(r, series) : { ...r };
        let total = 0;
        for (const s of shown) total += num(o, s.key);
        o._t = total;
        for (const s of shown) o[s.key + "Pct"] = total ? (num(o, s.key) / total) * 100 : 0;
        return o;
      });
      if (spike) {
        const inSpike = out.map((o) => overlapsSpike(o.d, grain, spike));
        const scale = spikeScale(
          out.map((o) => num(o, "_t")),
          inSpike
        );
        out.forEach((o, i) => {
          o._spike = inSpike[i];
          if (scale[i] === 1) return;
          o._short = true;
          for (const s of shown) {
            o[s.key + "Real"] = num(o, s.key);
            o[s.key] = num(o, s.key) * scale[i];
          }
        });
      }
      // mirrored series are drawn from `<key>Down`, below the axis
      for (const key of cfg.mirror ?? []) for (const o of out) o[key + "Down"] = -num(o, key);
      return out;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, si, ei, shownKey, spike, grain, cfg.mirror, top, series]
  );

  // Big bar charts fade instead of easing: every bar is redrawn on each animation frame.
  const heavy = view.length * Math.max(1, shown.length) > MAX_ANIMATED_BARS;
  const smooth = () => (heavy ? bump() : motion.ease());

  const toggle = (k: string) => {
    smooth();
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(k)) n.delete(k);
      else if (series.length - n.size > 1) n.add(k);
      return n;
    });
  };

  const pct = type === "pct";
  const down = mirroredKeys(cfg, type);
  const pctArea = cfg.types[0] === "area" || cfg.pctStyle === "area";
  const lastRow = view.length ? view[view.length - 1] : null;
  const partialRow = lastRow && lastRow.p ? lastRow : null;
  const narrow = (cfg.kind === "stock" && type === "line") || type === "flowTotal";
  // below the axis the values are still amounts: label them without the minus
  const yFmt = (v: number) =>
    pct ? Math.round(v) + "%" : formatCompact(down ? Math.abs(v) : v, cfg.unit, narrow ? 2 : undefined);
  const lineLike = type === "line" || type === "area" || (pct && pctArea);
  const cursor = lineLike ? LINE_CURSOR : <BandCursor count={view.length} />;

  const xAxis = (
    <XAxis
      dataKey="d"
      tickFormatter={(v: number) => formatPeriod(v, grain)}
      tick={AXIS_TICK}
      axisLine={false}
      tickLine={false}
      minTickGap={24}
      tickMargin={8}
    />
  );
  const yAxis = (domain?: Domain, plainFmt?: boolean, ticks?: number[]) => (
    <YAxis
      tickFormatter={plainFmt ? (v: number) => formatCompact(v, cfg.unit) : yFmt}
      tick={AXIS_TICK}
      axisLine={false}
      tickLine={false}
      width={56}
      domain={domain}
      ticks={ticks}
      allowDataOverflow={false}
    />
  );
  const tooltip = (
    <Tooltip
      cursor={cursor}
      isAnimationActive={false}
      wrapperStyle={TOOLTIP_WRAPPER_STYLE}
      content={<CardTip grain={grain} cfg={cfg} shown={shown} type={type} rest={Boolean(top)} />}
    />
  );
  const partialLine =
    partialRow && lineLike ? (
      <ReferenceLine x={partialRow.d} stroke="var(--color-slate-500)" strokeDasharray="2 4" />
    ) : null;

  const thin = view.length > 60;
  const barMotion = seriesMotion(motion.animate && !heavy);
  const markKey = (s: StatsSeries, suffix: string) => (down?.has(s.key) ? s.key + "Down" : s.key + suffix);
  // a partial period is drawn lighter, and so is a spike's period drawn shorter than its value
  const fadedBars = barShapes((r) => ({
    fillOpacity: r.p ? PARTIAL_OPACITY : r._short && !pct ? SHORTENED_OPACITY : 1,
  }));
  // marks are keyed by chart type, so switching type (e.g. stacked to % share) remounts them and they ease in
  const barMarks = (keys: StatsSeries[], suffix = "") => {
    const top = keys[keys.length - 1]?.key;
    return keys.map((s) => (
      <Bar
        key={type + s.key}
        dataKey={markKey(s, suffix)}
        name={s.label}
        stackId="a"
        fill={s.color}
        stroke="var(--color-slate-900)"
        strokeWidth={keys.length > 1 && !thin ? 1 : 0}
        radius={s.key === top ? (thin ? BAR_RADIUS_TOP_THIN : BAR_RADIUS_TOP) : 0}
        maxBarSize={26}
        {...barMotion}
        {...fadedBars}
      />
    ));
  };
  // the largest series and the rest added up, each period one bar
  const topMarks = () => (
    <Bar
      dataKey={ALL_KEY}
      maxBarSize={26}
      {...barMotion}
      {...stackShapes((r) => topSlices(r, series), { radius: thin ? BAR_RADIUS_TOP_THIN[0] : BAR_RADIUS_TOP[0], thin })}
    />
  );
  const lineMarks = (keys: StatsSeries[]) =>
    keys.map((s) => (
      <Line
        key={type + s.key}
        dataKey={markKey(s, "")}
        name={s.label}
        type="monotone"
        stroke={s.color}
        strokeWidth={2}
        dot={false}
        activeDot={ACTIVE_DOT}
        {...seriesMotion(motion.animate)}
      />
    ));
  const areaMarks = (keys: StatsSeries[], suffix = "") => {
    const marks = keys.map((s) => (
      <Area
        key={type + s.key}
        dataKey={markKey(s, suffix)}
        name={s.label}
        type="monotone"
        stackId="a"
        stroke={s.color}
        strokeWidth={2}
        fill={s.color}
        fillOpacity={0.16}
        activeDot={ACTIVE_DOT}
        {...seriesMotion(motion.animate)}
      />
    ));
    // cfg.lineOnTop: its line again, unstacked and drawn last. As the bottom of the stack, its value is its line.
    const onTop = keys.length > 1 && keys[0].key === cfg.lineOnTop ? keys[0] : undefined;
    if (onTop) {
      marks.push(
        <Area
          key={type + onTop.key + "OnTop"}
          dataKey={markKey(onTop, suffix)}
          type="monotone"
          stroke={onTop.color}
          strokeWidth={2}
          fill="none"
          activeDot={false}
          {...seriesMotion(motion.animate)}
        />
      );
    }
    return marks;
  };

  // net flow bars are green above the axis and red below it
  const flowBars = barShapes((r) => ({
    fill: num(r, "flow") >= 0 ? CHART_COLORS.pos : CHART_COLORS.neg,
    fillOpacity: r.p ? PARTIAL_OPACITY : 1,
  }));

  let plot;
  if (dataState !== "ready") {
    plot = <StatsStatus state={dataState} className="min-h-[260px] flex-1" />;
  } else if (type === "barCum" || type === "flowTotal") {
    const isCum = type === "barCum";
    const k = shown[0];
    plot = (
      <div className="flex flex-1 flex-col gap-4">
        <PanelLabel>{isCum ? <Trans>Cumulative</Trans> : <Trans>Total staked (end of period)</Trans>}</PanelLabel>
        <ResponsiveContainer width="100%" height={120}>
          <ComposedChart data={view} syncId={cfg.id} margin={CHART_MARGIN}>
            <CartesianGrid {...GRID_PROPS} />
            {/* band scale: line points sit at the centre of each bar slot, like the bars in the panel below */}
            <XAxis dataKey="d" hide scale="band" />
            {yAxis(isCum ? undefined : DOMAIN_AUTO)}
            <Tooltip content={() => null} cursor={LINE_CURSOR} />
            <Line
              dataKey={isCum ? "cum" : "total"}
              type="monotone"
              stroke={isCum ? CHART_COLORS.muted : CHART_COLORS.s1}
              strokeWidth={2}
              dot={false}
              activeDot={ACTIVE_DOT}
              {...seriesMotion(motion.animate)}
            />
          </ComposedChart>
        </ResponsiveContainer>
        <PanelLabel>{isCum ? t`Per period` : t`Net flow`}</PanelLabel>
        {/* the lower panel stretches when the card next to it is taller */}
        <div className="relative min-h-[140px] flex-1">
          <div className="absolute inset-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={view} syncId={cfg.id} margin={CHART_MARGIN}>
                <CartesianGrid {...GRID_PROPS} />
                {xAxis}
                {yAxis(undefined, true)}
                {tooltip}
                {isCum ? (
                  barMarks([k])
                ) : (
                  <>
                    <ReferenceLine y={0} stroke="var(--color-slate-600)" />
                    <Bar dataKey="flow" maxBarSize={26} radius={BAR_RADIUS_ALL} {...barMotion} {...flowBars} />
                  </>
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    );
  } else {
    let marks;
    if (top) marks = topMarks();
    else if (type === "stackedBar" || type === "bar") marks = barMarks(shown);
    else if (type === "line") marks = lineMarks(shown);
    else if (type === "area") marks = areaMarks(shown);
    else marks = pctArea ? areaMarks(shown, "Pct") : barMarks(shown, "Pct");
    let domain = pct ? DOMAIN_PCT : cfg.kind === "stock" && type === "line" ? DOMAIN_AUTO : DOMAIN_FROM_ZERO;
    let ticks: number[] | undefined;
    if (down) {
      // one scale above and below the axis, so the two sides compare
      let max = 0;
      for (const r of view) {
        let above = 0;
        let below = 0;
        for (const s of shown) {
          if (down.has(s.key)) below += num(r, s.key);
          else above += num(r, s.key);
        }
        max = Math.max(max, above, below);
      }
      if (max) {
        ticks = mirrorTicks(max);
        domain = [ticks[0], ticks[ticks.length - 1]];
      }
    }
    // the plot stretches when the card next to it is taller, so range selectors line up across a row
    plot = (
      <div className="relative min-h-[260px] flex-1">
        <div className="absolute inset-0">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={view}
              margin={CHART_MARGIN}
              barCategoryGap={thin ? "6%" : "18%"}
              // stacks grow up from the axis for positive values and down for negative ones
              stackOffset={down ? "sign" : undefined}
            >
              <CartesianGrid {...GRID_PROPS} />
              {xAxis}
              {yAxis(domain, false, ticks)}
              {tooltip}
              {marks}
              {down ? <ReferenceLine y={0} stroke="var(--color-slate-500)" /> : null}
              {partialLine}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  const miniTotals = rows.map((r) => {
    if (cfg.composite) return num(r, "total");
    if (top) return num(r, ALL_KEY);
    return shown.reduce((a, s) => a + Math.max(0, num(r, s.key)), 0);
  });
  let miniValues = miniTotals;
  if (spike) {
    const scale = spikeScale(
      miniTotals,
      rows.map((r) => overlapsSpike(r.d, grain, spike))
    );
    miniValues = miniTotals.map((v, i) => v * scale[i]);
  }
  const composite = type === "flowTotal" || cfg.composite;
  const tableKeys = composite || type === "barCum" ? (cfg.composite ? series : [shown[0]]) : shown;
  // the referral codes have no legend: the tooltip names a period's codes
  const showLegend = series.length > 1 && !cfg.composite && !top;
  const noteText = [
    cfg.note,
    cfg.kind === "stock" || cfg.composite ? t`Stocks show the end-of-period value.` : null,
    cfg.kind === "unique"
      ? t`Wallets are counted once per period (not a sum of days); EVM and Solana wallets are separate.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  const typeOptions: SegOption<ChartType>[] = cfg.types.map((ct) => ({ id: ct, icon: ct, title: typeLabel(ct) }));

  return (
    <section
      className={cx("flex min-w-0 flex-col gap-12 rounded-8 bg-slate-900 p-adaptive", { "lg:col-span-2": cfg.span2 })}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-16 gap-y-12">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-8">
            <InfoTitle heading title={cfg.title} note={noteText} className={CARD_TITLE} />
            {cfg.badge ? <TbdBadge>{cfg.badge}</TbdBadge> : null}
          </div>
          {cfg.headline ? (
            <div className="text-h2 numbers">
              {dataState === "ready" && axis.n
                ? formatCompact(
                    series.reduce((a, s) => a + s.arr[axis.n - 1], 0),
                    cfg.unit,
                    2
                  )
                : NO_VALUE}
            </div>
          ) : null}
          {cfg.breakdown ? <div className="text-body-small text-typography-secondary">{cfg.breakdown}</div> : null}
        </div>
        <div className="flex flex-wrap items-center gap-8">
          {variants?.length ? (
            <VariantPicker
              dropdown={cfg.variantDropdown}
              label={cfg.variantSeg ?? t`Vault`}
              options={variants.map((v) => ({ id: v.id, label: v.label }))}
              value={src?.id ?? variant ?? ""}
              onChange={(v) => {
                smooth();
                setVariant(v);
                setHidden(new Set());
              }}
            />
          ) : null}
          {cfg.types.length > 1 ? (
            <Segmented
              label={t`Chart type`}
              options={typeOptions}
              value={type}
              onChange={(v) => {
                smooth();
                setType(v);
              }}
            />
          ) : null}
          <Segmented
            label={t`Granularity`}
            options={grainOptions(grains)}
            value={grain}
            onChange={(v) => {
              bump();
              setGrain(v);
            }}
          />
          <RangeButton
            range={range}
            onChange={(v) => {
              bump();
              setRange(v);
            }}
          />
          {cfg.noTable ? null : (
            <SegToggle
              icon="table"
              on={table}
              onToggle={() => {
                bump();
                setTable((x) => !x);
              }}
              label={t`Table view`}
            />
          )}
        </div>
      </div>

      {showLegend ? (
        <div className="-mx-8 flex flex-wrap items-center gap-4" role="group" aria-label={t`Breakdown`}>
          {series.map((s) => (
            <LegendChip
              key={s.key}
              label={s.label}
              color={s.color}
              off={hidden.has(s.key)}
              onClick={() => toggle(s.key)}
            />
          ))}
          {series.length > 2 && hidden.size > 0 ? (
            <TextButton
              onClick={() => {
                smooth();
                setHidden(new Set());
              }}
            >
              <Trans>Show all</Trans>
            </TextButton>
          ) : null}
        </div>
      ) : null}

      <div ref={fadeRef} className="flex min-w-0 flex-1 flex-col">
        {table && dataState === "ready" && top ? (
          <div className="-mx-16 max-h-[300px] overflow-auto md:-mx-20">
            <CodeTable view={view} series={shown} grain={grain} unit={cfg.unit} />
          </div>
        ) : table && dataState === "ready" ? (
          <div className="-mx-16 max-h-[300px] overflow-auto md:-mx-20">
            <Table>
              <thead className="sticky top-0 bg-slate-900">
                <TableTheadTr>
                  <TableTh>
                    <Trans>Period</Trans>
                  </TableTh>
                  {tableKeys.map((s) => (
                    <TableTh key={s.key} className="!text-right">
                      {s.label}
                    </TableTh>
                  ))}
                  {tableKeys.length > 1 && !cfg.composite ? (
                    <TableTh className="!text-right">
                      <Trans>Total</Trans>
                    </TableTh>
                  ) : null}
                  {type === "barCum" ? (
                    <TableTh className="!text-right">
                      <Trans>Cumulative</Trans>
                    </TableTh>
                  ) : null}
                </TableTheadTr>
              </thead>
              <tbody>
                {view
                  .slice()
                  .reverse()
                  .map((r) => (
                    <TableTr key={r.d}>
                      <TableTd className="whitespace-nowrap">
                        {formatPeriod(r.d, grain, true)}
                        {r.p ? (
                          <span className="text-typography-secondary">
                            {" "}
                            <Trans>(partial)</Trans>
                          </span>
                        ) : null}
                      </TableTd>
                      {tableKeys.map((s) => (
                        <TableTd key={s.key} className="whitespace-nowrap text-right numbers">
                          {formatFull(real(r, s.key), cfg.unit)}
                        </TableTd>
                      ))}
                      {tableKeys.length > 1 && !cfg.composite ? (
                        <TableTd className="whitespace-nowrap text-right numbers">
                          {formatFull(
                            tableKeys.reduce((a, s) => a + real(r, s.key), 0),
                            cfg.unit
                          )}
                        </TableTd>
                      ) : null}
                      {type === "barCum" ? (
                        <TableTd className="whitespace-nowrap text-right numbers">
                          {formatFull(r.cum ?? 0, cfg.unit)}
                        </TableTd>
                      ) : null}
                    </TableTr>
                  ))}
              </tbody>
            </Table>
          </div>
        ) : (
          plot
        )}
      </div>

      {dataState === "ready" ? (
        <div className="mt-auto">
          <StatsRangeSelector
            values={miniValues}
            start={si}
            end={ei}
            formatLabel={(i) => formatPeriod(rows[i].d, grain, true)}
            onChange={(s, e) => {
              motion.hold();
              setRange([
                toCalendarDateByUtcDay(new Date(rows[s].d * 1000)),
                toCalendarDateByUtcDay(new Date(Math.min(axis.end, bucketEnd(rows[e].d, grain)) * 1000)),
              ]);
            }}
          />
        </div>
      ) : null}
    </section>
  );
}

/**
 * The table of the referral codes (TopSeries): per period, its largest codes by size, the other codes added up,
 * and the period's total.
 */
function CodeTable({
  view,
  series,
  grain,
  unit,
}: {
  view: ViewRow[];
  series: StatsSeries[];
  grain: Grain;
  unit: Unit;
}) {
  return (
    <Table>
      <thead className="sticky top-0 bg-slate-900">
        <TableTheadTr>
          <TableTh>
            <Trans>Period</Trans>
          </TableTh>
          <TableTh>
            <Trans>Referral code</Trans>
          </TableTh>
          <TableTh className="!text-right">
            <Trans>Volume</Trans>
          </TableTh>
        </TableTheadTr>
      </thead>
      <tbody>
        {view
          .slice()
          .reverse()
          .map((r) => {
            const codes = byValue(r, series);
            const others = num(r, COUNT_KEY) - codes.length;
            // the period heads its first line only
            const period = (
              <>
                {formatPeriod(r.d, grain, true)}
                {r.p ? (
                  <span className="text-typography-secondary">
                    {" "}
                    <Trans>(partial)</Trans>
                  </span>
                ) : null}
              </>
            );
            return (
              <Fragment key={r.d}>
                {codes.map((s, i) => (
                  <TableTr key={s.key}>
                    <TableTd className="whitespace-nowrap">{i === 0 ? period : null}</TableTd>
                    <TableTd className="whitespace-nowrap">{s.label}</TableTd>
                    <TableTd className="whitespace-nowrap text-right numbers">
                      {formatFull(num(r, s.key), unit)}
                    </TableTd>
                  </TableTr>
                ))}
                {others > 0 ? (
                  <TableTr>
                    <TableTd className="whitespace-nowrap">{codes.length ? null : period}</TableTd>
                    <TableTd className="whitespace-nowrap text-typography-secondary">{otherCodes(others)}</TableTd>
                    <TableTd className="whitespace-nowrap text-right numbers">
                      {formatFull(num(r, OTHER_KEY), unit)}
                    </TableTd>
                  </TableTr>
                ) : null}
                <TableTr>
                  <TableTd className="whitespace-nowrap">{codes.length || others > 0 ? null : period}</TableTd>
                  <TableTd className="font-medium">
                    <Trans>Total</Trans>
                  </TableTd>
                  <TableTd className="whitespace-nowrap text-right font-medium numbers">
                    {formatFull(num(r, ALL_KEY), unit)}
                  </TableTd>
                </TableTr>
              </Fragment>
            );
          })}
      </tbody>
    </Table>
  );
}

function CardTip({
  active,
  payload,
  grain,
  cfg,
  shown,
  type,
  rest,
}: {
  active?: boolean;
  payload?: { payload: ViewRow }[];
  grain: Grain;
  cfg: ChartCardConfig;
  shown: StatsSeries[];
  type: ChartType;
  /** The card adds up its smaller series (TopSeries): list the period's largest by size, then the rest and the total. */
  rest?: boolean;
}) {
  if (!active || !payload || !payload.length) return null;
  const r = payload[0].payload;
  const unit = cfg.unit;
  const period = formatPeriod(r.d, grain, true);
  const head = r.p ? t`${period} · partial` : period;
  if (rest) {
    const codes = byValue(r, shown);
    const others = num(r, COUNT_KEY) - codes.length;
    return (
      // on phones, no wider than the plot and the room right of it: long codes wrap
      <ChartTip head={head} dense className="!max-w-[calc(100vw-100px)]">
        {codes.map((s) => (
          <ChartTipRow key={s.key} label={s.label} color={s.color} value={formatFull(num(r, s.key), unit)} />
        ))}
        {others > 0 ? (
          <ChartTipRow
            label={otherCodes(others)}
            color={CHART_COLORS.other}
            value={formatFull(num(r, OTHER_KEY), unit)}
          />
        ) : null}
        <ChartTipRow total label={t`Total`} value={formatFull(num(r, ALL_KEY), unit)} />
      </ChartTip>
    );
  }
  if (type === "barCum") {
    const k = shown[0];
    return (
      <ChartTip head={head}>
        <ChartTipRow label={t`This period`} value={formatFull(num(r, k.key), unit)} color={k.color} />
        <ChartTipRow label={t`Cumulative`} value={formatFull(r.cum ?? 0, unit)} color={CHART_COLORS.muted} />
      </ChartTip>
    );
  }
  if (type === "flowTotal") {
    const flow = num(r, "flow");
    return (
      <ChartTip head={head}>
        <ChartTipRow
          label={t`Total staked (end of period)`}
          value={formatFull(num(r, "total"), unit)}
          color={CHART_COLORS.s1}
        />
        <ChartTipRow
          label={t`Net flow`}
          value={formatFull(flow, unit)}
          color={flow >= 0 ? CHART_COLORS.pos : CHART_COLORS.neg}
        />
      </ChartTip>
    );
  }
  const pct = type === "pct";
  const total = shown.reduce((a, s) => a + real(r, s.key), 0);
  const down = mirroredKeys(cfg, type);
  // top to bottom, as drawn: stacks list their top series first, and mirrored series sit below the axis
  const ordered = down
    ? [...shown.filter((s) => !down.has(s.key)).reverse(), ...shown.filter((s) => down.has(s.key))]
    : shown.slice().reverse();
  return (
    <ChartTip head={head}>
      {ordered.map((s) => (
        <ChartTipRow
          key={s.key}
          label={s.label}
          color={shown.length > 1 ? s.color : undefined}
          value={pct ? formatShare(num(r, s.key + "Pct")) : formatFull(real(r, s.key), unit)}
        />
      ))}
      {shown.length > 1 && !pct ? <ChartTipRow total label={t`Total`} value={formatFull(total, unit)} /> : null}
      {r._spike && cfg.spike ? (
        <div className="mt-4 max-w-[260px] whitespace-normal text-typography-secondary">
          {cfg.spike.note}
          {r._short && !pct ? " " + t`Drawn shorter here to keep the chart readable.` : null}
        </div>
      ) : null}
    </ChartTip>
  );
}
