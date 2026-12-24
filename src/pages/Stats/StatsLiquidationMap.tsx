import { plural, t, Trans } from "@lingui/macro";
import { useEffect, useMemo, useRef, useState } from "react";
import { useIntersection } from "react-use";
import { ResponsiveContainer, Tooltip, Treemap } from "recharts";

import { EMPTY_AXIS } from "domain/stats/statsPage/dailySeries";
import { useStatsPageChart } from "domain/stats/statsPage/useStatsPageChart";
import {
  type DateRange,
  SECONDS_IN_DAY,
  toCalendarDateByUtcDay,
  toUtcDayEndByCalendarDate,
  toUtcDayStartByCalendarDate,
} from "lib/dates";

import { Table, TableTd, TableTh, TableTheadTr, TableTr } from "components/Table/Table";

import { ChartTip, ChartTipRow, MAP_TIP, TOOLTIP_WRAPPER_STYLE } from "./StatsChartParts";
import { LegendChip, RangeButton, Segmented, SegToggle, type SegOption } from "./StatsControls";
import { NO_VALUE, StatsStatus } from "./statsDataState";
import { formatCompact, formatFull, formatPeriod, formatShare } from "./statsFormat";
import { useFadeIn } from "./statsMotion";
import { Card, CardHead, fitLabel, LABEL_ON_FILL, SCROLL_TABLE } from "./StatsSpecialCards";
import {
  CHART_COLORS,
  LIQUIDATION_PERIOD_DAYS,
  type LiquidationPeriod,
  type LiquidationTile,
  liquidationTiles,
} from "./statsTabs";

const MAP_HEIGHT = 330;
/** The document is by far the largest of its tab (3.3 MB): it loads once the card comes this close to the screen. */
const LOAD_MARGIN = "400px";

function periodOptions(): SegOption<LiquidationPeriod>[] {
  return [
    { id: "D", label: t({ message: "D", comment: "Period button: the last day" }), title: t`Last day` },
    { id: "W", label: t({ message: "W", comment: "Period button: the last 7 days" }), title: t`Last 7 days` },
    { id: "M", label: t({ message: "M", comment: "Period button: the last 30 days" }), title: t`Last 30 days` },
    { id: "Y", label: t({ message: "Y", comment: "Period button: the last 365 days" }), title: t`Last 365 days` },
  ];
}

/** The calendar's "All time", kept without dates: they are the document's, which may still load or get a new day. */
const ALL_TIME: DateRange = [undefined, undefined];

/** Green when more long positions were liquidated, red when more short ones; grey for the added-up square. */
function tileColor(tile: LiquidationTile) {
  if (tile.markets > 1) return CHART_COLORS.other;
  return tile.long >= tile.short ? CHART_COLORS.pos : CHART_COLORS.neg;
}

type TileDatum = LiquidationTile & { size: number };

/**
 * Small labels (10 px, about 6.6 px a character in the app's font), so that more squares get one: the market's name,
 * or only its asset when the name doesn't fit, and its total under it when there is room. A square too narrow for 3
 * letters stays blank.
 */
const LABEL_SIZE = 10;
const LABEL_PAD = 5;
const LABEL_FIT = { charWidth: 6.6, pad: 2 * LABEL_PAD, minChars: 3 };

/** The market's asset, without its USD side: BTC for BTC/USD, JPY for USD/JPY. */
function marketAsset(name: string) {
  const [base, quote] = name.split("/");
  if (quote === undefined) return name;
  return base === "USD" ? quote : base;
}

function tileLabel(name: string, width: number, height: number) {
  if (height < 18) return "";
  const full = fitLabel(name, width, LABEL_FIT);
  return full === name ? full : fitLabel(marketAsset(name), width, LABEL_FIT);
}

