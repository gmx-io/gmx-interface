import { describe, expect, it } from "vitest";

import type { StatsRow } from "domain/stats/statsPage/dailySeries";
import { parseStatsPageChart } from "domain/stats/statsPage/statsPageData";

import { formatChange, formatCompact, formatFull, formatShare } from "./statsFormat";
import {
  ALL_KEY,
  CHAINS,
  CHART_COLORS,
  type ChartCardConfig,
  COUNT_KEY,
  defaultChartStart,
  getStatsTabs,
  liquidationTiles,
  OTHER_KEY,
  overlapsSpike,
  pickTopSeries,
  referralCodeLabel,
  spikeScale,
  type StatsSpike,
  TAB_IDS,
  type TabId,
  topSeriesRow,
  type TopSeries,
  topSlices,
} from "./statsTabs";

const DAY = 86_400;
const ts = (day: string) => Date.parse(day + "T00:00:00Z") / 1000;
const usd = (n: number) => (BigInt(Math.round(n * 100)) * 10n ** 28n).toString();
const series = (id: string, kind: "flow" | "stock", from: string, dataThrough: string, s: object) => ({
  id,
  kind,
  unit: "usd",
  from,
  dataThrough,
  series: s,
});

const tab = (id: TabId) => getStatsTabs("en").find((t) => t.id === id)!;
const chartCards = (id: TabId) =>
  tab(id)
    .sections.flatMap((s) => s.cards)
    .filter((c): c is ChartCardConfig => "id" in c);
const card = (id: string) => TAB_IDS.flatMap(chartCards).find((c) => c.id === id)!;

describe("tabs", () => {
  it("builds the five tabs once per app language", () => {
    expect(getStatsTabs("en").map((t) => t.id)).toEqual(["overview", "fees", "protocol", "liquidity", "referrals"]);
    expect(getStatsTabs("en")).toBe(getStatsTabs("en"));
  });

  it("gives every chart card one document of its own", () => {
    const cards = TAB_IDS.flatMap(chartCards);

    expect(cards.map((c) => [c.id, c.doc])).toEqual([
      ["pv-chain", "trading-volume-by-chain"],
      ["pv-bucket", "trading-volume-by-asset"],
      ["oi-chain", "open-interest-by-chain"],
      ["oi-bucket", "open-interest-by-asset"],
      ["oi-side", "open-interest-long-short"],
      ["swap", "swap-volume"],
      ["liq-side", "liquidations-by-side"],
      ["active", "active-traders"],
      ["new", "new-traders"],
      ["trades", "trades-by-asset"],
      ["fees", "fees"],
      ["fees-chain", "fees-by-chain"],
      ["split", "fee-split"],
      ["treasury", "treasury-by-asset"],
      ["gmx-staked", "gmx-staked"],
      ["es-staked", "esgmx-staked"],
      ["vesting", "esgmx-vesting"],
      ["tvl-total", "tvl-by-chain"],
      ["tvl-chain", "tvl-by-chain"],
      ["tvl-market", "tvl-by-asset"],
      ["glv", "glv-composition"],
      ["ref-codes", "referral-codes-created"],
      ["ref-code-volume", "trading-volume-by-referral-code"],
      ["ref-volume", "trading-volume-by-referral"],
      ["ref-new", "new-traders-by-referral"],
    ]);
  });
});

describe("EVM line on top", () => {
  it("is set for open interest and GM pool value by chain only, where EVM is the bottom of the stack", () => {
    const onTop = TAB_IDS.flatMap(chartCards).filter((c) => c.lineOnTop);

    expect(onTop.map((c) => [c.id, c.lineOnTop])).toEqual([
      ["oi-chain", "evm"],
      ["tvl-chain", "evm"],
    ]);
    // EVM is the bottom of the stack: its line is its value
    expect(CHAINS[0].key).toBe("evm");
  });
});

