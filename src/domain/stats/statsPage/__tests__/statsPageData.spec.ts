import { describe, expect, it } from "vitest";

import { ARBITRUM, AVALANCHE } from "config/chains";
import { getContract } from "config/contracts";
import { TREASURY_WALLET_ADDRESSES } from "domain/stats/treasury/useTreasury";
import { bigintToNumber } from "lib/numbers";
import type { IHttp } from "sdk/utils/http/types";

import { fetchStatsPageChart } from "../api";
import { parseStatsPageChart } from "../statsPageData";

const ts = (day: string) => Date.parse(day + "T00:00:00Z") / 1000;
const usd = (n: number) => (BigInt(Math.round(n * 100)) * 10n ** 28n).toString();
const gmx = (n: number) => (BigInt(n) * 10n ** 18n).toString();
const series = (id: string, kind: "flow" | "stock", unit: string, from: string, dataThrough: string, s: object) => ({
  id,
  kind,
  unit,
  from,
  dataThrough,
  series: s,
});
const unique = (periods: object) => ({
  id: "active-traders",
  kind: "unique",
  unit: "wallets",
  dataThrough: "2023-07-24",
  periods,
});
const period = (buckets: string[], evm: number[]) => ({ buckets, series: { evm, solana: evm.map(() => 0) } });
const snapshot = (id: string, fields: object) => ({
  id,
  kind: "snapshot",
  asOf: "2026-11-25T17:28:35.455Z",
  ...fields,
});

