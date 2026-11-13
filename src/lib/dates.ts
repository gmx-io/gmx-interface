import { tz } from "@date-fns/tz";
import { i18n } from "@lingui/core";
import { t } from "@lingui/macro";
import { format as formatDateFn, isToday, isYesterday, set as setTime } from "date-fns";
import { useMemo, useState } from "react";

export type DateRange = [startDate: Date | undefined, endDate: Date | undefined];
export type SetDateRange = (dateRange: DateRange) => void;

export const UTC_DATE_FORMAT_OPTIONS = { in: tz("UTC") };

export const SECONDS_IN_DAY = 86400;
export const ONE_YEAR_SECONDS = SECONDS_IN_DAY * 365;
export const DAY_MS = SECONDS_IN_DAY * 1000;

type DateFormatOptions = {
  timezone?: "utc" | "device";
};

function getDateFormatOptions(options?: DateFormatOptions) {
  return options?.timezone === "utc" ? UTC_DATE_FORMAT_OPTIONS : undefined;
}

export function formatDateTime(time: number, options?: DateFormatOptions) {
  return formatDateFn(time * 1000, "dd MMM yyyy, h:mm a", getDateFormatOptions(options));
}

// with seconds: a delayed order change takes effect a few seconds after its request
export function formatTimeOfDay(time: number) {
  return formatDateFn(time * 1000, "h:mm:ss a");
}

export function formatDate(time: number, options?: DateFormatOptions) {
  return formatDateFn(time * 1000, "dd MMM yyyy", getDateFormatOptions(options));
}

export function formatDateCompact(time: number, options?: DateFormatOptions) {
  return formatDateFn(time * 1000, "dd/MM", getDateFormatOptions(options));
}

export function formatMonthDay(time: number, options?: DateFormatOptions) {
  return formatDateFn(time * 1000, "MMM\u00a0d", getDateFormatOptions(options));
}

export function formatDayMonthYear(time: number, options?: DateFormatOptions) {
  return formatDateFn(time * 1000, "d MMM yyyy", getDateFormatOptions(options));
}

export function formatDateRange(start: number, end: number, options?: DateFormatOptions) {
  const formatOptions = getDateFormatOptions(options);
  const isSameYear =
    formatDateFn(start * 1000, "yyyy", formatOptions) === formatDateFn(end * 1000, "yyyy", formatOptions);
  const startDate = isSameYear
    ? formatDateFn(start * 1000, "d MMM", formatOptions)
    : formatDayMonthYear(start, options);

  return `${startDate} – ${formatDayMonthYear(end, options)}`;
}

function formatDateWithComma(time: number) {
  return formatDateFn(time * 1000, "MMM dd, yyyy");
}

export function formatRelativeDateWithComma(time: number) {
  if (isToday(time * 1000)) {
    return t`Today`;
  }

  if (isYesterday(time * 1000)) {
    return t`Yesterday`;
  }

  return formatDateWithComma(time);
}

/** "2 days ago"; style "narrow" gives the short form, e.g. "59m ago", "3h ago", "2d ago" */
export function formatTimeAgo(timeMs: number, nowMs = Date.now(), style: Intl.RelativeTimeFormatStyle = "long") {
  const seconds = Math.max(0, Math.round((nowMs - timeMs) / 1000));
  const minutes = Math.round(seconds / 60);
  const hours = Math.round(seconds / 3600);
  // Pick the unit after rounding, so 59m30s reads "1 hour ago", not "60 minutes ago"
  const [value, unit]: [number, Intl.RelativeTimeFormatUnit] =
    seconds < 60
      ? [seconds, "second"]
      : minutes < 60
        ? [minutes, "minute"]
        : hours < 24
          ? [hours, "hour"]
          : [Math.round(seconds / SECONDS_IN_DAY), "day"];

  const locale = i18n.locale || undefined;
  const text = new Intl.RelativeTimeFormat(locale, { numeric: "always", style }).format(-value, unit);
  // Some languages' narrow form has no "ago" and reads like a negative number ("-2 j"): use their short form
  if (style === "narrow" && /^[-−]/.test(text)) {
    return new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" }).format(-value, unit);
  }
  return text;
}

export function formatTVDate(date: Date) {
  return formatDateFn(date, "dd MMM yyyy");
}

export function formatTVTime(date: Date) {
  return formatDateFn(date, "HH:mm");
}

export function isValidTimestamp(timestamp: any) {
  return new Date(timestamp).getTime() > 0;
}

export function getTimestampByDaysAgo(daysAgo: number) {
  return Math.floor(Date.now() / 1000 / 86400) * 86400 - daysAgo * 24 * 60 * 60;
}