describe("liquidations", () => {
  it("follow volume and open interest on the Overview: by side for all chains or one, and by market", () => {
    const sections = tab("overview").sections;
    const sides = (long: number, short: number) => ({ long: [usd(long)], short: [usd(short)] });
    const data = parseStatsPageChart("liquidations-by-side", {
      id: "liquidations-by-side",
      kind: "flow",
      unit: "usd",
      from: "2026-12-22",
      dataThrough: "2026-12-22",
      variants: { all: sides(7, 5), evm: sides(3, 2), solana: sides(4, 3) },
    });
    const variants = card("liq-side").select(data).variants!;

    expect(sections.map((s) => s.label)).toEqual(["Volume and open interest", "Liquidations", "Traders"]);
    expect(sections[1].cards[1]).toEqual({ special: "liquidationMap" });
    expect(card("liq-side")).toMatchObject({ kind: "flow", mirror: ["short"], types: ["stackedBar", "pct"] });
    expect(variants.map((v) => [v.id, v.label])).toEqual([
      ["all", "All"],
      ["evm", "EVM"],
      ["sol", "Solana"],
    ]);
    expect(variants[2].series.map((s) => [s.key, s.arr[0], s.color])).toEqual([
      ["long", 4, CHART_COLORS.pos],
      ["short", 3, CHART_COLORS.neg],
    ]);
  });

  it("give the largest markets of the period a square each and add up the rest", () => {
    const market = (name: string, long: number[], short: number[]) => ({
      name,
      long: Float64Array.from(long),
      short: Float64Array.from(short),
    });
    const markets = [
      market("BTC/USD", [1000, 6000], [0, 3000]),
      market("ETH/USD", [500, 0], [5000, 0]),
      market("DOGE/USD", [0, 15], [0, 5]),
      market("PEPE/USD", [0, 4], [0, 0]),
      market("WIF/USD", [0, 0], [0, 3]),
      market("NONE/USD", [90, 0], [0, 0]),
    ];

    // the last day only: NONE/USD had liquidations before it
    const day = liquidationTiles(markets, 1, 1, "Other markets");
    expect(day.total).toBe(9027);
    expect(day.tiles.map((m) => [m.name, m.total, m.markets])).toEqual([
      ["BTC/USD", 9000, 1],
      // at least 0.05% of the total
      ["DOGE/USD", 20, 1],
      // under 0.05%: added up
      ["Other markets", 7, 2],
    ]);
    expect(day.rows.map((m) => m.name)).toEqual(["BTC/USD", "DOGE/USD", "PEPE/USD", "WIF/USD"]);

    // a single small market left keeps its own square
    expect(liquidationTiles(markets.slice(0, 4), 1, 1, "Other markets").tiles.map((m) => m.name)).toEqual([
      "BTC/USD",
      "DOGE/USD",
      "PEPE/USD",
    ]);
  });
});

