import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/macro";

import { ARBITRUM, AVALANCHE } from "config/chains";
import { getContract } from "config/contracts";
import { USD_DECIMALS } from "config/factors";
import { TREASURY_WALLET_ADDRESSES } from "domain/stats/treasury/useTreasury";
import { SECONDS_IN_DAY } from "lib/dates";

import {
  bucketEnd,
  bucketStart,
  type DailyValues,
  type Grain,
  makeAxis,
  netFlow,
  type StatsAxis,
  type StatsRow,
} from "./dailySeries";
import type { StatsPageChartId } from "./types";

/*
 * The Stats page's data, one document at a time. parseStatsPageChart checks a stats API document against its format
 * (types.ts) and turns it into the shapes below: numbers instead of decimal strings, the page's keys, and daily
 * arrays on the document's own day axis.
 */

export type ChainKey = "evm" | "sol";
/** The networks of the EVM chain: their open interest adds up to EVM's. */
export type EvmNetworkKey = "arbitrum" | "avalanche";
/** All chains, or one of them. */
export type ChainView = "all" | ChainKey;
/** With a referral code, or without one. GMX's own discount codes count as organic. */
export type ReferralKey = "referral" | "organic";
/** Asset groups: the same asset on different chains is one group. */
export type BucketKey = "btc" | "eth" | "sol" | "rwa" | "other";
/** All markets, or one asset group. */
export type OpenInterestGroup = "all" | BucketKey;
export type Side = "long" | "short";
export type FeeType = "oc" | "borrow" | "liq" | "swap";
export type TreasuryAssetKey = "stable" | "eth" | "btc" | "gmx" | "other";
/** Treasury reserves: treasury money spent on GT buybacks beyond the day's fees (Solana). Not a fee. */
export type FeeFlowInput = FeeType | "reserves";
export type FeeFlowOutput = "lp" | "referrals" | "stakers" | "treasury" | "chainlink" | "gt";
export type TopPeriod = "7D" | "30D" | "All";
export type HolderType = "wallet" | "treasury" | "exchange" | "lp" | "protocol" | "burn";

/** A daily document on its own day axis, one array per series. Amounts are in USD unless noted. */
export type StatsDaily<K extends string> = { axis: StatsAxis; series: Record<K, DailyValues> };

/** Like StatsDaily, for all chains and for each chain. */
export type StatsByChain<K extends string> = { axis: StatsAxis; byChain: Record<ChainView, Record<K, DailyValues>> };

/** A market's liquidations by side (USD), its pools and chains added up. The name is the market's, like "BTC/USD". */
export type MarketLiquidations = { name: string; long: DailyValues; short: DailyValues };

/** A referral code's volume (USD) per week, for the weeks it has any; a week is the UTC day of its Monday. */
export type ReferralCodeVolume = { chain: ChainKey; code: string; weeks: number[]; volume: number[] };

/** Perps plus swaps volume and fees (USD) of the last full UTC day `day` (UTC seconds). */
export type TradingSummary = { day: number; volume: number; fees: number };

/** One of the traders with the largest perps volume (USD) in a period, largest first. */
export type TopUserRow = {
  address: string;
  chains: string[];
  /** The chain to open the trader's page on: Arbitrum first, then Avalanche. Solana wallets have no trader page. */
  traderChainId: number | undefined;
  volume: number;
  trades: number;
};

/**
 * A GMX holder, current snapshot. Staked GMX is counted under its owner; LP pools can't stake.
 * `name` is who holds it: an LP pool's venue (from the API) or the owner of a known address.
 */
export type HolderRow = {
  address: string;
  name?: string | MessageDescriptor;
  type: HolderType;
  gmx: number;
  staked: number;
};

/** The largest GMX holders (largest first) and what everyone else holds, in GMX. */
export type GmxHolders = { rows: HolderRow[]; rest: { gmx: number; staked: number }; supply: number };

/** GMX token snapshot: the supply in GMX, the rest in USD. asOf in UTC seconds. */
export type GmxTokenSnapshot = { asOf: number; price: number; supply: number; marketCap: number };

/** How the GMX supply splits, in GMX; liquidity is per venue (Uniswap, TraderJoe, GMX V2). */
export type GmxDistribution = { supply: number; staked: number; notStaked: number; liquidity: Record<string, number> };

/** What the treasury wallets hold now, by asset type (USD). asOf in UTC seconds. */
export type TreasuryHoldings = { asOf: number; total: number; byAsset: Record<TreasuryAssetKey, number> };