export function getDaysAgo(timestamp: number) {
  const diff = Date.now() / 1000 - timestamp;
  return Math.floor(diff / 86400);
}

export function toUtcDayStartByCalendarDate(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 1000;
}

export function toUtcDayEndByCalendarDate(date: Date) {
  return toUtcDayStartByCalendarDate(date) + SECONDS_IN_DAY - 1;
}

export function toCalendarDateByUtcDay(date: Date) {
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function toSeconds(date: Date) {
  return Math.round(date.getTime() / 1000);
}

const START_OF_DAY_DURATION = {
  hours: 0,
  minutes: 0,
  seconds: 0,
  milliseconds: 0,
};

const INCLUDING_CURRENT_DAY_DURATION = {
  hours: 23,
  minutes: 59,
  seconds: 59,
  milliseconds: 0,
};

export function normalizeDateRange<S extends Date | undefined, E extends Date | undefined>(
  start: S,
  end: E
): [S extends Date ? number : undefined, E extends Date ? number : undefined] {
  const fromTxTimestamp = start ? toSeconds(setTime(start, START_OF_DAY_DURATION)) : undefined;
  const toTxTimestamp = end ? toSeconds(setTime(end, INCLUDING_CURRENT_DAY_DURATION)) : undefined;

  return [fromTxTimestamp, toTxTimestamp] as [S extends Date ? number : undefined, E extends Date ? number : undefined];
}

export function normalizeDateRangeToUtcBucketDays<S extends Date | undefined, E extends Date | undefined>(
  start: S,
  end: E
): [S extends Date ? number : undefined, E extends Date ? number : undefined] {
  const fromTxTimestamp = start ? getUtcDayStartTimestamp(start) : undefined;
  const toTxTimestamp = end ? getUtcDayStartTimestamp(end) : undefined;

  return [fromTxTimestamp, toTxTimestamp] as [S extends Date ? number : undefined, E extends Date ? number : undefined];
}

export function normalizeDateRangeToUtcDays<S extends Date | undefined, E extends Date | undefined>(
  start: S,
  end: E
): [S extends Date ? number : undefined, E extends Date ? number : undefined] {
  const fromTxTimestamp = start ? getUtcDayStartTimestamp(start) : undefined;
  const toTxTimestamp = end ? getUtcDayEndTimestamp(end) : undefined;

  return [fromTxTimestamp, toTxTimestamp] as [S extends Date ? number : undefined, E extends Date ? number : undefined];
}

/**
 * Normalizes timestamps to start of the day and end of the day respectively
 */
export function useNormalizeDateRange(
  start: Date | undefined,
  end: Date | undefined
): [number | undefined, number | undefined] {
  const [fromTxTimestamp, toTxTimestamp] = useMemo(() => normalizeDateRange(start, end), [start, end]);
  return [fromTxTimestamp, toTxTimestamp];
}

/**
 * By default, the date range is undefined
 */
export function useDateRange() {
  const [dateRange, setDateRange] = useState<DateRange>([undefined, undefined]);

  const startDate = dateRange[0];
  const endDate = dateRange[1];

  return [startDate, endDate, setDateRange] as const;
}

function floorTimestamp(timestamp: number, period: "day" | "hour") {
  const delimiter = period === "day" ? 86400 : 3600;
  return Math.floor(timestamp / delimiter) * delimiter;
}

function getUtcDayStartTimestamp(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 1000;
}

function getUtcDayEndTimestamp(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59) / 1000;
}

function getTodayStart() {
  return floorTimestamp(Date.now() / 1000, "day");
}

function getYearStart() {
  return Date.UTC(new Date().getUTCFullYear(), 0, 1) / 1000;
}

export function getTimePeriodsInSeconds() {
  const todayStart = getTodayStart();
  const todayEnd = todayStart + SECONDS_IN_DAY;
  const yearStart = getYearStart();

  return {
    today: [todayStart, todayEnd],
    yesterday: [todayStart - 1 * SECONDS_IN_DAY, todayStart],
    week: [todayStart - 7 * SECONDS_IN_DAY, todayEnd],
    last14Days: [todayStart - 14 * SECONDS_IN_DAY, todayEnd],
    month: [todayStart - 30 * SECONDS_IN_DAY, todayEnd],
    year: [yearStart, todayEnd],
  };
}

export function getTimeframeLabel(timeframe: { from: number; to: number | undefined }, locale: string): string | null {
  if (!timeframe.to) return null;

  const fmt = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return fmt.formatRange(new Date(timeframe.from * 1000), new Date(timeframe.to * 1000));
}
