import { SECONDS_IN_DAY } from "lib/dates";

/*
 * Daily values of the Stats page: each document has its own day axis, from its first day to its last published day,
 * and the charts add its days up per week, month, quarter or year.
 */

export type Grain = "D" | "W" | "M" | "Q" | "Y";
/** flow: summed over a period (volume, fees). stock: the value at the end of a period (OI, TVL). unique: distinct wallets in a period. */
export type SeriesKind = "flow" | "stock" | "unique";

/** One value per UTC day of an axis: index i is the day axis.days[i]. Flows hold the day's total, stocks the end-of-day value. */
export type DailyValues = Float64Array;

/** The UTC days of a document (UTC seconds), from its first day to its last published day. */
export type StatsAxis = { start: number; end: number; days: number[]; n: number };

/** A series to add up per period: its days, and how they add up when it differs from the chart's. */
export type DailySeries = { key: string; arr: DailyValues; kind?: SeriesKind };

/** A chart row: d = UTC start of the period; p = partial, the current period that isn't over yet. */
export type StatsRow = { d: number; p: boolean } & Record<string, number | boolean>;

export const EMPTY_AXIS: StatsAxis = { start: 0, end: 0, days: [], n: 0 };

/** The days from `start` to `end`, both included (UTC seconds). */
export function makeAxis(start: number, end: number): StatsAxis {
  const days: number[] = [];
  for (let ts = start; ts <= end; ts += SECONDS_IN_DAY) days.push(ts);
  return { start, end, days, n: days.length };
}

/** The axis index of a UTC day (seconds). */
export const idxOf = (axis: StatsAxis, ts: number) => Math.max(0, Math.round((ts - axis.start) / SECONDS_IN_DAY));

export function bucketStart(ts: number, g: Grain) {
  if (g === "D") return ts;
  const d = new Date(ts * 1000);
  if (g === "W") return ts - ((d.getUTCDay() + 6) % 7) * SECONDS_IN_DAY;
  if (g === "M") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
  if (g === "Q") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (d.getUTCMonth() % 3), 1) / 1000;
  return Date.UTC(d.getUTCFullYear(), 0, 1) / 1000;
}

export function bucketEnd(s: number, g: Grain) {
  if (g === "D") return s;
  const d = new Date(s * 1000);
  if (g === "W") return s + 6 * SECONDS_IN_DAY;
  if (g === "M") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000 - SECONDS_IN_DAY;
  if (g === "Q") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1) / 1000 - SECONDS_IN_DAY;
  return Date.UTC(d.getUTCFullYear() + 1, 0, 1) / 1000 - SECONDS_IN_DAY;
}

/** Daily values → one row per period. Flows add up, stocks keep the period's last day. Only the current period is partial. */
export function aggregate(
  axis: StatsAxis,
  series: DailySeries[],
  kind: SeriesKind,
  g: Grain,
  fromIdx: number
): StatsRow[] {
  const rows: StatsRow[] = [];
  let cur: StatsRow | null = null;
  for (let i = fromIdx; i < axis.n; i++) {
    const b = bucketStart(axis.days[i], g);
    if (!cur || cur.d !== b) {
      cur = { d: b, p: bucketEnd(b, g) > axis.end } as StatsRow;
      rows.push(cur);
      for (const s of series) cur[s.key] = 0;
    }
    for (const s of series) {
      const v = s.arr[i];
      if ((s.kind || kind) === "stock") cur[s.key] = v;
      else cur[s.key] = (cur[s.key] as number) + v;
    }
  }
  return rows;
}

/** The rows that fall inside [from, to] (UTC seconds). A range after the last period shows the last period. */
export function sliceRows(rows: StatsRow[], g: Grain, from: number, to: number): [number, number] {
  let si = rows.findIndex((r) => bucketEnd(r.d, g) >= from);
  if (si < 0) si = rows.length - 1;
  let ei = rows.length - 1;
  while (ei > 0 && rows[ei].d > to) ei--;
  if (ei < si) ei = si;
  return [si, ei];
}

export function addArrays(n: number, ...list: DailyValues[]) {
  const out = new Float64Array(n);
  for (const a of list) for (let i = 0; i < n; i++) out[i] += a[i];
  return out;
}

/** The sum of the last `days` values, or of all of them. */
export function sumOf(a: DailyValues, days = a.length) {
  let sum = 0;
  for (let i = Math.max(0, a.length - days); i < a.length; i++) sum += a[i];
  return sum;
}

/** The change of a stock against the day before, from its second day on. */
export function netFlow(stock: DailyValues) {
  const out = new Float64Array(stock.length);
  for (let i = 1; i < stock.length; i++) out[i] = stock[i] - stock[i - 1];
  return out;
}

const WEDNESDAY = 3;
const BUYBACK_RATE_WEEKS = 4;

/**
 * The annualized buyback rate of the old Stats page's buyback dashboard: the average of the last 4 full weeks with
 * buys, × 52, ÷ total supply. Weeks run Wednesday to Tuesday (UTC), like the buyback API's: buys happen on Tuesdays,
 * so a week is full once its buy is in. Undefined with fewer than 4 such weeks.
 */
export function buybackAnnualizedRate(axis: StatsAxis, gmx: DailyValues, supply: number) {
  const weeks: number[] = [];
  let current: number | null = null;
  for (let i = 0; i < axis.n; i++) {
    const d = axis.days[i];
    const weekStart = d - ((new Date(d * 1000).getUTCDay() - WEDNESDAY + 7) % 7) * SECONDS_IN_DAY;
    // a week the axis starts in the middle of, or one that has not ended yet, is not full
    if (weekStart < axis.days[0]) continue;
    if (weekStart + 6 * SECONDS_IN_DAY > axis.end) break;
    if (weekStart !== current) {
      current = weekStart;
      weeks.push(0);
    }
    weeks[weeks.length - 1] += gmx[i];
  }
  const recent = weeks.filter((w) => w > 0).slice(-BUYBACK_RATE_WEEKS);
  if (recent.length < BUYBACK_RATE_WEEKS || !supply) return undefined;
  return ((recent.reduce((a, w) => a + w, 0) / BUYBACK_RATE_WEEKS) * 52) / supply;
}
