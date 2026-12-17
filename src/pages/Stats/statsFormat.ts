import { format } from "date-fns";

import { USD_DECIMALS } from "config/factors";
import type { Grain } from "domain/stats/statsPage/dailySeries";
import { SECONDS_IN_DAY, UTC_DATE_FORMAT_OPTIONS } from "lib/dates";
import { formatBigUsd, formatNumberHuman, formatPercentage, numberToBigint, numberWithCommas } from "lib/numbers";

/* Numbers and dates of the Stats page, written with the app's formatters. */

export type Unit = "usd" | "count" | "gmx" | "esgmx";

/** 0 decimals below 1,000 and from 10 of a unit on ("12M"), 1 below that ("1.5M"). */
function compactDecimals(value: number) {
  const abs = Math.abs(value);
  if (abs < 1000) return 0;
  const unit = abs >= 1e9 ? 1e9 : abs >= 1e6 ? 1e6 : 1e3;
  return abs >= unit * 10 ? 0 : 1;
}

/** A short amount, like "$826.20M": formatNumberHuman with the design's capital K, M and B. */
export function formatCompact(value: number, unit: Unit, displayDecimals?: number) {
  return formatNumberHuman(value, unit === "usd", displayDecimals ?? compactDecimals(value)).toUpperCase();
}

const SUFFIX: Partial<Record<Unit, string>> = { gmx: " GMX", esgmx: " esGMX" };

/** A full amount, like "$1,234,567" or "1,234 GMX". */
export function formatFull(value: number, unit: Unit) {
  const finite = Number.isFinite(value) ? value : 0;
  if (unit === "usd") return formatBigUsd(numberToBigint(finite, USD_DECIMALS), { displayDecimals: 0 });
  return numberWithCommas(Math.round(finite)) + (SUFFIX[unit] ?? "");
}

const toBasisPoints = (percent: number) => BigInt(Math.round(Number.isFinite(percent) ? percent * 100 : 0));

/** A share, like "12.3%". */
export function formatShare(percent: number) {
  return formatPercentage(toBasisPoints(percent), { displayDecimals: 1 })!;
}

/** A change with its sign, like "+0.30%". */
export function formatChange(percent: number) {
  return formatPercentage(toBasisPoints(percent), { signed: true, displayDecimals: 2 })!;
}

export const pctChange = (a: number, b: number) => (b ? (a / b - 1) * 100 : 0);

/** A period's label in UTC, like the app's other charts. long = full dates, for tooltips and tables. */
export function formatPeriod(ts: number, g: Grain, long?: boolean) {
  const ms = ts * 1000;
  if (g === "Y") return format(ms, "yyyy", UTC_DATE_FORMAT_OPTIONS);
  if (g === "Q") return format(ms, "QQQ yyyy", UTC_DATE_FORMAT_OPTIONS);
  if (g === "M") return format(ms, long ? "MMM yyyy" : "MMM ''yy", UTC_DATE_FORMAT_OPTIONS);
  if (g === "W" && long) {
    const end = ms + 6 * SECONDS_IN_DAY * 1000;
    return format(ms, "MMM d", UTC_DATE_FORMAT_OPTIONS) + " – " + format(end, "MMM d, yyyy", UTC_DATE_FORMAT_OPTIONS);
  }
  return format(ms, long ? "MMM d, yyyy" : "MMM d", UTC_DATE_FORMAT_OPTIONS);
}

/** A snapshot's time in UTC, like "Nov 25, 2026 17:30". */
export function formatSnapshotTime(ts: number) {
  return format(ts * 1000, "MMM d, yyyy HH:mm", UTC_DATE_FORMAT_OPTIONS);
}