function LiquidationCell(p: TileDatum & { x: number; y: number; width: number; height: number; depth: number }) {
  const { x, y, width, height, depth } = p;
  if (depth !== 1 || !width || !height) return <g />;
  const name = tileLabel(p.name, width, height);
  const value = formatCompact(p.total, "usd");
  const showValue = name !== "" && height >= 30 && fitLabel(value, width, LABEL_FIT) === value;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={4}
        fill={tileColor(p)}
        stroke="var(--color-slate-900)"
        strokeWidth={3}
      />
      {name ? (
        <text x={x + LABEL_PAD} y={y + 13} fill={LABEL_ON_FILL} fontSize={LABEL_SIZE} fontWeight={600}>
          {name}
        </text>
      ) : null}
      {showValue ? (
        <text x={x + LABEL_PAD} y={y + 26} fill={LABEL_ON_FILL} fontSize={LABEL_SIZE} fontWeight={500}>
          {value}
        </text>
      ) : null}
    </g>
  );
}

function TileTip({ tile, total }: { tile: LiquidationTile; total: number }) {
  const head = tile.markets > 1 ? plural(tile.markets, { one: "# other market", other: "# other markets" }) : tile.name;
  return (
    <ChartTip head={head} className={MAP_TIP}>
      <ChartTipRow label={t`Long`} color={CHART_COLORS.pos} value={formatFull(tile.long, "usd")} />
      <ChartTipRow label={t`Short`} color={CHART_COLORS.neg} value={formatFull(tile.short, "usd")} />
      <ChartTipRow total label={t`Total`} value={formatFull(tile.total, "usd")} />
      <ChartTipRow label={t`Share of all liquidations`} value={formatShare((tile.total / total) * 100)} />
    </ChartTip>
  );
}

/** Keeps an amount on one line where the text around it wraps. */
const unbroken = (amount: string) => <span className="whitespace-nowrap">{amount}</span>;

/**
 * Liquidations by market: one square per market (its pools and chains combined), sized by the liquidated size in the
 * period, green or red by the side with more of it. The period is the last day, 7, 30 or 365 days, or picked dates.
 * Small markets are added up in one square; the table lists every market.
 */
