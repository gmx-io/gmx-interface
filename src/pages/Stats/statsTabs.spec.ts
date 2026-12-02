import { describe, expect, it } from "vitest";

import { parseStatsPageChart } from "domain/stats/statsPage/statsPageData";

import { formatChange, formatCompact, formatFull, formatShare } from "./statsFormat";
import {
  CHART_COLORS,
  type ChartCardConfig,
  defaultChartStart,
  getStatsTabs,
  overlapsSpike,
  spikeScale,
  type StatsSpike,
  type TabId,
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
const card = (id: string) =>
  (["overview", "fees", "protocol", "liquidity"] as TabId[]).flatMap(chartCards).find((c) => c.id === id)!;

describe("tabs", () => {
  it("builds the four tabs once per app language", () => {
    expect(getStatsTabs("en").map((t) => t.id)).toEqual(["overview", "fees", "protocol", "liquidity"]);
    expect(getStatsTabs("en")).toBe(getStatsTabs("en"));
  });

  it("gives every chart card one document of its own", () => {
    const cards = (["overview", "fees", "protocol", "liquidity"] as TabId[]).flatMap(chartCards);

    expect(cards.map((c) => [c.id, c.doc])).toEqual([
      ["pv-chain", "trading-volume-by-chain"],
      ["pv-bucket", "trading-volume-by-asset"],
      ["oi-chain", "open-interest-by-chain"],
      ["oi-bucket", "open-interest-by-asset"],
      ["oi-side", "open-interest-long-short"],
      ["swap", "swap-volume"],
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
    ]);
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

  it("ends the Treasury section with the table of every treasury asset", () => {
    const treasury = tab("protocol").sections.find((s) => s.label === "Treasury")!;

    expect(treasury.cards[treasury.cards.length - 1]).toEqual({ special: "treasuryAssets" });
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