describe("referrals tab", () => {
  it("shows codes created by chain, the volume by code, and volume and new traders, referral vs organic", () => {
    const cards = chartCards("referrals");

    expect(tab("referrals").label).toBe("Referrals");
    expect(cards.map((c) => [c.title, c.breakdown])).toEqual([
      ["Referral codes created", "By chain"],
      ["Trading volume", "By referral code"],
      ["Trading volume", "Referral vs organic"],
      ["New traders", "Referral vs organic"],
    ]);
    // the 2023 spike of new EVM codes and wallets is drawn shorter
    expect(card("ref-codes").spike?.from).toBe(ts("2023-09-26"));
    expect(card("ref-new").spike?.from).toBe(ts("2023-09-26"));
    // the code volume is weekly: no daily bars
    expect(card("ref-code-volume")).toMatchObject({ grains: ["W", "M", "Y"], types: ["stackedBar"] });
    // bars only, monthly by default: codes created by any period, the splits as amounts or % share
    expect(card("ref-codes")).toMatchObject({ types: ["stackedBar"], defaultGrain: "M" });
    expect(card("ref-codes").grains).toBeUndefined();
    for (const id of ["ref-volume", "ref-new"]) {
      expect(card(id)).toMatchObject({ types: ["stackedBar", "pct"], defaultGrain: "M" });
    }
  });

  it("splits volume and new traders into referral and organic, for all chains or one", () => {
    const split = (referral: number, organic: number) => ({ referral: [usd(referral)], organic: [usd(organic)] });
    const data = parseStatsPageChart("trading-volume-by-referral", {
      id: "trading-volume-by-referral",
      kind: "flow",
      unit: "usd",
      from: "2026-12-22",
      dataThrough: "2026-12-22",
      variants: { all: split(180, 28), evm: split(60, 27), solana: split(120, 1) },
    });
    const variants = card("ref-volume").select(data).variants!;

    expect(variants.map((v) => v.id)).toEqual(["all", "evm", "sol"]);
    expect(variants[1].series.map((s) => [s.label, s.arr[0]])).toEqual([
      ["Referral", 60],
      ["Organic", 27],
    ]);
  });

  it("adds each code's weeks up per period, a week in the month of its Monday, and names the chain with both shown", () => {
    const data = parseStatsPageChart("trading-volume-by-referral-code", {
      id: "trading-volume-by-referral-code",
      kind: "flow",
      unit: "usd",
      from: "2026-11-23",
      dataThrough: "2026-12-09",
      codes: [
        // Monday 2026-11-30: most of the week is in December, the week counts in November
        { chain: "evm", code: "NAME", weeks: [0, 1, 2], volume: [usd(5), usd(6), usd(7)] },
        { chain: "solana", code: "NAME", weeks: [2], volume: [usd(3)] },
      ],
    });
    const [all, evm, sol] = card("ref-code-volume").select(data).variants!;
    const months = all.rowsByGrain!.M!;

    expect(months.map((r) => [r.d, r.p, r.c0, r.c1, r[ALL_KEY], r[COUNT_KEY]])).toEqual([
      [ts("2026-11-01"), false, 11, undefined, 11, 1],
      [ts("2026-12-01"), true, 7, 3, 10, 2],
    ]);
    // the last week ends after the last published day
    expect(all.rowsByGrain!.W!.map((r) => r.p)).toEqual([false, false, true]);
    expect([all.top!.labels.get("c0"), all.top!.labels.get("c1")]).toEqual(["NAME · EVM", "NAME · Solana"]);
    expect([evm.top!.labels.get("c0"), evm.top!.labels.has("c1")]).toEqual(["NAME", false]);
    // the 20 codes with the most volume in the shown periods
    expect(all.top!.count).toBe(20);
    expect(sol.rowsByGrain!.M!.map((r) => r[ALL_KEY])).toEqual([0, 3]);
  });

  // one code per list of weekly volumes, from Monday 2026-11-02 on; 0 is a week without volume
  const WEEK = 7 * DAY;
  const firstWeek = ts("2026-11-02");
  const topSeries = (count: number, volumes: number[][]): TopSeries => ({
    count,
    labels: new Map(volumes.map((_, i) => ["c" + i, "CODE" + i])),
    codes: volumes.map((volume, i) => ({
      key: "c" + i,
      code: { chain: "evm", code: "CODE" + i, weeks: volume.map((_, week) => firstWeek + week * WEEK), volume },
    })),
  });

  it("picks the codes with the most volume in the shown periods", () => {
    const top = topSeries(2, [
      [10, 0],
      [1, 5],
      [0, 4],
    ]);
    const pick = (from: number, to: number) => pickTopSeries(top, from, to).map((s) => s.label);

    expect(pick(firstWeek, firstWeek + 2 * WEEK - DAY)).toEqual(["CODE0", "CODE1"]);
    // the second week alone: CODE0 has nothing there
    expect(pick(firstWeek + WEEK, firstWeek + 2 * WEEK - DAY)).toEqual(["CODE1", "CODE2"]);
    // no code has volume there
    expect(pick(firstWeek - 4 * WEEK, firstWeek - DAY)).toEqual([]);
  });

  it("gives each of the 20 codes its own colour", () => {
    const top = pickTopSeries(
      topSeries(
        20,
        Array.from({ length: 21 }, (_, i) => [100 - i])
      ),
      firstWeek,
      firstWeek + WEEK - DAY
    );

    expect(top.map((s) => s.key)).toEqual(Array.from({ length: 20 }, (_, i) => "c" + i));
    expect(new Set(top.map((s) => s.color)).size).toBe(20);
    // the eight largest keep the page's colours
    const { s1, s2, s3, s4, s5, s6, s7, s8 } = CHART_COLORS;
    expect(top.slice(0, 8).map((s) => s.color)).toEqual([s1, s2, s3, s4, s5, s6, s7, s8]);
  });

  it("draws a period's other codes in grey on top of the largest ones, up to the period's total", () => {
    const row = (values: object) => ({ d: 0, p: false, ...values }) as StatsRow;
    const largest = pickTopSeries(topSeries(2, [[70], [20], [6], [4]]), firstWeek, firstWeek);
    const slices = (r: StatsRow) => topSlices(topSeriesRow(r, largest), largest).map((s) => [s.key, s.value, s.color]);

    expect(slices(row({ c0: 70, c1: 20, c2: 6, c3: 4, [ALL_KEY]: 100, [COUNT_KEY]: 4 }))).toEqual([
      ["c0", 70, CHART_COLORS.s1],
      ["c1", 20, CHART_COLORS.s2],
      [OTHER_KEY, 10, CHART_COLORS.other],
    ]);
    // a period without the largest codes is all grey
    expect(slices(row({ c2: 3, [ALL_KEY]: 3, [COUNT_KEY]: 1 }))).toEqual([[OTHER_KEY, 3, CHART_COLORS.other]]);
    // and one without other codes has no grey
    expect(slices(row({ c1: 8, [ALL_KEY]: 8, [COUNT_KEY]: 1 }))).toEqual([["c1", 8, CHART_COLORS.s2]]);
    expect(slices(row({ [ALL_KEY]: 0, [COUNT_KEY]: 0 }))).toEqual([]);
  });

  it.each([
    // the week of Monday 2026-12-28 counts in December and in 2026, and ends on Sunday 2027-01-03
    ["2026-12-31", { W: [true], M: [true], Y: [true] }],
    ["2027-01-02", { W: [true], M: [true, true], Y: [true, true] }],
    ["2027-01-03", { W: [false], M: [false, true], Y: [false, true] }],
    ["2027-01-04", { W: [false, true], M: [false, true], Y: [false, true] }],
  ])("keeps a period partial until its last week ends: data through %s", (dataThrough, partial) => {
    const data = parseStatsPageChart("trading-volume-by-referral-code", {
      id: "trading-volume-by-referral-code",
      kind: "flow",
      unit: "usd",
      from: "2026-12-28",
      dataThrough,
      codes: [{ chain: "evm", code: "NAME", weeks: [0], volume: [usd(5)] }],
    });
    const rows = card("ref-code-volume").select(data).variants![0].rowsByGrain!;

    expect({ W: rows.W!.map((r) => r.p), M: rows.M!.map((r) => r.p), Y: rows.Y!.map((r) => r.p) }).toEqual(partial);
  });

  it("shortens long codes and hex codes for the tooltip and table", () => {
    expect(referralCodeLabel("NAME")).toBe("NAME");
    expect(referralCodeLabel("A_VERY_LONG_REFERRAL_CODE_NAME")).toBe("A_VERY_LONG_REFERRA…");
    expect(referralCodeLabel("0x" + "ab".repeat(32))).toBe("0xabab...abab");
  });
});