/** Where each day's fees go, per chain. A chain's inputs and outputs add up to the same total every day. */
export type FeeFlow = {
  axis: StatsAxis;
  inputs: Record<ChainKey, Record<FeeFlowInput, DailyValues>>;
  outputs: Record<ChainKey, Record<FeeFlowOutput, DailyValues>>;
};

/** A GLV vault: the value of its GM tokens by the market's asset (stock), from the axis index it first holds anything. */
export type GlvVault = { name: string; startIdx: number; markets: Record<string, DailyValues> };

/** Distinct trading wallets: per day on the axis, and per period from the source (they can't be added up from days). */
export type ActiveTraders = StatsDaily<ChainKey> & { rowsByGrain: Partial<Record<Grain, StatsRow[]>> };

/** Each document's data. */
export type StatsPageChartData = {
  /** Perps plus swaps, all chains. */
  "total-volume": StatsDaily<"total">;
  /** Perps trading volume. */
  "trading-volume-by-chain": StatsDaily<ChainKey>;
  "trading-volume-by-asset": StatsDaily<BucketKey>;
  /** Swap volume of swap orders. */
  "swap-volume": StatsDaily<"total">;
  "trades-by-asset": StatsDaily<BucketKey>;
  /** The size of the positions liquidated, by side. */
  "liquidations-by-side": StatsByChain<Side>;
  /** The same per market, one entry per market in the document's order. */
  "liquidations-by-market": { axis: StatsAxis; markets: MarketLiquidations[] };
  /** Open interest at entry value (stock). EVM is Arbitrum plus Avalanche. */
  "open-interest-by-chain": StatsDaily<ChainKey | EvmNetworkKey>;
  "open-interest-by-asset": StatsDaily<BucketKey>;
  /** Open interest by side, for all markets and per asset group (stock). Long plus short is the total. */
  "open-interest-long-short": { axis: StatsAxis; bySide: Record<OpenInterestGroup, Record<Side, DailyValues>> };
  "active-traders": ActiveTraders;
  /** Wallets that traded for the first time that day. */
  "new-traders": StatsDaily<ChainKey>;
  /** The same, split by whether the wallet had a referral code on the day of its first trade. */
  "new-traders-by-referral": StatsByChain<ReferralKey>;
  /** Perps trading volume, split by whether the trader had a referral code. */
  "trading-volume-by-referral": StatsByChain<ReferralKey>;
  /** The weekly volume of each referral code. The axis runs from the first week's Monday to the last published day. */
  "trading-volume-by-referral-code": { axis: StatsAxis; codes: ReferralCodeVolume[] };
  /**
   * Referral codes created: on EVM the day a code is registered (once, when registered on both networks), on Solana
   * the day a wallet first uses it, as code creation isn't recorded there.
   */
  "referral-codes-created": StatsDaily<ChainKey>;
  "top-users": Record<TopPeriod, TopUserRow[]>;
  /** Gross fees, funding excluded. The chain split and the fee-type split each add up to the total. */
  fees: StatsDaily<"total">;
  "fees-by-chain": StatsDaily<ChainKey>;
  "fee-split": StatsDaily<FeeType>;
  "fee-flow": FeeFlow;
  "trading-summary": TradingSummary;
  /** GM pool value (stock). GLV is not counted twice. */
  "tvl-by-chain": StatsDaily<ChainKey>;
  "tvl-by-asset": StatsDaily<BucketKey>;
  /** The GM pools by chain and the GMX staked in USD (stock). */
  "tvl-total": StatsDaily<ChainKey | "stakedGmx">;
  "glv-composition": { axis: StatsAxis; vaults: GlvVault[] };
  /** GMX staked (stock, GMX) and its daily net flow (GMX). Arbitrum and Avalanche. */
  "gmx-staked": StatsDaily<"total" | "flow">;
  /** esGMX staked (stock, esGMX) and its daily net flow (esGMX). Arbitrum and Avalanche. */
  "esgmx-staked": StatsDaily<"total" | "flow">;
  /** esGMX held by the vesting contracts (stock, esGMX). */
  "esgmx-vesting": StatsDaily<"total">;
  /** GMX bought back that day (GMX), and its USD estimate at the day's closing price. */
  "gmx-buyback": StatsDaily<"gmx" | "usd">;
  "gmx-token": GmxTokenSnapshot;
  "gmx-distribution": GmxDistribution;
  "gmx-holders": GmxHolders;
  "treasury-holdings": TreasuryHoldings;
  /** Treasury value by asset type (stock). */
  "treasury-by-asset": StatsDaily<TreasuryAssetKey>;
};

