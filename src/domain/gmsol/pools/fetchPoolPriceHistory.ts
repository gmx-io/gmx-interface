import { GMSOL_GRAPHQL_URL } from "config/indexers";
import type { PerformanceSnapshot } from "domain/synthetics/markets/usePerformanceSnapshots";
import { gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import { HttpClient } from "sdk/utils/http/http";
import type { IHttp } from "sdk/utils/http/types";
import { numberToBigint } from "sdk/utils/numbers";

import { GMSOL_POOL_TOKEN_UNIT } from "./marketTokenPricing";

const DAY = 86400;
const PAGE_SIZE = 1000;
type TimedRow = { timestamp: string };
type PoolPriceRow = TimedRow & { price: string | null };
type BenchmarkRow = TimedRow & { longTokenPrice: string | null; shortTokenPrice: string | null };
type HistoryRange = { mint: string; from: number; to: number };

export async function fetchGmsolGmPriceSnapshots(
  range: HistoryRange,
  api: Pick<IHttp, "postJson"> = new HttpClient(GMSOL_GRAPHQL_URL)
) {
  const prices = await fetchPoolPrices(range, false, api);
  return [...prices].map(([snapshotTimestamp, rawPrice]) => {
    const price = (gmsolUsdToAppUsd(rawPrice) * GMSOL_POOL_TOKEN_UNIT).toString();
    return { snapshotTimestamp, minPrice: price, maxPrice: price };
  });
}

export async function fetchGmsolPoolPerformance(
  { benchmarkMarket, isGlv, ...range }: HistoryRange & { benchmarkMarket: string; isGlv: boolean },
  api: Pick<IHttp, "postJson"> = new HttpClient(GMSOL_GRAPHQL_URL)
): Promise<{ snapshots: PerformanceSnapshot[]; annualized?: bigint }> {
  const [prices, benchmarks] = await Promise.all([
    fetchPoolPrices(range, isGlv, api),
    fetchRows<BenchmarkRow>(
      { ...range, mint: benchmarkMarket },
      "marketTokenPriceHourlies",
      "marketToken",
      "longTokenPrice shortTokenPrice",
      api
    ),
  ]);
  const dailyBenchmark = new Map<number, { long: bigint; short: bigint }>();
  for (const row of benchmarks) {
    const day = Math.floor(Date.parse(row.timestamp) / 1000 / DAY) * DAY;
    const long = parsePositive(row.longTokenPrice);
    const short = parsePositive(row.shortTokenPrice);
    // Rows are ascending. The last record determines the day's availability.
    if (long === undefined || short === undefined) dailyBenchmark.delete(day);
    else dailyBenchmark.set(day, { long, short });
  }
  const joined = [...prices].flatMap(([day, price]) => {
    const benchmark = dailyBenchmark.get(day);
    return benchmark ? [{ day, price, ...benchmark }] : [];
  });
  if (joined.length < 2) return { snapshots: [] };
  const start = joined[0];
  const values = joined.map((point) => {
    const priceRatio = Number(point.price) / Number(start.price);
    const benchmarkRatio = Math.sqrt(
      (Number(point.long) / Number(start.long)) * (Number(point.short) / Number(start.short))
    );
    return priceRatio - benchmarkRatio;
  });
  const durationDays = (joined[joined.length - 1].day - start.day) / DAY + 1;
  const annualized = (values[values.length - 1] * 365) / durationDays;
  if (!Number.isFinite(annualized) || values.some((value) => !Number.isFinite(value))) return { snapshots: [] };
  return {
    snapshots: joined.map(({ day }, index) => ({
      snapshotTimestamp: day,
      performance: numberToBigint(values[index], 30),
    })),
    annualized: numberToBigint(annualized, 30),
  };
}

async function fetchPoolPrices(range: HistoryRange, isGlv: boolean, api: Pick<IHttp, "postJson">) {
  const rows = await fetchRows<PoolPriceRow>(
    range,
    isGlv ? "glvPriceDailies" : "marketGmPriceDailies",
    isGlv ? "glvToken" : "marketToken",
    isGlv ? "price: glvPriceNow" : "price: gmPriceNow",
    api
  );
  const prices = new Map<number, bigint>();
  for (const row of rows) {
    const day = Math.floor(Date.parse(row.timestamp) / 1000 / DAY) * DAY;
    const price = parsePositive(row.price);
    if (price === undefined) prices.delete(day);
    else prices.set(day, price);
  }
  return prices;
}

function parsePositive(value: string | null) {
  if (value === null || !/^\d+$/.test(value)) return;
  const parsed = BigInt(value);
  return parsed > 0n ? parsed : undefined;
}

async function fetchRows<Row extends TimedRow>(
  { mint, from, to }: HistoryRange,
  entity: string,
  token: string,
  fields: string,
  api: Pick<IHttp, "postJson">
) {
  const query = `query PoolPriceHistory($mint: String!, $from: DateTime!, $to: DateTime!, $offset: Int!) {
    rows: ${entity}(where: {${token}_eq: $mint, timestamp_gte: $from, timestamp_lte: $to},
      orderBy: [timestamp_ASC, id_ASC], limit: ${PAGE_SIZE}, offset: $offset) { id mint: ${token} timestamp ${fields} }
  }`;
  const rows = new Map<string, Row>();
  const start = new Date(from * 1000).toISOString();
  const end = new Date(to * 1000).toISOString();
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await api.postJson<{ data?: { rows: (Row & { id: string; mint: string })[] }; errors?: unknown[] }>(
      "",
      { query, variables: { mint, from: start, to: end, offset } }
    );
    const page = result.data?.rows;
    if (result.errors?.length || !Array.isArray(page)) throw new Error("Solana pool price history is unavailable");
    for (const row of page) {
      const timestamp = Date.parse(row.timestamp) / 1000;
      if (row.mint !== mint || !Number.isFinite(timestamp) || timestamp < from || timestamp > to || rows.has(row.id)) {
        throw new Error("Unexpected Solana pool price history record");
      }
      rows.set(row.id, row);
    }
    if (page.length < PAGE_SIZE) return [...rows.values()];
  }
}
