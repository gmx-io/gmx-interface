// Tester for the DES-93 design review (trader profile period buttons): sample data for a placeholder trader,
// shown only outside gmx.io. Local only, never merged.
import { useMemo, useSyncExternalStore } from "react";

import { isDevelopment } from "config/env";
import { USD_DECIMALS } from "config/factors";
import type { PnlSummaryPoint } from "domain/synthetics/accountStats/usePnlSummaryData";
import { getEmptyPnlSummaryData } from "domain/synthetics/accountStats/usePnlSummaryData";
import { SECONDS_IN_DAY } from "lib/dates";
import { bigintToNumber } from "lib/numbers";

import { formatPnlChartCompactDate, formatPnlChartDate } from "../DailyAndCumulativePnL.utils";
import type { PnlHistoricalData } from "../usePnlHistoricalData";

export type TraderDatesTesterScenario = "sample" | "big" | "empty" | "loading" | "live";
export type TraderDatesTesterPosition = { x: number; y: number };

type Store = {
  scenario: TraderDatesTesterScenario;
  isCollapsed: boolean;
  // Top-left corner in viewport px after the Tester is dragged; undefined = default corner.
  position?: TraderDatesTesterPosition;
};

const PARAM = "traderDatesTester";
const STORAGE_KEY = "trader-dates-tester-state-v1";
const DEFAULT_STORE: Store = { scenario: "sample", isCollapsed: false };

/** An obvious placeholder trader for the PM link; not a real wallet. */
export const TRADER_DATES_TESTER_PLACEHOLDER = "0x1234567890abcdef1234567890abcdef12345678";

export const isTraderDatesTesterAllowed = typeof window !== "undefined" && isDevelopment();

function readStored(): Store {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULT_STORE, ...JSON.parse(raw) };
  } catch {
    // Storage can be blocked; fall back to defaults.
  }
  return DEFAULT_STORE;
}

function save(next: Store) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors; the Tester still works for this visit.
  }
}

// ?traderDatesTester=1 opens the Tester (sample data unless another state was picked before) and is then
// removed from the address bar, so the link the PM shares stays clean.
function bootstrap(): Store {
  const stored = readStored();
  if (!isTraderDatesTesterAllowed) return stored;

  const url = new URL(window.location.href);
  if (!url.searchParams.has(PARAM)) return stored;

  const next = { ...stored, isCollapsed: false };
  save(next);
  url.searchParams.delete(PARAM);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  return next;
}

let store: Store | undefined;
const listeners = new Set<() => void>();

function getStore(): Store {
  if (!store) store = typeof window === "undefined" ? DEFAULT_STORE : bootstrap();
  return store;
}