/** The documents the page shows. */
export type StatsPageDataId = keyof StatsPageChartData & StatsPageChartId;

/* ---------------- reading the API format ---------------- */

type RawObject = Record<string, unknown>;

class InvalidDocumentError extends Error {}

function invalid(path: string, problem: string): never {
  throw new InvalidDocumentError(`${path} ${problem}`);
}

function readObject(value: unknown, path: string): RawObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid(path, "is not an object");
  return value as RawObject;
}

function readArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(path, "is not an array");
  return value;
}

function readString(value: unknown, path: string): string {
  if (typeof value !== "string") invalid(path, "is not a string");
  return value;
}

const DAY_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

/** A YYYY-MM-DD UTC day, in UTC seconds. */
function readDay(value: unknown, path: string): number {
  const day = readString(value, path);
  const ms = Date.parse(day + "T00:00:00Z");
  if (!DAY_FORMAT.test(day) || Number.isNaN(ms)) invalid(path, "is not a YYYY-MM-DD day");
  return ms / 1000;
}

/** An ISO time, in UTC seconds. */
function readTime(value: unknown, path: string): number {
  const ms = Date.parse(readString(value, path));
  if (Number.isNaN(ms)) invalid(path, "is not a time");
  return ms / 1000;
}

const INTEGER_FORMAT = /^-?\d+$/;

/**
 * An amount: an integer string with `decimals` decimals, read by putting the decimal point into the string. As exact
 * as bigintToNumber (Number(x) / 10 ** decimals is not: 1.5 comes out as 1.4999999999999998), and without BigInt,
 * which made the largest document (GLV composition) about 3 times slower to read.
 */
function readAmount(value: unknown, decimals: number, path: string): number {
  if (typeof value !== "string" || !INTEGER_FORMAT.test(value)) invalid(path, "is not an integer string");
  const negative = value.startsWith("-");
  const digits = (negative ? value.slice(1) : value).padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  const amount = parseFloat(`${digits.slice(0, point)}.${digits.slice(point)}`);
  return negative && amount !== 0 ? -amount : amount;
}

function readCount(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid(path, "is not a number");
  return value;
}

function readKind<K extends string>(doc: RawObject, kinds: readonly K[]): K {
  const kind = readString(doc.kind, "kind");
  if (!kinds.includes(kind as K)) invalid("kind", `is "${kind}", not ${kinds.join(" or ")}`);
  return kind as K;
}

const TOKEN_DECIMALS = 18;

/** The decimals of a unit's amounts; counts (wallets, trades) are plain numbers. */
function unitDecimals(unit: string): number | undefined {
  if (unit === "usd") return USD_DECIMALS;
  if (unit === "gmx" || unit === "esgmx") return TOKEN_DECIMALS;
  if (unit === "wallets" || unit === "count") return undefined;
  invalid("unit", `"${unit}" is not known`);
}

type DailyKind = "flow" | "stock";

/** A daily document's days and how to read its arrays. */
function readDailyDocument(doc: RawObject, kinds: readonly (DailyKind | "flowGraph")[] = ["flow", "stock"]) {
  const kind = readKind(doc, kinds) === "stock" ? "stock" : "flow";
  const from = readDay(doc.from, "from");
  const to = readDay(doc.dataThrough, "dataThrough");
  if (to < from) invalid("dataThrough", "is before from");
  const axis = makeAxis(from, to);
  const unit = readString(doc.unit, "unit");
  const decimals = unitDecimals(unit);
  return {
    axis,
    /** An array with one value per day of the axis. A null day (no reading) keeps the day before for a stock, 0 for a flow. */
    values(value: unknown, path: string, valueDecimals = decimals): DailyValues {
      const list = readArray(value, path);
      if (list.length !== axis.n) invalid(path, `has ${list.length} days, not ${axis.n}`);
      const out = new Float64Array(axis.n);
      let last = 0;
      list.forEach((item, i) => {
        if (item === null) {
          out[i] = kind === "stock" ? last : 0;
          return;
        }
        last =
          valueDecimals === undefined
            ? readCount(item, `${path}[${i}]`)
            : readAmount(item, valueDecimals, `${path}[${i}]`);
        out[i] = last;
      });
      return out;
    },
  };
}