describe("chart cards", () => {
  it("opens the trading volume cards monthly, with bars only", () => {
    const volume = chartCards("overview").filter((c) => c.id.startsWith("pv-"));

    expect(volume).toHaveLength(2);
    for (const c of volume) expect(c).toMatchObject({ defaultGrain: "M", types: ["stackedBar", "pct"] });
  });

  it("opens swap volume monthly", () => {
    expect(card("swap")).toMatchObject({ defaultGrain: "M" });
  });

  it("shows open interest by side for all markets and per asset group, short below the axis", () => {
    const sides = { long: [usd(3)], short: [usd(2)] };
    const data = parseStatsPageChart("open-interest-long-short", {
      id: "open-interest-long-short",
      kind: "stock",
      unit: "usd",
      from: "2026-11-25",
      dataThrough: "2026-11-25",
      variants: { all: sides, btc: sides, eth: sides, sol: sides, rwa: sides, other: sides },
    });
    const c = card("oi-side");

    expect(c).toMatchObject({ mirror: ["short"] });
    expect(c.select(data).variants?.map((variant) => variant.id)).toEqual(["all", "btc", "eth", "sol", "rwa", "other"]);
  });

  it("keeps the Fees tab's first chart to bars, without a table, and names the fee types", () => {
    const split = parseStatsPageChart(
      "fee-split",
      series("fee-split", "flow", "2026-11-25", "2026-11-25", {
        openClose: [usd(1)],
        borrowing: [usd(1)],
        liquidation: [usd(1)],
        swap: [usd(1)],
      })
    );

    expect(tab("fees").label).toBe("Fees");
    expect(chartCards("fees")[0]).toMatchObject({ id: "fees", types: ["bar", "barCum"], noTable: true });
    expect(
      card("split")
        .select(split)
        .series?.map((s) => s.label)
    ).toEqual(["Position", "Borrowing", "Liquidation", "Swap"]);
    expect(tab("fees").sections[0].cards.filter((c) => "special" in c)).toEqual([{ special: "feeflow" }]);
  });

  it("opens GMX staked monthly, as net flow bars with the total line only, and gives the buyback one card", () => {
    const buyback = tab("protocol").sections.find((s) => s.label === "Buyback")!;

    expect(card("gmx-staked")).toMatchObject({ types: ["flowTotal"], defaultGrain: "M" });
    expect(buyback.top).toBeUndefined();
    expect(buyback.cards).toEqual([{ special: "buyback" }]);
  });
});