export function LiquidationMapCard() {
  const cardRef = useRef<HTMLDivElement>(null);
  // the margin only extends the element that scrolls, so that has to be the root: the page scrolls inside its layout
  const [scroller, setScroller] = useState<Element | null>(null);
  useEffect(() => setScroller(cardRef.current?.closest("[data-page-scroller]") ?? null), []);
  const intersection = useIntersection(cardRef, { root: scroller, rootMargin: LOAD_MARGIN });
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (intersection?.isIntersecting) setSeen(true);
  }, [intersection?.isIntersecting]);
  const canObserve = typeof IntersectionObserver === "function";
  const { data, state } = useStatsPageChart("liquidations-by-market", seen || !canObserve);

  const [period, setPeriod] = useState<LiquidationPeriod>("M");
  const [picked, setPicked] = useState<DateRange | null>(null);
  const [table, setTable] = useState(false);

  const axis = data?.axis ?? EMPTY_AXIS;
  const range: DateRange | null =
    picked === ALL_TIME && axis.n
      ? [toCalendarDateByUtcDay(new Date(axis.start * 1000)), toCalendarDateByUtcDay(new Date(axis.end * 1000))]
      : picked;
  const fadeRef = useFadeIn<HTMLDivElement>(`${period} ${range?.[0]} ${range?.[1]} ${table}`);
  const dayIdx = (ts: number) => Math.min(axis.n - 1, Math.max(0, Math.floor((ts - axis.start) / SECONDS_IN_DAY)));
  const toIdx = range?.[1] ? dayIdx(toUtcDayEndByCalendarDate(range[1])) : axis.n - 1;
  const fromIdx = range?.[0]
    ? dayIdx(toUtcDayStartByCalendarDate(range[0]))
    : Math.max(0, axis.n - LIQUIDATION_PERIOD_DAYS[period]);
  const otherName = t`Other markets`;
  const { rows, tiles, total } = useMemo(
    () => liquidationTiles(data?.markets ?? [], fromIdx, toIdx, otherName),
    [data, fromIdx, toIdx, otherName]
  );
  const mapData = useMemo((): TileDatum[] => tiles.map((tile) => ({ ...tile, size: tile.total })), [tiles]);

  const ready = state === "ready" && axis.n > 0;
  const dates = ready
    ? fromIdx === toIdx
      ? formatPeriod(axis.days[toIdx], "D", true)
      : `${formatPeriod(axis.days[fromIdx], "D", true)} – ${formatPeriod(axis.days[toIdx], "D", true)}`
    : NO_VALUE;
  const hasOther = tiles.some((tile) => tile.markets > 1);

  let body;
  if (!ready || !total) {
    body = <StatsStatus state={ready ? "empty" : state} className="h-[330px]" />;
  } else if (table) {
    body = (
      <div className={SCROLL_TABLE}>
        <Table>
          <thead className="sticky top-0 z-[1] bg-slate-900">
            <TableTheadTr>
              <TableTh>
                <Trans context="A trading market, like BTC/USD">Market</Trans>
              </TableTh>
              <TableTh className="!text-right">
                <Trans>Long</Trans>
              </TableTh>
              <TableTh className="!text-right">
                <Trans>Short</Trans>
              </TableTh>
              <TableTh className="!text-right">
                <Trans>Total</Trans>
              </TableTh>
              <TableTh className="!text-right">
                <Trans context="Part of the total, in percent">Share</Trans>
              </TableTh>
            </TableTheadTr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <TableTr key={row.name}>
                <TableTd className="whitespace-nowrap font-medium">{row.name}</TableTd>
                <TableTd className="whitespace-nowrap text-right numbers">{formatFull(row.long, "usd")}</TableTd>
                <TableTd className="whitespace-nowrap text-right numbers">{formatFull(row.short, "usd")}</TableTd>
                <TableTd className="whitespace-nowrap text-right numbers">{formatFull(row.total, "usd")}</TableTd>
                <TableTd className="text-right numbers">{formatShare((row.total / total) * 100)}</TableTd>
              </TableTr>
            ))}
          </tbody>
        </Table>
      </div>
    );
  } else {
    body = (
      <ResponsiveContainer width="100%" height={MAP_HEIGHT}>
        <Treemap
          data={mapData}
          dataKey="size"
          nameKey="name"
          isAnimationActive={false}
          content={LiquidationCell as never}
        >
          <Tooltip
            isAnimationActive={false}
            wrapperStyle={TOOLTIP_WRAPPER_STYLE}
            content={({ active, payload }) =>
              active && payload?.length ? <TileTip tile={payload[0].payload as TileDatum} total={total} /> : null
            }
          />
        </Treemap>
      </ResponsiveContainer>
    );
  }

  return (
    // the card's own element, to see when it comes close to the screen
    <div ref={cardRef} className="grid min-w-0">
      <Card>
        <CardHead
          title={t`Liquidations`}
          note={t`The size of the positions liquidated in the period, by market: each market's pools and chains are added up. A square is green when more long positions were liquidated, and red when more short ones were. Every market with at least 0.05% of the period's liquidations gets a square of its own; the rest are added up in one grey square. The table lists every market.`}
          eyebrow={t`By market`}
          tools={
            <>
              <Segmented
                label={t`Period`}
                options={periodOptions()}
                value={range ? null : period}
                onChange={(v) => {
                  setPicked(null);
                  setPeriod(v);
                }}
              />
              <RangeButton range={range} onChange={(v) => setPicked(v ?? ALL_TIME)} />
              <SegToggle icon="table" on={table} onToggle={() => setTable((x) => !x)} label={t`Table view`} />
            </>
          }
        />
        <div className="-mx-8 flex flex-wrap items-center gap-4">
          <span className="px-8">
            <LegendChip label={t`More long liquidations`} color={CHART_COLORS.pos} />
          </span>
          <span className="px-8">
            <LegendChip label={t`More short liquidations`} color={CHART_COLORS.neg} />
          </span>
          {hasOther ? (
            <span className="px-8">
              <LegendChip label={otherName} color={CHART_COLORS.other} />
            </span>
          ) : null}
        </div>
        <div className="text-body-small !whitespace-normal text-typography-secondary numbers">
          {ready && total ? (
            <Trans>
              {dates} · {unbroken(formatFull(total, "usd"))} liquidated
            </Trans>
          ) : (
            dates
          )}
        </div>
        <div ref={fadeRef} className="min-w-0">
          {body}
        </div>
      </Card>
    </div>
  );
}