/** Each key's array, from the API's key: `apiKeys` maps the page's keys to the document's. */
function readKeys<K extends string>(
  apiKeys: Record<K, string>,
  read: (apiKey: string) => DailyValues
): Record<K, DailyValues> {
  const out = {} as Record<K, DailyValues>;
  for (const key of Object.keys(apiKeys) as K[]) out[key] = read(apiKeys[key]);
  return out;
}

function readSeries<K extends string>(
  doc: RawObject,
  apiKeys: Record<K, string>,
  decimals: Partial<Record<K, number>> = {}
): StatsDaily<K> {
  const daily = readDailyDocument(doc);
  const series = readObject(doc.series, "series");
  const out = {} as Record<K, DailyValues>;
  for (const key of Object.keys(apiKeys) as K[]) {
    const apiKey = apiKeys[key];
    out[key] = daily.values(series[apiKey], `series.${apiKey}`, decimals[key] ?? undefined);
  }
  return { axis: daily.axis, series: out };
}

// The API calls the Solana chain "solana".
const CHAINS_API: Record<ChainKey, string> = { evm: "evm", sol: "solana" };
const BUCKETS_API: Record<BucketKey, string> = { btc: "btc", eth: "eth", sol: "sol", rwa: "rwa", other: "other" };
const TOTAL_API = { total: "total" };
const FEE_TYPES_API: Record<FeeType, string> = {
  oc: "openClose",
  borrow: "borrowing",
  liq: "liquidation",
  swap: "swap",
};
const FEE_FLOW_INPUTS_API: Record<FeeFlowInput, string> = { ...FEE_TYPES_API, reserves: "treasuryReserves" };
const FEE_FLOW_OUTPUTS_API: Record<FeeFlowOutput, string> = {
  lp: "pools",
  referrals: "referrals",
  stakers: "stakers",
  treasury: "treasury",
  chainlink: "chainlink",
  gt: "gtBuyback",
};
const TREASURY_CATEGORIES_API: Record<TreasuryAssetKey, string> = {
  stable: "stablecoins",
  eth: "eth",
  btc: "btc",
  gmx: "gmx",
  other: "other",
};
const OPEN_INTEREST_GROUPS: OpenInterestGroup[] = ["all", "btc", "eth", "sol", "rwa", "other"];

/** A stock and its daily net flow. */
function readStaked(doc: RawObject): StatsDaily<"total" | "flow"> {
  const { axis, series } = readSeries(doc, TOTAL_API);
  return { axis, series: { total: series.total, flow: netFlow(series.total) } };
}

function readOpenInterestBySide(doc: RawObject): StatsPageChartData["open-interest-long-short"] {
  const daily = readDailyDocument(doc);
  const variants = readObject(doc.variants, "variants");
  const bySide = {} as Record<OpenInterestGroup, Record<Side, DailyValues>>;
  for (const group of OPEN_INTEREST_GROUPS) {
    const sides = readObject(variants[group], `variants.${group}`);
    bySide[group] = {
      long: daily.values(sides.long, `variants.${group}.long`),
      short: daily.values(sides.short, `variants.${group}.short`),
    };
  }
  return { axis: daily.axis, bySide };
}

const CHAIN_VIEWS_API: Record<ChainView, string> = { all: "all", ...CHAINS_API };
const SIDES: Side[] = ["long", "short"];
const REFERRAL_KEYS: ReferralKey[] = ["referral", "organic"];

/** `variants[chain][key]`: all chains, EVM and Solana, each with the same keys. */
function readByChain<K extends string>(doc: RawObject, keys: readonly K[]): StatsByChain<K> {
  const daily = readDailyDocument(doc);
  const variants = readObject(doc.variants, "variants");
  const byChain = {} as Record<ChainView, Record<K, DailyValues>>;
  for (const view of Object.keys(CHAIN_VIEWS_API) as ChainView[]) {
    const path = `variants.${CHAIN_VIEWS_API[view]}`;
    const values = readObject(variants[CHAIN_VIEWS_API[view]], path);
    byChain[view] = {} as Record<K, DailyValues>;
    for (const key of keys) byChain[view][key] = daily.values(values[key], `${path}.${key}`);
  }
  return { axis: daily.axis, byChain };
}

function readMarketLiquidations(doc: RawObject): StatsPageChartData["liquidations-by-market"] {
  const daily = readDailyDocument(doc);
  const variants = readObject(doc.variants, "variants");
  const markets = Object.entries(variants).map(([name, value]): MarketLiquidations => {
    const sides = readObject(value, `variants.${name}`);
    return {
      name,
      long: daily.values(sides.long, `variants.${name}.long`),
      short: daily.values(sides.short, `variants.${name}.short`),
    };
  });
  return { axis: daily.axis, markets };
}