describe("liquidity tab", () => {
  it("opens with a full GM pool value chart card: EVM plus Solana, with the latest value as its headline", () => {
    const data = parseStatsPageChart(
      "tvl-by-chain",
      series("tvl-by-chain", "stock", "2026-11-24", "2026-11-25", {
        evm: [usd(300), usd(310)],
        solana: [usd(20), usd(25)],
      })
    );
    const section = tab("liquidity").sections[0];
    const c = chartCards("liquidity")[0];

    expect(section.top).toBeUndefined();
    expect(c).toMatchObject({
      id: "tvl-total",
      kind: "stock",
      headline: true,
      span2: true,
      types: ["area", "bar"],
      title: "GM pool value",
      breakdown: "All chains, GLV included",
    });
    expect(Array.from(c.select(data).series![0].arr)).toEqual([320, 335]);
    // the Overview's TVL is the GM pools plus the GMX staked: no position collateral
    expect(c.note).toContain("also counts the GMX staked");
    expect(c.note).not.toContain("collateral");
  });

  it("opens every Liquidity chart monthly", () => {
    expect(chartCards("liquidity").map((c) => [c.id, c.defaultGrain])).toEqual([
      ["tvl-total", "M"],
      ["tvl-chain", "M"],
      ["tvl-market", "M"],
      ["glv", "M"],
    ]);
  });

  it("picks the GLV vault from a dropdown of the document's vaults, the Solana ones under their names on Solana", () => {
    const launchedOnDay2 = (asset: string) => ({ [asset]: [usd(0), usd(2)], other: [usd(0), usd(0)] });
    const data = parseStatsPageChart("glv-composition", {
      id: "glv-composition",
      kind: "stock",
      unit: "usd",
      from: "2026-11-24",
      dataThrough: "2026-11-25",
      variants: {
        "ETH-USDC": { ETH: [usd(5), usd(6)], other: [usd(1), usd(1)] },
        "SOL-USDC": launchedOnDay2("SOL"),
        "USDC (3JSk…)": launchedOnDay2("EUR"),
        "USDC (9zzz…)": launchedOnDay2("BTC"),
      },
    });
    const glv = card("glv");

    expect(glv.variantDropdown).toBe(true);
    expect(glv.select(data).variants?.map((v) => [v.id, v.label, v.fromIdx])).toEqual([
      ["ETH-USDC", "ETH-USDC", 0],
      ["SOL-USDC", "GLV(Crypto)[WSOL-USDC]", 1],
      ["USDC (3JSk…)", "GLV(Forex)[USDC]", 1],
      // a Solana vault the page doesn't know yet keeps the Stats API's name
      ["USDC (9zzz…)", "USDC (9zzz…)", 1],
    ]);
    expect(glv.note).toContain("Solana vaults by their name on Solana");
    // the other variant pickers stay buttons
    expect(["oi-side", "treasury"].map((id) => Boolean(card(id).variantDropdown))).toEqual([false, false]);
  });
});

