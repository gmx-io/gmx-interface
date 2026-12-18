import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { HttpClient } from "sdk/utils/http/http";
import type { IHttp } from "sdk/utils/http/types";

const DAY = 86400;
const PAGE_SIZE = 1000;
// These are indexed, rolling seven-day fee returns, not returns over the chart's date range.
export type PoolFeeRate = { snapshotTimestamp: number; apr: bigint | undefined; apy: bigint | undefined };
type RateRecord = { id: string; timestamp: string; apr: string | null; apy: string | null };
type DailyRecord = RateRecord & { marketToken?: string; glvToken?: string };

function parseRate(value: string | null): bigint | undefined {
  // Preserve SQD's decimal digits, including scientific notation, before scaling to USD precision.
  const match = value?.match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
  if (!match || !Number.isFinite(Number(value))) return undefined;
  const fraction = match[2] ?? "";
  const exponent = Number(match[3] ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 308) return undefined;
  const digits = BigInt(match[1] + fraction);
  const scale = 30 + exponent - fraction.length;
  return scale >= 0 ? digits * 10n ** BigInt(scale) : digits / 10n ** BigInt(-scale);
}

function parseTimestamp(value: string) {
  const timestamp = Date.parse(value) / 1000;
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error("Invalid Solana fee metric timestamp");
  return timestamp;
}

const CURRENT_QUERY = `query PoolFeeRates($markets: [String!]!, $glvs: [String!]!, $from: DateTime!, $to: DateTime!) {
  markets: marketGmInfos(where: {id_in: $markets}, limit: 1000) { id timestamp apr apy }
  glvs: glvInfos(where: {id_in: $glvs}, limit: 1000) { id timestamp apr apy }
  marketBaselines: marketGmInfoDailies(where: {marketToken_in: $markets, timestamp_gte: $from, timestamp_lte: $to}, limit: 1000) { marketToken gmPrice7d }
  glvBaselines: glvInfoDailies(where: {glvToken_in: $glvs, timestamp_gte: $from, timestamp_lte: $to}, limit: 1000) { glvToken glvPrice7d }
}`;

export async function fetchGmsolPoolFeeRates(
  { markets, glvs, now }: { markets: string[]; glvs: string[]; now: number },
  api: Pick<IHttp, "postJson"> = new HttpClient(GMSOL_GRAPHQL_URL)
): Promise<Record<string, PoolFeeRate>> {
  if (!Number.isSafeInteger(now) || markets.length + glvs.length > 100)
    throw new Error("Invalid Solana fee rate request");
  if (!markets.length && !glvs.length) return {};
  const result = await api.postJson<{
    data?: {
      markets: RateRecord[];
      glvs: RateRecord[];
      marketBaselines: { marketToken: string; gmPrice7d: string | null }[];
      glvBaselines: { glvToken: string; glvPrice7d: string | null }[];
    };
    errors?: unknown[];
  }>("", {
    query: CURRENT_QUERY,
    variables: {
      markets,
      glvs,
      from: new Date((now - 8 * DAY) * 1000).toISOString(),
      to: new Date((now - 7 * DAY) * 1000).toISOString(),
    },
  });
  const data = result.data;
  if (
    result.errors?.length ||
    !data ||
    ![data.markets, data.glvs, data.marketBaselines, data.glvBaselines].every(Array.isArray)
  ) {
    throw new Error("Solana pool fee rates are unavailable");
  }
  const rates: Record<string, PoolFeeRate> = {};
  for (const [records, addresses, baselines] of [
    [
      data.markets,
      markets,
      data.marketBaselines
        .filter((row) => row.gmPrice7d && /^\d+$/.test(row.gmPrice7d) && BigInt(row.gmPrice7d) > 0n)
        .map((row) => row.marketToken),
    ],
    [
      data.glvs,
      glvs,
      data.glvBaselines
        .filter((row) => row.glvPrice7d && /^\d+$/.test(row.glvPrice7d) && BigInt(row.glvPrice7d) > 0n)
        .map((row) => row.glvToken),
    ],
  ] as const) {
    for (const row of records) {
      if (!addresses.includes(row.id) || rates[row.id]) throw new Error("Unexpected Solana pool fee rate identity");
      const snapshotTimestamp = parseTimestamp(row.timestamp);
      // The upstream updates roughly every ten minutes. A stopped indexer must not supply a current projection.
      if (snapshotTimestamp > now || now - snapshotTimestamp > 3600) continue;
      // SQD extrapolates new pools from five minutes when a baseline is missing. Do not use that fallback.
      if (!baselines.includes(row.id)) continue;
      rates[row.id] = { snapshotTimestamp, apr: parseRate(row.apr), apy: parseRate(row.apy) };
    }
  }
  return rates;
}

export async function fetchGmsolPoolAprHistory(
  { mint, isGlv, from, to }: { mint: string; isGlv: boolean; from: number; to: number },
  api: Pick<IHttp, "postJson"> = new HttpClient(GMSOL_GRAPHQL_URL)
): Promise<PoolFeeRate[]> {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw new Error("Invalid Solana fee history range");
  }
  const queryFrom = Math.max(0, from - 8 * DAY);
  const entity = isGlv ? "glvInfoDailies" : "marketGmInfoDailies";
  const token = isGlv ? "glvToken" : "marketToken";
  const query = `query PoolAprHistory($mint: String!, $from: DateTime!, $to: DateTime!, $limit: Int!, $offset: Int!) {
    rows: ${entity}(where: {${token}_eq: $mint, timestamp_gte: $from, timestamp_lte: $to},
      orderBy: [timestamp_ASC, id_ASC], limit: $limit, offset: $offset) { id ${token} timestamp apr apy }
  }`;
  const records = new Map<string, DailyRecord>();
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await api.postJson<{ data?: { rows: DailyRecord[] }; errors?: unknown[] }>("", {
      query,
      variables: {
        mint,
        from: new Date(queryFrom * 1000).toISOString(),
        to: new Date(to * 1000).toISOString(),
        limit: PAGE_SIZE,
        offset,
      },
    });
    if (result.errors?.length || !Array.isArray(result.data?.rows))
      throw new Error("Solana pool fee history is unavailable");
    const page = result.data.rows;
    const previousSize = records.size;
    for (const row of page) {
      const timestamp = parseTimestamp(row.timestamp);
      if (row[token] !== mint || timestamp < queryFrom || timestamp > to)
        throw new Error("Unexpected Solana fee history identity or range");
      const previous = records.get(row.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(row))
        throw new Error("Conflicting Solana fee history record");
      records.set(row.id, row);
    }
    if (page.length < PAGE_SIZE) break;
    if (previousSize === records.size) throw new Error("Solana fee history pagination did not advance");
  }
  const points = new Map<number, PoolFeeRate>();
  const timestamps = [...records.values()].map((row) => parseTimestamp(row.timestamp));
  for (const row of records.values()) {
    const snapshotTimestamp = parseTimestamp(row.timestamp);
    if (
      snapshotTimestamp < from ||
      !timestamps.some((time) => time <= snapshotTimestamp - 7 * DAY && time >= snapshotTimestamp - 8 * DAY)
    )
      continue;
    const point = { snapshotTimestamp, apr: parseRate(row.apr), apy: parseRate(row.apy) };
    const previous = points.get(snapshotTimestamp);
    if (previous && (previous.apr !== point.apr || previous.apy !== point.apy))
      throw new Error("Conflicting Solana fee history values");
    points.set(snapshotTimestamp, point);
  }
  return [...points.values()].sort((a, b) => a.snapshotTimestamp - b.snapshotTimestamp);
}