const WEEK = 7 * SECONDS_IN_DAY;
const MONDAY = 1;

/** Each code's weeks as the UTC day of their Monday, and their volume in USD. */
function readReferralCodes(doc: RawObject): StatsPageChartData["trading-volume-by-referral-code"] {
  const { axis } = readDailyDocument(doc, ["flow"]);
  if (new Date(axis.start * 1000).getUTCDay() !== MONDAY) invalid("from", "is not a Monday");
  const lastWeek = Math.floor((axis.end - axis.start) / WEEK);
  const codes = readArray(doc.codes, "codes").map((value, i): ReferralCodeVolume => {
    const path = `codes[${i}]`;
    const row = readObject(value, path);
    const apiChain = readString(row.chain, `${path}.chain`);
    const chain = (Object.keys(CHAINS_API) as ChainKey[]).find((key) => CHAINS_API[key] === apiChain);
    if (!chain) invalid(`${path}.chain`, `"${apiChain}" is not known`);
    const weeks = readArray(row.weeks, `${path}.weeks`).map((week, j) => {
      const n = readCount(week, `${path}.weeks[${j}]`);
      if (!Number.isInteger(n) || n < 0 || n > lastWeek)
        invalid(`${path}.weeks[${j}]`, "is not a week of the document");
      return axis.start + n * WEEK;
    });
    const volume = readArray(row.volume, `${path}.volume`).map((amount, j) =>
      readAmount(amount, USD_DECIMALS, `${path}.volume[${j}]`)
    );
    if (volume.length !== weeks.length) invalid(`${path}.volume`, "doesn't match the weeks");
    return { chain, code: readString(row.code, `${path}.code`), weeks, volume };
  });
  return { axis, codes };
}

function readGlvVaults(doc: RawObject): StatsPageChartData["glv-composition"] {
  const daily = readDailyDocument(doc);
  const variants = readObject(doc.variants, "variants");
  const vaults = Object.entries(variants).map(([name, value]): GlvVault => {
    const assets = readObject(value, `variants.${name}`);
    const markets: Record<string, DailyValues> = {};
    for (const [asset, values] of Object.entries(assets)) {
      markets[asset] = daily.values(values, `variants.${name}.${asset}`);
    }
    // The vaults launched on different days: a vault's chart starts on the first day it holds anything.
    let startIdx = Math.max(0, daily.axis.n - 1);
    for (const values of Object.values(markets)) {
      const i = values.findIndex((v) => v > 0);
      if (i >= 0 && i < startIdx) startIdx = i;
    }
    return { name, startIdx, markets };
  });
  return { axis: daily.axis, vaults };
}

/** `inputs[chain][feeType]` and `outputs[chain][destination]`, all in USD. */
function readFeeFlow(doc: RawObject): FeeFlow {
  const daily = readDailyDocument(doc, ["flowGraph"]);
  const side = <K extends string>(name: "inputs" | "outputs", apiKeys: Record<K, string>) => {
    const chains = readObject(doc[name], name);
    const chain = (key: ChainKey) => {
      const path = `${name}.${CHAINS_API[key]}`;
      const parts = readObject(chains[CHAINS_API[key]], path);
      return readKeys(apiKeys, (apiKey) => daily.values(parts[apiKey], `${path}.${apiKey}`, USD_DECIMALS));
    };
    return { evm: chain("evm"), sol: chain("sol") };
  };
  return {
    axis: daily.axis,
    inputs: side("inputs", FEE_FLOW_INPUTS_API),
    outputs: side("outputs", FEE_FLOW_OUTPUTS_API),
  };
}

const UNIQUE_PERIODS: { period: string; grain: Grain; required: boolean }[] = [
  { period: "1d", grain: "D", required: true },
  { period: "1w", grain: "W", required: true },
  { period: "1m", grain: "M", required: true },
  { period: "1q", grain: "Q", required: false },
  { period: "1y", grain: "Y", required: true },
];

/**
 * Active traders per period, one row per period from the first day with traders on. The API leaves out a period
 * without traders: 0.
 */