describe("token colours", () => {
  const colours = (list: { key: string; color: string }[]) => Object.fromEntries(list.map((s) => [s.key, s.color]));

  it("shows BTC, ETH and SOL in their own colours on the asset and treasury charts", () => {
    const one = [usd(1)];
    const byAsset = parseStatsPageChart(
      "trading-volume-by-asset",
      series("trading-volume-by-asset", "flow", "2026-11-25", "2026-11-25", {
        btc: one,
        eth: one,
        sol: one,
        rwa: one,
        other: one,
      })
    );
    const treasury = parseStatsPageChart(
      "treasury-by-asset",
      series("treasury-by-asset", "stock", "2026-11-25", "2026-11-25", {
        stablecoins: one,
        eth: one,
        btc: one,
        gmx: one,
        other: one,
      })
    );
    const [byType] = card("treasury").select(treasury).variants!;

    expect(colours(card("pv-bucket").select(byAsset).series!)).toMatchObject({
      btc: CHART_COLORS.btc,
      eth: CHART_COLORS.s1,
      sol: CHART_COLORS.s2,
    });
    expect(colours(byType.series)).toMatchObject({ eth: CHART_COLORS.s1, btc: CHART_COLORS.btc, gmx: CHART_COLORS.s4 });
  });

  it("keeps BTC, ETH and SOL in their colours in a GLV vault; its other assets take the rest of the palette", () => {
    const size = (n: number) => [usd(n)];
    const data = parseStatsPageChart("glv-composition", {
      id: "glv-composition",
      kind: "stock",
      unit: "usd",
      from: "2026-11-25",
      dataThrough: "2026-11-25",
      variants: {
        USDG: {
          BTC: size(9),
          ETH: size(8),
          XRP: size(7),
          SOL: size(6),
          ZEC: size(5),
          LINK: size(4),
          NEAR: size(3),
          HYPE: size(2),
          other: size(1),
        },
        "AVAX-USDC": { AVAX: size(3), DOGE: size(2), other: size(1) },
      },
    });
    const [usdg, avax] = card("glv").select(data).variants!;

    // in size order, without the tokens' blue and green, and without the yellow next to BTC's orange
    expect(colours(usdg.series)).toEqual({
      BTC: CHART_COLORS.btc,
      ETH: CHART_COLORS.s1,
      XRP: CHART_COLORS.s4,
      SOL: CHART_COLORS.s2,
      ZEC: CHART_COLORS.s5,
      LINK: CHART_COLORS.s6,
      NEAR: CHART_COLORS.s7,
      HYPE: CHART_COLORS.s8,
      other: CHART_COLORS.other,
    });
    // a vault without them keeps the whole palette
    expect(avax.series.map((s) => s.color)).toEqual([CHART_COLORS.s1, CHART_COLORS.s2, CHART_COLORS.other]);
  });
});

describe("daily bars", () => {
  it("open on the last 180 days; other intervals and short histories open on the first day", () => {
    const first = ts("2023-07-20");
    const last = ts("2026-11-30");

    expect(defaultChartStart(first, last, "D")).toBe(last - 179 * DAY);
    expect(defaultChartStart(first, last, "W")).toBe(first);
    expect(defaultChartStart(ts("2026-11-01"), last, "D")).toBe(ts("2026-11-01"));
  });
});

describe("spike", () => {
  const spike: StatsSpike = { from: ts("2023-09-26"), to: ts("2023-10-03"), note: "" };

  it("marks the periods that overlap the spike's days", () => {
    expect(overlapsSpike(ts("2023-09-25"), "D", spike)).toBe(false);
    expect(overlapsSpike(ts("2023-10-03"), "D", spike)).toBe(true);
    expect(overlapsSpike(ts("2023-09-18"), "W", spike)).toBe(false);
    expect(overlapsSpike(ts("2023-09-25"), "W", spike)).toBe(true);
    expect(overlapsSpike(ts("2023-10-02"), "W", spike)).toBe(true);
    expect(overlapsSpike(ts("2023-09-01"), "M", spike)).toBe(true);
    expect(overlapsSpike(ts("2023-11-01"), "M", spike)).toBe(false);
  });

  it("shortens only spike periods taller than the other periods allow", () => {
    // the tallest other period is 120, so a spike period is drawn at most 138 (15% taller)
    expect(spikeScale([100, 120, 1380, 130, 90], [false, false, true, true, false])).toEqual([1, 1, 0.1, 1, 1]);
    // with nothing else to compare against (a range inside the spike), nothing is shortened
    expect(spikeScale([1000, 2000], [true, true])).toEqual([1, 1]);
  });
});

describe("formats", () => {
  // the app's formatters put a hair space after the dollar sign and the plus or minus sign
  const plain = (text: string) => text.replace(/ /g, "");

  it("writes short amounts with the design's K, M and B", () => {
    expect(plain(formatCompact(826_197_670.75, "usd", 2))).toBe("$826.20M");
    expect(plain(formatCompact(406_860_000_000, "usd", 2))).toBe("$406.86B");
    expect(formatCompact(225_490, "count", 2)).toBe("225.49K");
    expect(plain(formatCompact(12_300_000, "usd"))).toBe("$12M");
    expect(plain(formatCompact(1_540_000, "usd"))).toBe("$1.5M");
    expect(formatCompact(456, "count")).toBe("456");
  });

  it("writes full amounts, shares and changes", () => {
    expect(plain(formatFull(406_860_000_000.4, "usd"))).toBe("$406,860,000,000");
    expect(formatFull(1234.6, "gmx")).toBe("1,235 GMX");
    expect(formatShare(12.34)).toBe("12.3%");
    expect(plain(formatChange(0.3))).toBe("+0.30%");
    expect(plain(formatChange(-1.25))).toBe("-1.25%");
  });
});
