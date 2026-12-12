import { describe, expect, it } from "vitest";

import type { IHttp } from "sdk/utils/http/types";

import { fetchGmsolPoolPeriodApy } from "../fetchPoolPeriodApy";
import { fetchGmsolGmPriceSnapshots, fetchGmsolPoolPerformance } from "../fetchPoolPriceHistory";

const gm = "4HyjCC5z16bLadT2NhM9bzqFJb6NuRDmGdcDtEJZUctj";
const glv = "7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu";
const seconds = (date: string) => Date.parse(date) / 1000;
const decimal = (value: bigint | undefined) => (value === undefined ? undefined : Number(value) / 1e30);

type Request = { query: string; variables: Record<string, string | number | string[]> };

function client(reply: (request: Request) => unknown): Pick<IHttp, "postJson"> {
  return { postJson: async <T>(_url: string, request: unknown) => ({ data: reply(request as Request) }) as T };
}

describe("Solana pool historical metrics", () => {
  it("annualizes each window using its cumulative fees, preserving zero and rejecting invalid baselines", async () => {
    const end = "2026-12-08T12:00:00Z";
    const request = { markets: [gm], glvs: [glv], now: seconds(end) };
    for (const [period, day, expected] of [
      ["30d", "2026-11-08", 0.1286952941593925],
      ["90d", "2026-09-09", 0.041179410924314874],
      ["180d", "2026-06-11", 0.020381992649965763],
      ["total", "2025-12-08", 0.01],
    ] as const) {
      const result = await fetchGmsolPoolPeriodApy(
        { ...request, period },
        client(({ variables }) => {
          const [mint] = variables.mints as string[];
          expect(variables.day).toBe(period === "total" ? undefined : `${day}T00:00:00.000Z`);
          return {
            current: [{ id: mint, timestamp: end, fees: mint === gm ? "101" : "100" }],
            b0: [{ timestamp: `${day}T00:00:00Z`, updateTime: `${day}T12:00:00Z`, fees: "100", price: "100" }],
          };
        })
      );
      expect(decimal(result[gm])).toBeCloseTo(expected, 9);
      expect(result[glv]).toBe(0n);
    }
    for (const baseline of [
      [],
      [{ timestamp: "2026-11-09T00:00:00Z", updateTime: "2026-11-09T12:00:00Z", fees: "100", price: "100" }],
      [{ timestamp: "2026-11-08T00:00:00Z", updateTime: "2026-11-08T12:00:00Z", fees: "102", price: "100" }],
    ]) {
      const api = client(() => ({ current: [{ id: gm, timestamp: end, fees: "101" }], b0: baseline }));
      expect(await fetchGmsolPoolPeriodApy({ ...request, glvs: [], period: "30d" }, api)).toEqual({});
    }
  });

  it("uses the latest recorded GM deposit price for each UTC day in USD30", async () => {
    const from = seconds("2026-12-01T00:00:00Z");
    const to = seconds("2026-12-05T23:59:59Z");
    const rows = [
      { timestamp: "2026-12-01T10:00:00Z", price: "99999999999" },
      { timestamp: "2026-12-01T23:00:00Z", price: "125000000000" },
      { timestamp: "2026-12-04T00:00:00Z", price: null },
    ].map((row, id) => ({ ...row, id: String(id), mint: gm }));
    expect(
      await fetchGmsolGmPriceSnapshots(
        { mint: gm, from, to },
        client(() => ({ rows }))
      )
    ).toEqual([
      {
        snapshotTimestamp: from,
        minPrice: "1250000000000000000000000000000",
        maxPrice: "1250000000000000000000000000000",
      },
    ]);
  });

  it("aligns GLV and its representative market by UTC day and annualizes the final cumulative value", async () => {
    const from = seconds("2026-12-01T00:00:00Z");
    const to = seconds("2026-12-10T23:59:59Z");
    const result = await fetchGmsolPoolPerformance(
      { mint: glv, benchmarkMarket: gm, isGlv: true, from, to },
      client(({ query, variables }) => {
        const isPool = query.includes("glvPriceDailies");
        expect(variables.mint).toBe(isPool ? glv : gm);
        const rows = isPool
          ? [
              { timestamp: "2026-12-01T00:00:00Z", price: "100" },
              { timestamp: "2026-12-03T00:00:00Z", price: "0" },
              { timestamp: "2026-12-10T00:00:00Z", price: "130" },
            ]
          : [
              { timestamp: "2026-12-01T20:00:00Z", longTokenPrice: "100", shortTokenPrice: "100" },
              { timestamp: "2026-12-03T20:00:00Z", longTokenPrice: "300", shortTokenPrice: "100" },
              { timestamp: "2026-12-10T10:00:00Z", longTokenPrice: "100", shortTokenPrice: "100" },
              { timestamp: "2026-12-10T20:00:00Z", longTokenPrice: "144", shortTokenPrice: "100" },
            ];
        return { rows: rows.map((row, id) => ({ ...row, id: String(id), mint: variables.mint })) };
      })
    );
    // Pool grew 30%, benchmark grew 20%, so the cumulative difference is 10% in ten calendar days.
    expect(result.snapshots.map((point) => point.snapshotTimestamp)).toEqual([from, seconds("2026-12-10T00:00:00Z")]);
    expect(result.snapshots[0].performance).toBe(0n);
    expect(decimal(result.snapshots[1].performance)).toBeCloseTo(0.1, 12);
    expect(decimal(result.annualized)).toBeCloseTo(3.65, 12);
  });
});