function readActiveTraders(doc: RawObject): ActiveTraders {
  readKind(doc, ["unique"]);
  const end = readDay(doc.dataThrough, "dataThrough");
  const periods = readObject(doc.periods, "periods");
  const sources: { grain: Grain; at: Map<number, number>; evm: number[]; sol: number[] }[] = [];
  for (const { period, grain, required } of UNIQUE_PERIODS) {
    if (periods[period] === undefined && !required) continue;
    const path = `periods.${period}`;
    const source = readObject(periods[period], path);
    const buckets = readArray(source.buckets, `${path}.buckets`).map((day, i) => readDay(day, `${path}.buckets[${i}]`));
    const series = readObject(source.series, `${path}.series`);
    const counts = (chain: string) => {
      const list = readArray(series[chain], `${path}.series.${chain}`);
      if (list.length !== buckets.length) invalid(`${path}.series.${chain}`, "doesn't match the buckets");
      return list.map((value, i) => readCount(value, `${path}.series.${chain}[${i}]`));
    };
    sources.push({ grain, at: new Map(buckets.map((day, i) => [day, i])), evm: counts("evm"), sol: counts("solana") });
  }
  const firstDay = Math.min(end, ...sources[0].at.keys());
  const axis = makeAxis(firstDay, end);
  const rowsByGrain: Partial<Record<Grain, StatsRow[]>> = {};
  for (const { grain, at, evm, sol } of sources) {
    const rows: StatsRow[] = [];
    for (let d = bucketStart(axis.start, grain); d <= axis.end; d = bucketEnd(d, grain) + SECONDS_IN_DAY) {
      const i = at.get(d);
      const p = bucketEnd(d, grain) > axis.end;
      rows.push({ d, p, evm: i === undefined ? 0 : evm[i], sol: i === undefined ? 0 : sol[i] } as StatsRow);
    }
    rowsByGrain[grain] = rows;
  }
  const series = { evm: new Float64Array(axis.n), sol: new Float64Array(axis.n) };
  rowsByGrain.D?.forEach((row, i) => {
    series.evm[i] = row.evm as number;
    series.sol[i] = row.sol as number;
  });
  return { axis, series, rowsByGrain };
}

const CHAIN_NAMES: Record<string, string> = { arbitrum: "Arbitrum", avalanche: "Avalanche", solana: "Solana" };
const TOP_PERIODS_API: Record<TopPeriod, string> = { "7D": "7d", "30D": "30d", All: "all" };

function readTopUsers(doc: RawObject): Record<TopPeriod, TopUserRow[]> {
  readKind(doc, ["ranking"]);
  const periods = readObject(doc.periods, "periods");
  const rows = (period: TopPeriod): TopUserRow[] => {
    const path = `periods.${TOP_PERIODS_API[period]}`;
    const list = periods[TOP_PERIODS_API[period]];
    if (list === undefined) return [];
    return readArray(list, path).map((value, i) => {
      const row = readObject(value, `${path}[${i}]`);
      const chains = readArray(row.chains, `${path}[${i}].chains`).map((chain, j) =>
        readString(chain, `${path}[${i}].chains[${j}]`)
      );
      return {
        address: readString(row.account, `${path}[${i}].account`),
        chains: chains.map((chain) => CHAIN_NAMES[chain] ?? chain),
        traderChainId: chains.includes("arbitrum") ? ARBITRUM : chains.includes("avalanche") ? AVALANCHE : undefined,
        volume: readAmount(row.volume, USD_DECIMALS, `${path}[${i}].volume`),
        trades: readCount(row.trades, `${path}[${i}].trades`),
      };
    });
  };
  return { "7D": rows("7D"), "30D": rows("30D"), All: rows("All") };
}

// The API doesn't mark treasury wallets among the holders: they are the wallets the treasury figures count.
const TREASURY_WALLETS = new Set(TREASURY_WALLET_ADDRESSES.map((address) => address.toLowerCase()));

type KnownHolder = { type: HolderType; name?: string | MessageDescriptor };

