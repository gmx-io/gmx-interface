import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import { HttpClient } from "sdk/utils/http/http";
import type { IHttp } from "sdk/utils/http/types";

import { GMSOL_POOL_TOKEN_UNIT } from "./marketTokenPricing";

export type GmsolGlvPriceSnapshot = { snapshotTimestamp: number; minPrice: string; maxPrice: string };
type PriceRecord = { id: string; glvToken: string; glvPrice: string | null; priceTimestamp: string };
const PAGE_SIZE = 1000;
const QUERY = `query GlvPriceHistory($mint: String!, $from: DateTime!, $to: DateTime!, $limit: Int!, $offset: Int!) {
  glvPriceHourlies(where: { glvToken_eq: $mint, priceTimestamp_gte: $from, priceTimestamp_lte: $to },
    orderBy: [timestamp_ASC, id_ASC], limit: $limit, offset: $offset) {
    id glvToken glvPrice priceTimestamp
  }
}`;

// SQD stores USD20 / raw LP (9 decimals). Convert to USD30 per whole LP, and
// retain the valuation event time rather than presenting the hourly bucket as a trade.
export async function fetchGmsolGlvPriceSnapshots(
  {
    mint,
    from,
    to,
  }: {
    mint: string;
    from: number;
    to: number;
  },
  api: Pick<IHttp, "postJson"> = new HttpClient(GMSOL_GRAPHQL_URL)
): Promise<GmsolGlvPriceSnapshot[]> {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw new Error("Invalid Solana GLV history range");
  }
  const records = new Map<string, PriceRecord>();
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await api.postJson<{ data?: { glvPriceHourlies: PriceRecord[] }; errors?: { message: string }[] }>(
      "",
      {
        query: QUERY,
        variables: {
          mint,
          from: new Date(from * 1000).toISOString(),
          to: new Date(to * 1000).toISOString(),
          limit: PAGE_SIZE,
          offset,
        },
      }
    );
    if (result.errors?.length || !Array.isArray(result.data?.glvPriceHourlies)) {
      throw new Error(
        result.errors?.map((error) => error.message).join("; ") || "Solana GLV price history is unavailable"
      );
    }
    const page = result.data.glvPriceHourlies;
    const size = records.size;
    for (const record of page) {
      const previous = records.get(record.id);
      if (
        previous &&
        (previous.glvToken !== record.glvToken ||
          previous.glvPrice !== record.glvPrice ||
          previous.priceTimestamp !== record.priceTimestamp)
      )
        throw new Error("Conflicting Solana GLV history record");
      records.set(record.id, record);
    }
    if (page.length < PAGE_SIZE) break;
    if (size === records.size) throw new Error("Solana GLV price history pagination did not advance");
  }
  const prices = new Map<number, GmsolGlvPriceSnapshot>();
  for (const record of records.values()) {
    const timestamp = Date.parse(record.priceTimestamp) / 1000;
    if (record.glvToken !== mint || !Number.isSafeInteger(timestamp) || timestamp < from || timestamp > to) {
      throw new Error("Solana GLV price history identity or timestamp does not match");
    }
    if (record.glvPrice === null) continue;
    if (!/^\d+$/.test(record.glvPrice)) throw new Error("Invalid Solana GLV historical price");
    const price = gmsolUsdToAppUsd(BigInt(record.glvPrice)) * GMSOL_POOL_TOKEN_UNIT;
    if (price === 0n) continue;
    const previous = prices.get(timestamp);
    if (previous && previous.minPrice !== price.toString()) throw new Error("Conflicting Solana GLV historical prices");
    prices.set(timestamp, { snapshotTimestamp: timestamp, minPrice: price.toString(), maxPrice: price.toString() });
  }
  return [...prices.values()].sort((left, right) => left.snapshotTimestamp - right.snapshotTimestamp);
}
