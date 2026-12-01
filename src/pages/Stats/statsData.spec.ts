import { describe, expect, it } from "vitest";

import { ARBITRUM, AVALANCHE } from "config/chains";
import { getContract } from "config/contracts";
import { TREASURY_WALLET_ADDRESSES } from "domain/stats/treasury/useTreasury";
import type { StatsPageDocuments } from "domain/statsPage/types";

import {
  aggregate,
  buildStatsData,
  buybackAnnualizedRate,
  getStatsTabs,
  overlapsSpike,
  spikeScale,
  type StatsSeries,
  type StatsSpike,
  TAB_DOCS,
} from "./statsData";

const DAY = 86_400;
const ts = (day: string) => Date.parse(day + "T00:00:00Z") / 1000;
const usd = (n: number) => (BigInt(Math.round(n * 100)) * 10n ** 28n).toString();
const gmx = (n: number) => (BigInt(n) * 10n ** 18n).toString();
const series = (id: string, kind: "flow" | "stock", unit: string, from: string, dataThrough: string, s: object) =>
  ({ id, kind, unit, from, dataThrough, series: s }) as never;

describe("buildStatsData", () => {
  it("puts every document on one day axis, from the earliest first day to the last day all of them have", () => {
    const data = buildStatsData({
      "total-volume": series("total-volume", "flow", "usd", "2024-01-02", "2024-01-05", {
        total: [usd(1.5), usd(2), usd(3), usd(4)],
      }),
      "open-interest-by-chain": series("open-interest-by-chain", "stock", "usd", "2024-01-01", "2024-01-04", {
        evm: [usd(10), usd(11), usd(12), usd(13)],
        solana: [usd(0), usd(1), usd(2), usd(3)],
      }),
    });

    expect(data.axis.start).toBe(ts("2024-01-01"));
    // total-volume is a day ahead: it is cut at the last day open interest has, never padded
    expect(data.axis.end).toBe(ts("2024-01-04"));
    expect(data.axis.n).toBe(4);
    expect(Array.from(data.daily.totalVolume)).toEqual([0, 1.5, 2, 3]);
    expect(data.firstIdx["total-volume"]).toBe(1);
    expect(data.firstIdx["open-interest-by-chain"]).toBe(0);
    // the API's "solana" is the sol chain, and the totals add the chains up
    expect(Array.from(data.daily.openInterest.sol)).toEqual([0, 1, 2, 3]);
    expect(Array.from(data.totals.openInterest)).toEqual([10, 12, 14, 16]);
    expect(data.allTime.volume).toBe(6.5);
    expect(data.loaded.has("total-volume")).toBe(true);
    expect(data.loaded.has("fees")).toBe(false);
  });

  it("keeps the day before for a day without a treasury reading", () => {
    const data = buildStatsData({
      "treasury-by-asset": series("treasury-by-asset", "stock", "usd", "2025-11-25", "2025-11-28", {
        stablecoins: [usd(5), null, usd(7), usd(8)],
        eth: [usd(1), null, usd(1), usd(1)],
        btc: [usd(0), null, usd(0), usd(0)],
        gmx: [usd(2), null, usd(2), usd(2)],
        other: [usd(0), null, usd(0), usd(0)],
      }),
    });

    expect(Array.from(data.daily.treasury.stable)).toEqual([5, 5, 7, 8]);
    expect(Array.from(data.daily.treasury.gmx)).toEqual([2, 2, 2, 2]);
  });

  it("gives a period without traders 0 active traders, where the API leaves the period out", () => {
    const docs: StatsPageDocuments = {
      "new-traders": series("new-traders", "flow", "wallets", "2023-07-20", "2023-07-24", {
        evm: [1, 2, 0, 3, 4],
        solana: [0, 0, 0, 0, 0],
      }),
      "active-traders": {
        id: "active-traders",
        kind: "unique",
        unit: "wallets",
        dataThrough: "2023-07-24",
        periods: {
          "1d": {
            buckets: ["2023-07-20", "2023-07-21", "2023-07-23", "2023-07-24"],
            series: { evm: [5, 6, 7, 8], solana: [0, 0, 0, 0] },
          },
          "1w": { buckets: ["2023-07-17", "2023-07-24"], series: { evm: [12, 8], solana: [0, 0] } },
        },
      },
    };
    const data = buildStatsData(docs);

    expect(data.activeTradersByGrain.D?.map((row) => row.evm)).toEqual([5, 6, 0, 7, 8]);
    expect(data.activeTradersByGrain.W?.map((row) => [row.d, row.evm, row.p])).toEqual([
      [ts("2023-07-17"), 12, false],
      [ts("2023-07-24"), 8, true],
    ]);
    expect(Array.from(data.daily.activeTraders.evm)).toEqual([5, 6, 0, 7, 8]);
    expect(data.allTime.users).toBe(10);
  });

  it("reads token amounts with 18 decimals and starts the staking net flow on the document's second day", () => {
    const data = buildStatsData({
      "gmx-staked": series("gmx-staked", "stock", "gmx", "2021-07-22", "2021-07-24", {
        total: [gmx(100), gmx(120), gmx(90)],
      }),
    });

    expect(Array.from(data.daily.gmxStaked)).toEqual([100, 120, 90]);
    expect(Array.from(data.daily.gmxStakedFlow)).toEqual([0, 20, -30]);
  });

  it("marks LP pools and treasury wallets among the holders, and keeps what the rest of them hold", () => {
    const treasuryWallet = TREASURY_WALLET_ADDRESSES[0];
    const holder = (address: string, type: "wallet" | "liquidity", staked: number, notStaked: number) => ({
      address,
      type,
      chains: ["arbitrum"],
      staked: gmx(staked),
      notStaked: gmx(notStaked),
    });
    const data = buildStatsData({
      "gmx-holders": {
        id: "gmx-holders",
        kind: "snapshot",
        asOf: "2026-11-25T17:28:35.455Z",
        totalSupply: gmx(1000),
        holders: [
          { ...holder("0xpool", "liquidity", 0, 300), name: "GMX V2" },
          holder(treasuryWallet.toUpperCase(), "wallet", 0, 200),
          holder("0xwallet", "wallet", 150, 50),
        ],
        other: { staked: gmx(100), notStaked: gmx(200) },
      },
    });

    expect(data.holders.rows.map((row) => [row.type, row.gmx, row.staked])).toEqual([
      ["lp", 300, 0],
      ["treasury", 200, 0],
      ["wallet", 200, 150],
    ]);
    expect(data.holders.rows[0].name).toBe("GMX V2");
    expect(data.holders.rest).toEqual({ gmx: 300, staked: 100 });
    expect(data.holders.supply).toBe(1000);
  });

  it("names the known owners of plain wallets, after the API's own types and names", () => {
    const holder = (address: string, type: "wallet" | "exchange", name?: string) => ({
      address,
      type,
      name,
      chains: ["arbitrum"],
      staked: gmx(0),
      notStaked: gmx(10),
    });
    const data = buildStatsData({
      "gmx-holders": {
        id: "gmx-holders",
        kind: "snapshot",
        asOf: "2026-11-26T10:48:35.743Z",
        totalSupply: gmx(1000),
        holders: [
          holder("0xF977814e90dA44bFA03b6295A0616a897441aceC", "wallet"),
          holder(getContract(ARBITRUM, "GmxVester"), "wallet"),
          holder("0xdEAD000000000000000042069420694206942069", "wallet"),
          holder("0xcex", "exchange", "KuCoin"),
          holder("0xwallet", "wallet"),
        ],
        other: { staked: gmx(0), notStaked: gmx(0) },
      },
    });

    const [binance, vester, burn, kucoin, wallet] = data.holders.rows;
    expect([binance.type, binance.name]).toEqual(["exchange", "Binance"]);
    expect(vester.type).toBe("protocol");
    expect(vester.name).toMatchObject({ message: "esGMX vesting vault" });
    expect([burn.type, burn.name]).toEqual(["burn", undefined]);
    expect([kucoin.type, kucoin.name]).toEqual(["exchange", "KuCoin"]);
    expect([wallet.type, wallet.name]).toEqual(["wallet", undefined]);
  });

  it("keeps the fee-flow treasury reserves as their own input next to the fee types", () => {
    const zero = [usd(0), usd(0)];
    const data = buildStatsData({
      "fee-flow": {
        id: "fee-flow",
        kind: "flowGraph",
        unit: "usd",
        from: "2026-09-28",
        dataThrough: "2026-09-29",
        inputs: {
          evm: {
            openClose: [usd(10), usd(20)],
            borrowing: zero,
            liquidation: zero,
            swap: zero,
            treasuryReserves: zero,
          },
          solana: {
            openClose: [usd(4), usd(0)],
            borrowing: zero,
            liquidation: zero,
            swap: zero,
            treasuryReserves: [usd(0), usd(6)],
          },
        },
        outputs: {
          evm: {
            pools: [usd(6), usd(12)],
            referrals: zero,
            stakers: [usd(4), usd(8)],
            treasury: zero,
            chainlink: zero,
            gtBuyback: zero,
          },
          solana: {
            pools: [usd(1), usd(0)],
            referrals: zero,
            stakers: zero,
            treasury: [usd(1), usd(0)],
            chainlink: zero,
            gtBuyback: [usd(2), usd(6)],
          },
        },
      },
    });

    expect(Array.from(data.feeFlow.inputs.evm.oc)).toEqual([10, 20]);
    expect(Array.from(data.feeFlow.inputs.sol.reserves)).toEqual([0, 6]);
    expect(Array.from(data.feeFlow.outputs.sol.gt)).toEqual([2, 6]);
    expect(Array.from(data.feeFlow.outputs.evm.lp)).toEqual([6, 12]);
  });

  it("builds every tab without any document, so cards can show their empty state", () => {
    const data = buildStatsData({});

    expect(data.axis.n).toBe(0);
    const tabs = getStatsTabs("en", data);
    expect(tabs.map((tab) => tab.id)).toEqual(["overview", "fees", "protocol", "liquidity"]);
  });

  it("reads the last full day's volume and fees from the trading summary, which stays off the day axis", () => {
    const data = buildStatsData({
      "trading-summary": {
        id: "trading-summary",
        kind: "summary",
        unit: "usd",
        dataThrough: "2026-11-30",
        volume: { lastDay: usd(826.2), last7Days: usd(2142.2) },
        fees: { lastDay: usd(0.15), last7Days: null },
      },
      "total-volume": series("total-volume", "flow", "usd", "2026-11-28", "2026-11-30", {
        total: [usd(31.4), usd(74), usd(826.2)],
      }),
    });

    expect(data.lastDay).toEqual({ day: ts("2026-11-30"), volume: 826.2, fees: 0.15 });
    // a summary has no daily arrays: the axis comes from the daily documents only
    expect(data.axis.start).toBe(ts("2026-11-28"));
    expect(data.axis.n).toBe(3);
    expect(buildStatsData({}).lastDay).toBeUndefined();
  });

  it("opens a top trader's page on Arbitrum, then Avalanche, and gives Solana wallets none", () => {
    const row = (account: string, chains: string[]) => ({ account, chains, volume: usd(1), trades: 1 });
    const data = buildStatsData({
      "top-users": {
        id: "top-users",
        kind: "ranking",
        unit: "usd",
        dataThrough: "2026-11-30",
        periods: {
          "30d": [
            row("0x1111111111111111111111111111111111111111", ["arbitrum", "avalanche"]),
            row("0x2222222222222222222222222222222222222222", ["avalanche"]),
            row("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", ["solana"]),
          ],
        },
      },
    });

    expect(data.topUsers["30D"].map((r) => [r.chains, r.traderChainId])).toEqual([
      [["Arbitrum", "Avalanche"], ARBITRUM],
      [["Avalanche"], AVALANCHE],
      [["Solana"], undefined],
    ]);
  });

  it("adds the GMX staked to the GM pools for the TVL, and keeps the GM pools on their own for the Liquidity tab", () => {
    const data = buildStatsData({
      "tvl-total": series("tvl-total", "stock", "usd", "2026-11-29", "2026-11-30", {
        evm: [usd(150), usd(151)],
        solana: [usd(18), usd(18)],
        stakedGmx: [usd(45), usd(46)],
      }),
      "tvl-by-chain": series("tvl-by-chain", "stock", "usd", "2026-11-29", "2026-11-30", {
        evm: [usd(150), usd(151)],
        solana: [usd(18), usd(18)],
      }),
    });

    expect(Array.from(data.totals.tvl)).toEqual([213, 215]);
    expect(Array.from(data.totals.gmPools)).toEqual([168, 169]);
  });

  it("loads the trading summary and the TVL with staked GMX on the Overview tab only", () => {
    expect(TAB_DOCS.overview).toEqual(expect.arrayContaining(["trading-summary", "tvl-total"]));
    expect(TAB_DOCS.overview).not.toContain("tvl-by-chain");
    expect(TAB_DOCS.liquidity).toEqual(["tvl-by-chain", "tvl-by-asset", "glv-composition"]);
  });
});