// Owners of large GMX holders that the API leaves as plain wallets, checked against the 50 largest on 2026-11-26.
// Exchanges: Dune's address labels (`labels.owner_addresses`). Dolomite and the TokenManager: their verified source
// (Sourcify) and Dune's `contracts.contract_mapping`. The staking trackers hold the GMX rewards they pay out, and the
// vesters hold the GMX that vested esGMX turns into.
const KNOWN_HOLDERS: Record<string, KnownHolder> = {
  "0x5a52e96bacdabb82fd05763e25335261b270efcb": { type: "exchange", name: "Binance" },
  "0xf977814e90da44bfa03b6295a0616a897441acec": { type: "exchange", name: "Binance" },
  "0xf89d7b9c864f589bbf53a82105107622b35eaa40": { type: "exchange", name: "Bybit" },
  "0x5f21f3ddcecdd11056c50dfb70d8d59fc1c7e3b3": { type: "exchange", name: "Bithumb" },
  "0xc882b111a75c0c657fc507c04fbfcd2cc984f071": { type: "exchange", name: "Gate.io" },
  "0x6bd780e7fdf01d77e4d475c821f1e7ae05409072": { type: "protocol", name: "Dolomite" },
  "0xdddc546e07f1374a07b270b7d863371e575ea96a": { type: "protocol", name: "GMX TokenManager" },
  "0xdead000000000000000042069420694206942069": { type: "burn" },
  ...Object.fromEntries(
    ([ARBITRUM, AVALANCHE] as const).flatMap((chainId): [string, KnownHolder][] => [
      [getContract(chainId, "ExtendedGmxTracker").toLowerCase(), { type: "protocol", name: msg`GMX staking rewards` }],
      [getContract(chainId, "GmxVester").toLowerCase(), { type: "protocol", name: msg`esGMX vesting vault` }],
    ])
  ),
};

const HOLDER_TYPES = ["wallet", "liquidity", "exchange"];

function readHolders(doc: RawObject): GmxHolders {
  readKind(doc, ["snapshot"]);
  readTime(doc.asOf, "asOf");
  const gmx = (value: unknown, path: string) => readAmount(value, TOKEN_DECIMALS, path);
  const rows = readArray(doc.holders, "holders").map((value, i): HolderRow => {
    const path = `holders[${i}]`;
    const holder = readObject(value, path);
    const address = readString(holder.address, `${path}.address`);
    const apiType = readString(holder.type, `${path}.type`);
    if (!HOLDER_TYPES.includes(apiType)) invalid(`${path}.type`, `"${apiType}" is not known`);
    const name = holder.name === undefined ? undefined : readString(holder.name, `${path}.name`);
    let type: HolderType = "wallet";
    if (apiType === "liquidity") type = "lp";
    else if (apiType === "exchange") type = "exchange";
    else if (TREASURY_WALLETS.has(address.toLowerCase())) type = "treasury";
    // the API's own type and name come first: the known owners only fill in plain wallets
    const known = type === "wallet" && !name ? KNOWN_HOLDERS[address.toLowerCase()] : undefined;
    const staked = gmx(holder.staked, `${path}.staked`);
    return {
      address,
      name: name ?? known?.name,
      type: known?.type ?? type,
      gmx: staked + gmx(holder.notStaked, `${path}.notStaked`),
      staked,
    };
  });
  const other = readObject(doc.other, "other");
  const restStaked = gmx(other.staked, "other.staked");
  return {
    rows,
    rest: { gmx: restStaked + gmx(other.notStaked, "other.notStaked"), staked: restStaked },
    supply: gmx(doc.totalSupply, "totalSupply"),
  };
}

function readGmxToken(doc: RawObject): GmxTokenSnapshot {
  readKind(doc, ["snapshot"]);
  return {
    asOf: readTime(doc.asOf, "asOf"),
    price: readAmount(doc.priceUsd, USD_DECIMALS, "priceUsd"),
    supply: readAmount(doc.totalSupply, TOKEN_DECIMALS, "totalSupply"),
    marketCap: readAmount(doc.marketCapUsd, USD_DECIMALS, "marketCapUsd"),
  };
}

function readGmxDistribution(doc: RawObject): GmxDistribution {
  readKind(doc, ["snapshot"]);
  readTime(doc.asOf, "asOf");
  const liquidity: Record<string, number> = {};
  readArray(doc.liquidity, "liquidity").forEach((value, i) => {
    const venue = readObject(value, `liquidity[${i}]`);
    const name = readString(venue.name, `liquidity[${i}].name`);
    liquidity[name] = (liquidity[name] ?? 0) + readAmount(venue.amount, TOKEN_DECIMALS, `liquidity[${i}].amount`);
  });
  return {
    supply: readAmount(doc.totalSupply, TOKEN_DECIMALS, "totalSupply"),
    staked: readAmount(doc.staked, TOKEN_DECIMALS, "staked"),
    notStaked: readAmount(doc.notStaked, TOKEN_DECIMALS, "notStaked"),
    liquidity,
  };
}