describe("parseStatsPageChart", () => {
  it("puts each document on its own day axis, from its first day to its last published day", () => {
    const volume = parseStatsPageChart(
      "total-volume",
      series("total-volume", "flow", "usd", "2024-01-02", "2024-01-05", {
        total: [usd(1.5), usd(2), usd(3), usd(4)],
      })
    );
    const openInterest = parseStatsPageChart(
      "open-interest-by-chain",
      series("open-interest-by-chain", "stock", "usd", "2024-01-01", "2024-01-03", {
        evm: [usd(10), usd(11), usd(12)],
        solana: [usd(0), usd(1), usd(2)],
      })
    );

    // a document a day ahead of another keeps its own last day
    expect([volume.axis.start, volume.axis.end, volume.axis.n]).toEqual([ts("2024-01-02"), ts("2024-01-05"), 4]);
    expect(Array.from(volume.series.total)).toEqual([1.5, 2, 3, 4]);
    expect([openInterest.axis.start, openInterest.axis.end]).toEqual([ts("2024-01-01"), ts("2024-01-03")]);
    // the API's "solana" is the sol chain
    expect(Array.from(openInterest.series.sol)).toEqual([0, 1, 2]);
  });

  it("keeps the day before for a day without a treasury reading", () => {
    const data = parseStatsPageChart(
      "treasury-by-asset",
      series("treasury-by-asset", "stock", "usd", "2025-11-25", "2025-11-28", {
        stablecoins: [usd(5), null, usd(7), usd(8)],
        eth: [usd(1), null, usd(1), usd(1)],
        btc: [usd(0), null, usd(0), usd(0)],
        gmx: [usd(2), null, usd(2), usd(2)],
        other: [usd(0), null, usd(0), usd(0)],
      })
    );

    expect(Array.from(data.series.stable)).toEqual([5, 5, 7, 8]);
    expect(Array.from(data.series.gmx)).toEqual([2, 2, 2, 2]);
  });

  it("gives a period without traders 0 active traders, where the API leaves the period out", () => {
    const data = parseStatsPageChart(
      "active-traders",
      unique({
        "1d": period(["2023-07-20", "2023-07-21", "2023-07-23", "2023-07-24"], [5, 6, 7, 8]),
        "1w": period(["2023-07-17", "2023-07-24"], [12, 8]),
        "1m": period(["2023-07-01"], [20]),
        "1y": period(["2023-01-01"], [20]),
      })
    );

    expect(data.axis.start).toBe(ts("2023-07-20"));
    expect(data.rowsByGrain.D?.map((row) => row.evm)).toEqual([5, 6, 0, 7, 8]);
    expect(data.rowsByGrain.W?.map((row) => [row.d, row.evm, row.p])).toEqual([
      [ts("2023-07-17"), 12, false],
      [ts("2023-07-24"), 8, true],
    ]);
    expect(data.rowsByGrain.Q).toBeUndefined();
    expect(Array.from(data.series.evm)).toEqual([5, 6, 0, 7, 8]);
  });

  it("reads token amounts with 18 decimals and starts the staking net flow on the document's second day", () => {
    const data = parseStatsPageChart(
      "gmx-staked",
      series("gmx-staked", "stock", "gmx", "2021-07-22", "2021-07-24", {
        total: [gmx(100), gmx(120), gmx(90)],
      })
    );

    expect(Array.from(data.series.total)).toEqual([100, 120, 90]);
    expect(Array.from(data.series.flow)).toEqual([0, 20, -30]);
  });

  it("reads amounts as exactly as bigintToNumber, negative ones and ones below a unit too", () => {
    const big = "123456789012345678901234567890123";
    const data = parseStatsPageChart(
      "total-volume",
      series("total-volume", "flow", "usd", "2026-11-23", "2026-11-25", { total: [usd(-1.5), "5", big] })
    );

    expect(Array.from(data.series.total)).toEqual([-1.5, 5e-30, bigintToNumber(BigInt(big), 30)]);
  });

  it("reads the buyback's GMX with 18 decimals and its USD estimate with 30", () => {
    const data = parseStatsPageChart(
      "gmx-buyback",
      series("gmx-buyback", "flow", "gmx", "2026-11-24", "2026-11-25", {
        gmx: [gmx(1000), gmx(0)],
        usd: [usd(8400), usd(0)],
      })
    );

    expect(Array.from(data.series.gmx)).toEqual([1000, 0]);
    expect(Array.from(data.series.usd)).toEqual([8400, 0]);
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
    const data = parseStatsPageChart(
      "gmx-holders",
      snapshot("gmx-holders", {
        totalSupply: gmx(1000),
        holders: [
          { ...holder("0xpool", "liquidity", 0, 300), name: "GMX V2" },
          holder(treasuryWallet.toUpperCase(), "wallet", 0, 200),
          holder("0xwallet", "wallet", 150, 50),
        ],
        other: { staked: gmx(100), notStaked: gmx(200) },
      })
    );

    expect(data.rows.map((row) => [row.type, row.gmx, row.staked])).toEqual([
      ["lp", 300, 0],
      ["treasury", 200, 0],
      ["wallet", 200, 150],
    ]);
    expect(data.rows[0].name).toBe("GMX V2");
    expect(data.rest).toEqual({ gmx: 300, staked: 100 });
    expect(data.supply).toBe(1000);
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
    const data = parseStatsPageChart(
      "gmx-holders",
      snapshot("gmx-holders", {
        totalSupply: gmx(1000),
        holders: [
          holder("0xF977814e90dA44bFA03b6295A0616a897441aceC", "wallet"),
          holder(getContract(ARBITRUM, "GmxVester"), "wallet"),
          holder("0xdEAD000000000000000042069420694206942069", "wallet"),
          holder("0xcex", "exchange", "KuCoin"),
          holder("0xwallet", "wallet"),
        ],
        other: { staked: gmx(0), notStaked: gmx(0) },
      })
    );

    const [binance, vester, burn, kucoin, wallet] = data.rows;
    expect([binance.type, binance.name]).toEqual(["exchange", "Binance"]);
    expect(vester.type).toBe("protocol");
    expect(vester.name).toMatchObject({ message: "esGMX vesting vault" });
    expect([burn.type, burn.name]).toEqual(["burn", undefined]);
    expect([kucoin.type, kucoin.name]).toEqual(["exchange", "KuCoin"]);
    expect([wallet.type, wallet.name]).toEqual(["wallet", undefined]);
  });

  it("keeps the fee-flow treasury reserves as their own input next to the fee types", () => {
    const zero = [usd(0), usd(0)];
    const data = parseStatsPageChart("fee-flow", {
      id: "fee-flow",
      kind: "flowGraph",
      unit: "usd",
      from: "2026-09-28",
      dataThrough: "2026-09-29",
      inputs: {
        evm: { openClose: [usd(10), usd(20)], borrowing: zero, liquidation: zero, swap: zero, treasuryReserves: zero },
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
    });

    expect(data.axis.n).toBe(2);
    expect(Array.from(data.inputs.evm.oc)).toEqual([10, 20]);
    expect(Array.from(data.inputs.sol.reserves)).toEqual([0, 6]);
    expect(Array.from(data.outputs.sol.gt)).toEqual([2, 6]);
    expect(Array.from(data.outputs.evm.lp)).toEqual([6, 12]);
  });

  it("reads the last full day's volume and fees from the trading summary", () => {
    const data = parseStatsPageChart("trading-summary", {
      id: "trading-summary",
      kind: "summary",
      unit: "usd",
      dataThrough: "2026-11-30",
      volume: { lastDay: usd(826.2), last7Days: usd(2142.2) },
      fees: { lastDay: usd(0.15), last7Days: null },
    });

    expect(data).toEqual({ day: ts("2026-11-30"), volume: 826.2, fees: 0.15 });
  });

  it("opens a top trader's page on Arbitrum, then Avalanche, and gives Solana wallets none", () => {
    const row = (account: string, chains: string[]) => ({ account, chains, volume: usd(1), trades: 1 });
    const data = parseStatsPageChart("top-users", {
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
    });

    expect(data["30D"].map((r) => [r.chains, r.traderChainId])).toEqual([
      [["Arbitrum", "Avalanche"], ARBITRUM],
      [["Avalanche"], AVALANCHE],
      [["Solana"], undefined],
    ]);
    // a period the document doesn't have is an empty list
    expect(data["7D"]).toEqual([]);
  });

  it("reads open interest by side for all markets and every asset group", () => {
    const sides = (long: number, short: number) => ({ long: [usd(long)], short: [usd(short)] });
    const data = parseStatsPageChart("open-interest-long-short", {
      id: "open-interest-long-short",
      kind: "stock",
      unit: "usd",
      from: "2026-11-25",
      dataThrough: "2026-11-25",
      variants: {
        all: sides(30, 20),
        btc: sides(10, 5),
        eth: sides(8, 7),
        sol: sides(4, 3),
        rwa: sides(2, 1),
        other: sides(6, 4),
      },
    });

    expect(data.bySide.all.long[0]).toBe(30);
    expect(data.bySide.btc.short[0]).toBe(5);
  });

  it("starts each GLV vault on the first day it holds anything", () => {
    const data = parseStatsPageChart("glv-composition", {
      id: "glv-composition",
      kind: "stock",
      unit: "usd",
      from: "2026-11-23",
      dataThrough: "2026-11-25",
      variants: {
        "ETH-USDC": { ETH: [usd(5), usd(6), usd(7)], other: [usd(1), usd(1), usd(1)] },
        "SOL-USDC": { SOL: [usd(0), usd(0), usd(3)], other: [usd(0), usd(0), usd(0)] },
      },
    });

    expect(data.vaults.map((vault) => [vault.name, vault.startIdx])).toEqual([
      ["ETH-USDC", 0],
      ["SOL-USDC", 2],
    ]);
    expect(Array.from(data.vaults[1].markets.SOL)).toEqual([0, 0, 3]);
  });

  describe("rejects a document that doesn't match its format", () => {
    const fees = (fields: object = {}) => ({
      ...series("fees", "flow", "usd", "2026-11-29", "2026-11-30", { total: [usd(1), usd(2)] }),
      ...fields,
    });

    it.each([
      ["without series", fees({ series: undefined }), /fees.*series is not an object/],
      ["with an amount that isn't an integer", fees({ series: { total: ["1.5", usd(2)] } }), /series\.total\[0\]/],
      ["with an array shorter than its days", fees({ series: { total: [usd(1)] } }), /has 1 days, not 2/],
      ["with a day that isn't YYYY-MM-DD", fees({ dataThrough: "2026-11-3" }), /dataThrough is not a YYYY-MM-DD day/],
      ["of another kind", fees({ kind: "unique" }), /kind is "unique"/],
      ["of an unknown unit", fees({ unit: "eur" }), /unit "eur" is not known/],
    ])("%s", (_, doc, message) => {
      expect(() => parseStatsPageChart("fees", doc)).toThrow(message);
    });

    it("active traders without periods", () => {
      expect(() => parseStatsPageChart("active-traders", unique(undefined as never))).toThrow(/periods/);
    });

    it("a snapshot without its time", () => {
      const doc = { ...snapshot("gmx-token", {}), asOf: undefined };
      expect(() => parseStatsPageChart("gmx-token", doc)).toThrow(/asOf is not a string/);
    });

    it("like a failed request", async () => {
      const api = { fetchJson: async () => fees({ series: { total: [usd(1), "x"] } }) } as unknown as IHttp;

      await expect(fetchStatsPageChart(api, "fees")).rejects.toThrow(/Stats document "fees" can't be read/);
    });
  });
});
