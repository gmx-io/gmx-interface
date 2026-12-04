import { describe, expect, it } from "vitest";

import { aggregate, buybackAnnualizedRate, type DailySeries, makeAxis, sumOf } from "../dailySeries";

const DAY = 86_400;
const ts = (day: string) => Date.parse(day + "T00:00:00Z") / 1000;
const values = (list: number[]) => new Float64Array(list);

describe("aggregate", () => {
  const axis = makeAxis(ts("2024-01-29"), ts("2024-02-07"));
  const flow: DailySeries = { key: "v", arr: values([1, 1, 1, 1, 1, 1, 1, 2, 2, 2]) };
  const stock: DailySeries = { key: "s", arr: values([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) };

  it("adds flows up per week and marks only the week past the axis end as partial", () => {
    const rows = aggregate(axis, [flow], "flow", "W", 0);

    expect(rows.map((row) => [row.d, row.v, row.p])).toEqual([
      [ts("2024-01-29"), 7, false],
      [ts("2024-02-05"), 6, true],
    ]);
  });

  it("keeps a stock's last day of each month", () => {
    const rows = aggregate(axis, [stock], "stock", "M", 0);

    expect(rows.map((row) => [row.d, row.s])).toEqual([
      [ts("2024-01-01"), 3],
      [ts("2024-02-01"), 10],
    ]);
  });

  it("starts at the given day", () => {
    const rows = aggregate(axis, [flow], "flow", "D", 7);

    expect(rows.map((row) => row.d)).toEqual([ts("2024-02-05"), ts("2024-02-06"), ts("2024-02-07")]);
  });
});

describe("sumOf", () => {
  it("adds up all days, or the last ones", () => {
    expect(sumOf(values([1, 2, 3, 4]))).toBe(10);
    expect(sumOf(values([1, 2, 3, 4]), 2)).toBe(7);
    expect(sumOf(values([1, 2]), 30)).toBe(3);
  });
});

describe("buybackAnnualizedRate", () => {
  // Wed 2026-10-07 to Wed 2026-11-25; buys on Tuesdays
  const start = ts("2026-10-07");
  const axis = makeAxis(start, ts("2026-11-25"));
  const buys = (list: Record<string, number>) => {
    const a = new Float64Array(axis.n);
    for (const [day, v] of Object.entries(list)) a[(ts(day) - start) / DAY] = v;
    return a;
  };

  it("averages the last 4 full Wednesday-to-Tuesday weeks with buys, × 52 ÷ supply", () => {
    const gmx = buys({
      "2026-10-13": 1000, // too old: the 4 weeks below are newer
      "2026-10-27": 8000,
      // no buy in the week of Oct 28
      "2026-11-10": 22000,
      "2026-11-17": 9000,
      "2026-11-24": 15000,
      "2026-11-25": 50000, // its week ends on Dec 1, after the axis: not full yet
    });

    expect(buybackAnnualizedRate(axis, gmx, 10_000_000)).toBeCloseTo(((54000 / 4) * 52) / 10_000_000, 12);
  });

  it("is undefined with fewer than 4 full weeks of buys, or without a supply", () => {
    expect(buybackAnnualizedRate(axis, buys({ "2026-11-17": 9000, "2026-11-24": 15000 }), 10_000_000)).toBeUndefined();
    expect(
      buybackAnnualizedRate(axis, buys({ "2026-10-13": 1, "2026-10-20": 1, "2026-10-27": 1, "2026-11-03": 1 }), 0)
    ).toBeUndefined();
  });
});