function readTreasuryHoldings(doc: RawObject): TreasuryHoldings {
  readKind(doc, ["snapshot"]);
  const categories = readObject(doc.categories, "categories");
  const byAsset = {} as Record<TreasuryAssetKey, number>;
  for (const key of Object.keys(TREASURY_CATEGORIES_API) as TreasuryAssetKey[]) {
    const apiKey = TREASURY_CATEGORIES_API[key];
    byAsset[key] = readAmount(categories[apiKey], USD_DECIMALS, `categories.${apiKey}`);
  }
  return { asOf: readTime(doc.asOf, "asOf"), total: readAmount(doc.totalUsd, USD_DECIMALS, "totalUsd"), byAsset };
}

function readTradingSummary(doc: RawObject): TradingSummary {
  readKind(doc, ["summary"]);
  return {
    day: readDay(doc.dataThrough, "dataThrough"),
    volume: readAmount(readObject(doc.volume, "volume").lastDay, USD_DECIMALS, "volume.lastDay"),
    fees: readAmount(readObject(doc.fees, "fees").lastDay, USD_DECIMALS, "fees.lastDay"),
  };
}

const PARSERS: { [Id in StatsPageDataId]: (doc: RawObject) => StatsPageChartData[Id] } = {
  "total-volume": (doc) => readSeries(doc, TOTAL_API),
  "trading-volume-by-chain": (doc) => readSeries(doc, CHAINS_API),
  "trading-volume-by-asset": (doc) => readSeries(doc, BUCKETS_API),
  "swap-volume": (doc) => readSeries(doc, TOTAL_API),
  "trades-by-asset": (doc) => readSeries(doc, BUCKETS_API),
  "liquidations-by-side": (doc) => readByChain(doc, SIDES),
  "liquidations-by-market": readMarketLiquidations,
  "open-interest-by-chain": (doc) => readSeries(doc, { ...CHAINS_API, arbitrum: "arbitrum", avalanche: "avalanche" }),
  "open-interest-by-asset": (doc) => readSeries(doc, BUCKETS_API),
  "open-interest-long-short": readOpenInterestBySide,
  "active-traders": readActiveTraders,
  "new-traders": (doc) => readSeries(doc, CHAINS_API),
  "new-traders-by-referral": (doc) => readByChain(doc, REFERRAL_KEYS),
  "trading-volume-by-referral": (doc) => readByChain(doc, REFERRAL_KEYS),
  "trading-volume-by-referral-code": readReferralCodes,
  "referral-codes-created": (doc) => readSeries(doc, CHAINS_API),
  "top-users": readTopUsers,
  fees: (doc) => readSeries(doc, TOTAL_API),
  "fees-by-chain": (doc) => readSeries(doc, CHAINS_API),
  "fee-split": (doc) => readSeries(doc, FEE_TYPES_API),
  "fee-flow": readFeeFlow,
  "trading-summary": readTradingSummary,
  "tvl-by-chain": (doc) => readSeries(doc, CHAINS_API),
  "tvl-by-asset": (doc) => readSeries(doc, BUCKETS_API),
  "tvl-total": (doc) => readSeries(doc, { ...CHAINS_API, stakedGmx: "stakedGmx" }),
  "glv-composition": readGlvVaults,
  "gmx-staked": readStaked,
  "esgmx-staked": readStaked,
  "esgmx-vesting": (doc) => readSeries(doc, TOTAL_API),
  // The buyback document's unit is GMX; its usd series is in USD.
  "gmx-buyback": (doc) => readSeries(doc, { gmx: "gmx", usd: "usd" }, { usd: USD_DECIMALS }),
  "gmx-token": readGmxToken,
  "gmx-distribution": readGmxDistribution,
  "gmx-holders": readHolders,
  "treasury-holdings": readTreasuryHoldings,
  "treasury-by-asset": (doc) => readSeries(doc, TREASURY_CATEGORIES_API),
};

/**
 * A stats API document as the page's data. Throws when the document doesn't match its format (a missing field, an
 * amount that isn't an integer string, an array that doesn't cover its days...): the page then treats the document
 * like one that failed to load, and only the cards that read it say so.
 */
export function parseStatsPageChart<Id extends StatsPageDataId>(id: Id, raw: unknown): StatsPageChartData[Id] {
  try {
    return PARSERS[id](readObject(raw, "document"));
  } catch (error) {
    const reason = error instanceof InvalidDocumentError ? error.message : String(error);
    throw new Error(`Stats document "${id}" can't be read: ${reason}`);
  }
}