export function setTraderDatesTester(patch: Partial<Store>) {
  store = { ...getStore(), ...patch };
  save(store);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTraderDatesTester(): Store {
  return useSyncExternalStore(subscribe, getStore, getStore);
}

// ---------- sample data ----------

const DAYS = 520;
const USD = 10n ** BigInt(USD_DECIMALS);
const toUsd = (value: number) => (BigInt(Math.round(value * 100)) * USD) / 100n;

function utcTodayStart() {
  return Math.trunc(Date.now() / 1000 / SECONDS_IN_DAY) * SECONDS_IN_DAY;
}

// A fixed pseudo-random walk, so every visit shows the same numbers.
function dailyPnl(scale: number) {
  let seed = 93;
  const next = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const today = utcTodayStart();
  return Array.from({ length: DAYS }, (_, index) => {
    const timestamp = today - (DAYS - 1 - index) * SECONDS_IN_DAY;
    const isTradingDay = next() > 0.28;
    const pnl = isTradingDay ? (next() - 0.46) * 900 * scale : 0;
    const volume = isTradingDay ? (8_000 + next() * 60_000) * scale : 0;
    return { timestamp, pnl, volume, trades: isTradingDay ? 1 + Math.floor(next() * 6) : 0 };
  });
}

function sumSince(days: ReturnType<typeof dailyPnl>, from: number, to: number) {
  const inRange = days.filter((day) => day.timestamp >= from && day.timestamp <= to);
  const pnl = inRange.reduce((total, day) => total + day.pnl, 0);
  const volume = inRange.reduce((total, day) => total + day.volume, 0);
  const trades = inRange.reduce((total, day) => total + day.trades, 0);
  const wins = Math.round(trades * (pnl >= 0 ? 0.56 : 0.44));
  return { pnl, volume, wins, losses: trades - wins };
}

function summaryRow(
  bucketLabel: PnlSummaryPoint["bucketLabel"],
  { pnl, volume, wins, losses }: ReturnType<typeof sumSince>,
  ranks?: { volume: number; pnlUsd: number; pnlBps: number }
): PnlSummaryPoint {
  const usedCapital = Math.max(2_500, volume / 9);
  const fees = { open: volume * 0.0003, close: volume * 0.0003, borrow: volume * 0.0001, funding: volume * 0.00005 };
  const feesTotal = fees.open + fees.close + fees.borrow + fees.funding;
  return {
    ...getEmptyPnlSummaryData()[0],
    bucketLabel,
    volume: toUsd(volume),
    pnlUsd: toUsd(pnl),
    pnlBps: BigInt(Math.round((pnl / usedCapital) * 10_000)),
    wins,
    losses,
    winsLossesRatioBps: wins + losses > 0 ? BigInt(Math.round((wins / (wins + losses)) * 10_000)) : undefined,
    usedCapitalUsd: toUsd(usedCapital),
    volumeRank: ranks?.volume,
    pnlUsdRank: ranks?.pnlUsd,
    pnlBpsRank: ranks?.pnlBps,
    realizedBasePnlUsd: toUsd(pnl + feesTotal),
    openFeesUsd: toUsd(-fees.open),
    closeFeesUsd: toUsd(-fees.close),
    borrowingFeesUsd: toUsd(-fees.borrow),
    negativeFundingFeesUsd: toUsd(-fees.funding),
  };
}

function sampleSummary(scale: number): PnlSummaryPoint[] {
  const days = dailyPnl(scale);
  const today = utcTodayStart();
  const yearStart = Date.UTC(new Date().getUTCFullYear(), 0, 1) / 1000;
  return [
    summaryRow("today", sumSince(days, today, today)),
    summaryRow("yesterday", sumSince(days, today - SECONDS_IN_DAY, today - SECONDS_IN_DAY)),
    summaryRow("week", sumSince(days, today - 7 * SECONDS_IN_DAY, today), { volume: 87, pnlUsd: 142, pnlBps: 65 }),
    summaryRow("month", sumSince(days, today - 30 * SECONDS_IN_DAY, today), { volume: 211, pnlUsd: 98, pnlBps: 120 }),
    summaryRow("year", sumSince(days, yearStart, today)),
    summaryRow("all", sumSince(days, 0, today)),
  ];
}

function sampleHistory(scale: number, fromTimestamp: number | undefined, toTimestamp: number | undefined) {
  const days = dailyPnl(scale).filter(
    (day) =>
      (fromTimestamp === undefined || day.timestamp >= fromTimestamp) &&
      (toTimestamp === undefined || day.timestamp <= toTimestamp)
  );
  let cumulative = 0;
  return days.map((day) => {
    cumulative += day.pnl;
    const pnl = toUsd(day.pnl);
    const cumulativePnl = toUsd(cumulative);
    return {
      timestamp: day.timestamp,
      date: formatPnlChartDate(day.timestamp),
      dateCompact: formatPnlChartCompactDate(day.timestamp),
      pnl,
      pnlFloat: bigintToNumber(pnl, USD_DECIMALS),
      cumulativePnl,
      cumulativePnlFloat: bigintToNumber(cumulativePnl, USD_DECIMALS),
    };
  }) as unknown as PnlHistoricalData;
}

const SCALE: Record<Exclude<TraderDatesTesterScenario, "live">, number> = {
  sample: 1,
  big: 25_000,
  empty: 0,
  loading: 1,
};

type QueryResult<T> = { data: T; error: unknown; loading: boolean };

/** Hook-in for the "General performance details" table: sample rows in every state except Live. */
export function useTraderDatesTesterSummary<T extends QueryResult<PnlSummaryPoint[]>>(real: T): T {
  const { scenario } = useTraderDatesTester();
  return useMemo(() => {
    if (!isTraderDatesTesterAllowed || scenario === "live") return real;
    if (scenario === "loading") return { ...real, data: [], error: undefined, loading: true };
    if (scenario === "empty") return { ...real, data: getEmptyPnlSummaryData(), error: undefined, loading: false };
    return { ...real, data: sampleSummary(SCALE[scenario]), error: undefined, loading: false };
  }, [real, scenario]);
}

/** Hook-in for the "Daily and cumulative PnL" chart: the same sample days, cut to the picked period. */
export function useTraderDatesTesterHistory<T extends QueryResult<PnlHistoricalData>>(
  real: T,
  fromTimestamp: number | undefined,
  toTimestamp: number | undefined
): T {
  const { scenario } = useTraderDatesTester();
  return useMemo(() => {
    if (!isTraderDatesTesterAllowed || scenario === "live") return real;
    if (scenario === "loading") return { ...real, data: [] as unknown as PnlHistoricalData, loading: true };
    if (scenario === "empty") return { ...real, data: [] as unknown as PnlHistoricalData, loading: false };
    return {
      ...real,
      data: sampleHistory(SCALE[scenario], fromTimestamp, toTimestamp),
      error: undefined,
      loading: false,
    };
  }, [real, scenario, fromTimestamp, toTimestamp]);
}
