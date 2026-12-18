import { describe, expect, it } from "vitest";

import { fetchGmsolPoolAprHistory, fetchGmsolPoolFeeRates } from "../fetchPoolFeeMetrics";

const gm = "4HyjCC5z16bLadT2NhM9bzqFJb6NuRDmGdcDtEJZUctj";
const glv = "7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu";
const now = Date.parse("2026-12-08T12:00:00Z") / 1000;
const row = { id: gm, timestamp: "2026-12-08T12:00:00Z", apr: "0.025717693271719976", apy: "0.026044744042426515" };
const current = {
  markets: [row],
  glvs: [{ ...row, id: glv, apr: "0", apy: "0" }],
  marketBaselines: [{ marketToken: gm, gmPrice7d: "1000000" }],
  glvBaselines: [{ glvToken: glv, glvPrice7d: "1000000" }],
};
const api = (data: unknown, errors?: unknown[]) => ({ postJson: async <T>() => ({ data, errors }) as T });
const request = { markets: [gm], glvs: [glv], now };

describe("Solana pool fee data", () => {
  it("maps decimal and exponent rates to 30 decimals without treating missing, stale or new-pool rates as zero", async () => {
    const result = await fetchGmsolPoolFeeRates(request, api(current));
    // Independently captured SQD sample, 2.6044744042426515% APY; zero is a real rate too.
    expect(result[gm].apy).toBe(26044744042426515000000000000n);
    expect(result[glv].apy).toBe(0n);
    for (const [changed, expected] of [
      [{ apy: "1e-7" }, 100000000000000000000000n],
      [{ apy: null }, undefined],
      [{ apy: "NaN" }, undefined],
      [{ apy: "Infinity" }, undefined],
      [{ apy: "-0.1" }, undefined],
      [{ timestamp: "2026-12-08T10:59:59Z" }, undefined],
      [{ timestamp: "2026-12-08T12:00:01Z" }, undefined],
    ] as const) {
      const data = await fetchGmsolPoolFeeRates(request, api({ ...current, markets: [{ ...row, ...changed }] }));
      expect(data[gm]?.apy).toBe(expected);
    }
    expect(await fetchGmsolPoolFeeRates(request, api({ ...current, marketBaselines: [] }))).not.toHaveProperty(gm);
    await expect(fetchGmsolPoolFeeRates(request, api(current, [{}]))).rejects.toThrow();
    await expect(
      fetchGmsolPoolFeeRates(request, api({ ...current, markets: [{ ...row, id: "wrong" }] }))
    ).rejects.toThrow();
  });

  it("keeps sparse GM/GLV APR points and rejects wrong identities, ranges and conflicting history", async () => {
    for (const isGlv of [false, true]) {
      const mint = isGlv ? glv : gm;
      const token = isGlv ? "glvToken" : "marketToken";
      const record = { ...row, [token]: mint };
      const range = { mint, isGlv, from: now - 86400, to: now };
      const result = await fetchGmsolPoolAprHistory(
        range,
        api({ rows: [{ ...record, id: "baseline", timestamp: "2026-12-01T12:00:00Z" }, record] })
      );
      expect(result).toEqual([
        { snapshotTimestamp: now, apr: 25717693271719976000000000000n, apy: 26044744042426515000000000000n },
      ]);
      expect(await fetchGmsolPoolAprHistory(range, api({ rows: [] }))).toEqual([]);
      expect(await fetchGmsolPoolAprHistory(range, api({ rows: [record] }))).toEqual([]);
      for (const changed of [{ [token]: "wrong" }, { timestamp: "invalid" }, { timestamp: "2026-11-01T00:00:00Z" }]) {
        await expect(fetchGmsolPoolAprHistory(range, api({ rows: [{ ...record, ...changed }] }))).rejects.toThrow();
      }
      await expect(fetchGmsolPoolAprHistory(range, api({ rows: [record, { ...record, apr: "1" }] }))).rejects.toThrow(
        "Conflicting"
      );
      await expect(fetchGmsolPoolAprHistory(range, api({ rows: [] }, [{}]))).rejects.toThrow();
    }
  });

  it("reads past a full history page and fails stalled pagination", async () => {
    const range = { mint: gm, isGlv: false, from: now - 86400, to: now };
    const page = Array.from({ length: 1000 }, (_, index) => ({
      ...row,
      id: String(index),
      marketToken: gm,
      ...(index === 0 ? { timestamp: "2026-12-01T11:00:00Z" } : {}),
    }));
    let calls = 0;
    const result = await fetchGmsolPoolAprHistory(range, {
      postJson: async <T>() =>
        ({
          data: {
            rows: calls++ === 0 ? page : [{ ...row, id: "last", marketToken: gm, timestamp: "2026-12-08T11:00:00Z" }],
          },
        }) as T,
    });
    expect(result.map((point) => point.snapshotTimestamp)).toEqual([now - 3600, now]);
    await expect(fetchGmsolPoolAprHistory(range, api({ rows: page }))).rejects.toThrow("did not advance");
  });
});
