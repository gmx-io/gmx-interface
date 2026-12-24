import cx from "classnames";
import { type ReactNode, useMemo } from "react";
import { Rectangle, type RectangleProps } from "recharts";

import type { StatsRow } from "domain/stats/statsPage/dailySeries";

import { STANDARD_TOOLTIP_LOOK } from "components/Tooltip/StandardTooltip";

import type { StackSlice } from "./statsTabs";

/* Shared chart look, taken from the app's existing charts (referral bar charts, buyback chart). */
export const AXIS_TICK = { fill: "var(--color-typography-secondary)", fontSize: 12, fontWeight: 500 };
export const GRID_PROPS = {
  vertical: false,
  strokeDasharray: "1.5 8",
  strokeWidth: 0.5,
  stroke: "var(--color-stroke-primary)",
};
export const LINE_CURSOR = { stroke: "var(--color-slate-500)", strokeWidth: 1, strokeDasharray: "2 2" };
export const CHART_MARGIN = { top: 8, right: 4, bottom: 0, left: 0 };
export const BAR_RADIUS_TOP: [number, number, number, number] = [4, 4, 0, 0];
export const BAR_RADIUS_TOP_THIN: [number, number, number, number] = [1, 1, 0, 0];
export const BAR_RADIUS_ALL: [number, number, number, number] = [2, 2, 2, 2];

/*
 * Hover highlight for bar charts. Combined charts draw a thin line cursor behind the bars, where wide bars hide it,
 * so bar charts get a full column highlight instead (like a plain bar chart).
 */
export function BandCursor(props: {
  points?: { x: number }[];
  top?: number;
  height?: number;
  width?: number;
  count: number;
}) {
  const { points, top = 0, height = 0, width = 0, count } = props;
  if (!points?.length || !count) return null;
  const band = width / count;
  return (
    <rect
      x={points[0].x - band / 2}
      y={top}
      width={band}
      height={height}
      fill="var(--color-slate-600)"
      fillOpacity={0.5}
      pointerEvents="none"
    />
  );
}
/* The hovered bar gets brighter (keeps its own colour), on top of the column highlight. */
export const ACTIVE_BAR = { style: { filter: "brightness(1.3)" } };
export const ACTIVE_DOT = { r: 4, strokeWidth: 2, stroke: "var(--color-slate-900)" };
export const PARTIAL_OPACITY = 0.45;
/** Bars drawn shorter than their value (a one-off spike). */
export const SHORTENED_OPACITY = 0.4;
export const TOOLTIP_WRAPPER_STYLE = { zIndex: 10000, outline: "none" };

/**
 * A Bar's shape and hover shape that style each bar from its row (a partial period drawn lighter, a net flow's sign).
 * One function for every bar instead of a <Cell> per row, which slows down long daily charts.
 */
export function barShapes(style: (row: StatsRow) => { fillOpacity?: number; fill?: string }) {
  const draw = (props: unknown, active: boolean) => {
    const bar = props as RectangleProps & { payload: StatsRow };
    return <Rectangle {...bar} {...style(bar.payload)} style={active ? ACTIVE_BAR.style : undefined} />;
  };
  return { shape: (props: unknown) => draw(props, false), activeBar: (props: unknown) => draw(props, true) };
}

/** A slice too thin for a line around it would show the line only. */
const MIN_OUTLINED_SLICE = 3;

/**
 * Like barShapes, for a whole stack in one Bar: `slices` splits each bar, bottom to top. A Bar per series would build
 * a shape for every series in every period, also where it has no value: too slow with 20 series.
 */
export function stackShapes(
  slices: (row: StatsRow) => StackSlice[],
  { radius, thin }: { radius: number; thin: boolean }
) {
  const draw = (props: unknown, active: boolean) => {
    const { x = 0, y = 0, width = 0, height = 0, payload } = props as RectangleProps & { payload: StatsRow };
    const shown = slices(payload);
    const total = shown.reduce((sum, { value }) => sum + value, 0);
    let top = y + height;
    return (
      <g fillOpacity={payload.p ? PARTIAL_OPACITY : 1} style={active ? ACTIVE_BAR.style : undefined}>
        {shown.map(({ key, color, value }, i) => {
          const h = (height * value) / total;
          top -= h;
          const r = i === shown.length - 1 ? Math.min(radius, width / 2, h / 2) : 0;
          return (
            <path
              key={key}
              d={`M${x},${top + h}V${top + r}a${r},${r},0,0,1,${r},${-r}h${width - 2 * r}a${r},${r},0,0,1,${r},${r}V${top + h}Z`}
              fill={color}
              stroke={thin || h < MIN_OUTLINED_SLICE ? "none" : "var(--color-slate-900)"}
            />
          );
        })}
      </g>
    );
  };
  return { shape: (props: unknown) => draw(props, false), activeBar: (props: unknown) => draw(props, true) };
}

/** A partial period's bar is drawn lighter. */
export const partialFade = (row: StatsRow) => ({ fillOpacity: row.p ? PARTIAL_OPACITY : 1 });

/**
 * For a ChartTip over a treemap: at most as wide as the map, so long text wraps instead of leaving the screen, like the
 * key ("arbitrum:0x…") that stands in for a market's missing name.
 */
export const MAP_TIP = "!w-auto";

/* Chart hover popup in the design system's standard tooltip look. */
/** `dense`: closer rows, for a long list (a period's referral codes). */
export function ChartTip({
  head,
  children,
  dense,
  className,
}: {
  head: ReactNode;
  children: ReactNode;
  dense?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "Tooltip-popup text-body-small flex min-w-[200px] flex-col",
        dense ? "gap-1" : "gap-4",
        STANDARD_TOOLTIP_LOOK.popupClassName,
        className
      )}
    >
      <div className="mb-2 text-typography-secondary [overflow-wrap:anywhere]">{head}</div>
      {children}
    </div>
  );
}

export function ChartTipRow({
  label,
  value,
  color,
  total,
}: {
  label: ReactNode;
  value: ReactNode;
  color?: string;
  total?: boolean;
}) {
  const dotStyle = useMemo(() => ({ background: color }), [color]);
  return (
    <div
      className={
        total
          ? "mt-2 flex items-center justify-between gap-16 border-t-1/2 border-slate-600 pt-6"
          : "flex items-center justify-between gap-16"
      }
    >
      <span className="flex items-center gap-6 text-typography-secondary">
        {color ? <span className="size-8 shrink-0 rounded-full" style={dotStyle} /> : null}
        {label}
      </span>
      <span className="whitespace-nowrap font-medium text-typography-primary numbers">{value}</span>
    </div>
  );
}

export function PanelLabel({ children }: { children: ReactNode }) {
  return <div className="text-body-small px-4 font-medium text-typography-secondary">{children}</div>;
}