describe("aggregate", () => {
  const axis = { start: ts("2024-01-29"), end: ts("2024-02-07"), days: [] as number[], n: 10 };
  for (let i = 0; i < axis.n; i++) axis.days.push(axis.start + i * DAY);
  const values = (list: number[]) => new Float64Array(list);
  const flow: StatsSeries = { key: "v", label: "", color: "", arr: values([1, 1, 1, 1, 1, 1, 1, 2, 2, 2]) };
  const stock: StatsSeries = { key: "s", label: "", color: "", arr: values([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) };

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

  it("starts at the series' first day", () => {
    const rows = aggregate(axis, [flow], "flow", "D", 7);

    expect(rows.map((row) => row.d)).toEqual([ts("2024-02-05"), ts("2024-02-06"), ts("2024-02-07")]);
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

describe("chart cards", () => {
  it("opens the trading volume cards monthly, with bars only", () => {
    const cards = getStatsTabs("en", buildStatsData({}))[0].sections[0].cards;
    const volume = cards.filter((card) => "id" in card && card.id.startsWith("pv-"));

    expect(volume).toHaveLength(2);
    for (const card of volume) {
      expect(card).toMatchObject({ defaultGrain: "M", types: ["stackedBar", "pct"] });
    }
  });

  it("shows open interest by side for all markets and per asset group", () => {
    const sides = (long: number, short: number) => ({ long: [usd(long)], short: [usd(short)] });
    const data = buildStatsData({
      "open-interest-long-short": {
        id: "open-interest-long-short",
        kind: "stock",
        unit: "usd",
        from: "2026-11-25",
        dataThrough: "2026-11-25",
        variants: { all: sides(30, 20), btc: sides(10, 5) },
      },
    });

    expect(data.daily.openInterestBySide.all.long[0]).toBe(30);
    expect(data.daily.openInterestBySide.btc.short[0]).toBe(5);
    // a group the document doesn't have is empty
    expect(Array.from(data.daily.openInterestBySide.eth.long)).toEqual([0]);
    const card = getStatsTabs("en", data)[0].sections[0].cards.find((c) => "id" in c && c.id === "oi-side");
    // long goes up from the axis, short down
    expect(card).toMatchObject({ mirror: ["short"] });
    expect(card && "variants" in card ? card.variants?.map((variant) => variant.id) : []).toEqual([
      "all",
      "btc",
      "eth",
      "sol",
      "rwa",
      "other",
    ]);
  });

  it("keeps the Fees tab's first chart to bars, without a table", () => {
    const tab = getStatsTabs("en", buildStatsData({})).find((t) => t.id === "fees")!;
    const cards = tab.sections[0].cards;

    expect(tab.label).toBe("Fees");
    expect(cards[0]).toMatchObject({ id: "fees", types: ["bar", "barCum"], noTable: true });
    const split = cards.find((c) => "id" in c && c.id === "split");
    expect(split && "series" in split ? split.series?.[0].label : null).toBe("Position");
    expect(cards.filter((c) => "special" in c).map((c) => ("special" in c ? c.special : null))).toEqual(["feeflow"]);
  });

  it("opens GMX staked monthly, as net flow bars with the total line only, and gives the buyback one card", () => {
    const sections = getStatsTabs("en", buildStatsData({})).find((t) => t.id === "protocol")!.sections;
    const staked = sections.flatMap((s) => s.cards).find((c) => "id" in c && c.id === "gmx-staked");
    const buyback = sections.find((s) => s.label === "Buyback")!;

    expect(staked).toMatchObject({ types: ["flowTotal"], defaultGrain: "M" });
    expect(buyback.top).toBeUndefined();
    expect(buyback.cards).toEqual([{ special: "buyback", docs: ["gmx-buyback", "gmx-token"] }]);
  });
});

describe("liquidity tab", () => {
  it("opens with a full GM pool value chart card: EVM plus Solana, with the latest value as its headline", () => {
    const data = buildStatsData({
      "tvl-by-chain": series("tvl-by-chain", "stock", "usd", "2026-11-24", "2026-11-25", {
        evm: [usd(300), usd(310)],
        solana: [usd(20), usd(25)],
      }),
    });
    const section = getStatsTabs("en", data).find((t) => t.id === "liquidity")!.sections[0];
    const card = section.cards[0];

    expect(section.top).toBeUndefined();
    expect(card).toMatchObject({
      id: "tvl-total",
      kind: "stock",
      headline: true,
      span2: true,
      types: ["area", "bar"],
      title: "GM pool value",
      breakdown: "All chains, GLV included",
    });
    expect("series" in card ? Array.from(card.series![0].arr) : []).toEqual([320, 335]);
  });

  it("opens every Liquidity chart monthly", () => {
    const cards = getStatsTabs("en", buildStatsData({}))
      .find((t) => t.id === "liquidity")!
      .sections.flatMap((s) => s.cards);

    expect(cards.map((c) => ("id" in c ? [c.id, c.defaultGrain] : null))).toEqual([
      ["tvl-total", "M"],
      ["tvl-chain", "M"],
      ["tvl-market", "M"],
      ["glv", "M"],
    ]);
  });

  it("picks the GLV vault from a dropdown, while other cards keep their variant buttons", () => {
    const cards = ["liquidity", "overview"].flatMap((tab) =>
      getStatsTabs("en", buildStatsData({}))
        .find((t) => t.id === tab)!
        .sections.flatMap((s) => s.cards)
    );

    expect(cards.flatMap((c) => ("variants" in c && c.variants ? [[c.id, !!c.variantDropdown]] : []))).toEqual([
      ["glv", true],
      ["oi-side", false],
    ]);
  });
});

describe("buybackAnnualizedRate", () => {
  // Wed 2026-10-07 to Wed 2026-11-25; buys on Tuesdays
  const start = ts("2026-10-07");
  const axis = { start, end: ts("2026-11-25"), days: [] as number[], n: 50 };
  for (let i = 0; i < axis.n; i++) axis.days.push(start + i * DAY);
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
