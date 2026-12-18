import { describe, expect, it } from "vitest";

import { fetchGmsolGlvPriceSnapshots } from "../fetchGlvPriceSnapshots";

const mint = "7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu";
const from = Date.parse("2026-11-01T00:00:00Z") / 1000;
const to = Date.parse("2026-12-01T00:00:00Z") / 1000;
const record = { id: "hour-1", glvToken: mint, priceTimestamp: "2026-11-29T11:00:56Z", glvPrice: "126006292827" };
const api = (records: unknown[], errors?: { message: string }[]) => ({
  postJson: async <T>() => ({ data: { glvPriceHourlies: records }, errors }) as T,
});

describe("Solana GLV historical valuations", () => {
  it("converts raw LP prices to USD30 and retains sparse event times without filling gaps", async () => {
    const result = await fetchGmsolGlvPriceSnapshots(
      { mint, from, to },
      api([
        record,
        { ...record, id: "missing", glvPrice: null },
        { ...record, id: "duplicate" },
        { ...record, id: "earlier", priceTimestamp: "2026-11-03T01:02:03Z", glvPrice: "185021433439" },
      ])
    );
    expect(result).toEqual([
      {
        snapshotTimestamp: Date.parse("2026-11-03T01:02:03Z") / 1000,
        minPrice: "1850214334390000000000000000000",
        maxPrice: "1850214334390000000000000000000",
      },
      {
        snapshotTimestamp: Date.parse(record.priceTimestamp) / 1000,
        minPrice: "1260062928270000000000000000000",
        maxPrice: "1260062928270000000000000000000",
      },
    ]);
    expect(await fetchGmsolGlvPriceSnapshots({ mint, from, to }, api([]))).toEqual([]);
  });

  it("rejects wrong-mint, malformed, out-of-range and conflicting values instead of reporting empty history", async () => {
    for (const changed of [
      { ...record, glvToken: "other" },
      { ...record, priceTimestamp: "invalid" },
      { ...record, priceTimestamp: "2026-10-01T00:00:00Z" },
      { ...record, glvPrice: "1.2" },
      { ...record, glvPrice: "-1" },
    ])
      await expect(fetchGmsolGlvPriceSnapshots({ mint, from, to }, api([changed]))).rejects.toThrow();
    await expect(
      fetchGmsolGlvPriceSnapshots({ mint, from, to }, api([record, { ...record, id: "conflict", glvPrice: "1" }]))
    ).rejects.toThrow("Conflicting");
    await expect(
      fetchGmsolGlvPriceSnapshots({ mint, from, to }, api([], [{ message: "Indexer unavailable" }]))
    ).rejects.toThrow("Indexer unavailable");
  });
  it("reads beyond a full page and rejects repeated or conflicting pages instead of truncating history", async () => {
    const page = Array.from({ length: 1000 }, (_, index) => ({ ...record, id: String(index) }));
    let count = 0;
    const next = { ...record, id: "next", priceTimestamp: "2026-11-30T11:00:00Z" };
    const result = await fetchGmsolGlvPriceSnapshots(
      { mint, from, to },
      {
        postJson: async <T>() => ({ data: { glvPriceHourlies: count++ === 0 ? page : [next] } }) as T,
      }
    );
    expect(result.map((point) => point.snapshotTimestamp)).toEqual([
      Date.parse(record.priceTimestamp) / 1000,
      Date.parse(next.priceTimestamp) / 1000,
    ]);
    await expect(fetchGmsolGlvPriceSnapshots({ mint, from, to }, api(page))).rejects.toThrow("did not advance");
    await expect(
      fetchGmsolGlvPriceSnapshots({ mint, from, to }, api([record, { ...record, glvPrice: "1" }]))
    ).rejects.toThrow("Conflicting");
  });
});
