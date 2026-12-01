/*
 * Stats page data.
 * The page reads everything from this module, in the shapes typed under "data contract". buildStatsData turns the
 * documents of the stats API (domain/statsPage) into these shapes, and StatsPage hands the result to the cards
 * through StatsDataProvider (statsDataState.tsx).
 */
import { tz } from "@date-fns/tz";
import type { MessageDescriptor } from "@lingui/core";
import { msg, t } from "@lingui/macro";
import { format } from "date-fns";

import { ARBITRUM, AVALANCHE } from "config/chains";
import { colors } from "config/colors";
import { getContract } from "config/contracts";
import { USD_DECIMALS } from "config/factors";
import { TREASURY_WALLET_ADDRESSES } from "domain/stats/treasury/useTreasury";
import type {
  StatsPageChartId,
  StatsPageDailyValue,
  StatsPageDocuments,
  StatsPageFlowGraphDocument,
  StatsPageGmxDistributionDocument,
  StatsPageGmxHoldersDocument,
  StatsPageGmxTokenDocument,
  StatsPageRankingDocument,
  StatsPageRankingPeriod,
  StatsPageSeriesDocument,
  StatsPageSummaryDocument,
  StatsPageTreasuryCategory,
  StatsPageTreasuryHoldingsDocument,
  StatsPageUniqueDocument,
  StatsPageUniquePeriod,
  StatsPageVariantsDocument,
} from "domain/statsPage/types";
import { bigintToNumber } from "lib/numbers";

/* ---------------- data contract ---------------- */

export type Grain = "D" | "W" | "M" | "Q" | "Y";
/** flow: summed over a period (volume, fees). stock: the value at the end of a period (OI, TVL). unique: distinct wallets in a period. */
export type SeriesKind = "flow" | "stock" | "unique";
export type Unit = "usd" | "count" | "gmx" | "esgmx";

export type ChainKey = "evm" | "sol";
/** Asset groups: the same asset on different chains is one group. */
export type BucketKey = "btc" | "eth" | "sol" | "rwa" | "other";
/** All markets, or one asset group. */
export type OpenInterestGroup = "all" | BucketKey;
export type Side = "long" | "short";
export type FeeType = "oc" | "borrow" | "liq" | "swap";
export type TreasuryAssetKey = "stable" | "eth" | "btc" | "gmx" | "other";

/**
 * One value per UTC day of the axis: index i is the day axis.days[i]. Days before a series starts are 0, and there are
 * no gaps. Flows hold the day's total, stocks the end-of-day value.
 */
export type DailyValues = Float64Array;

/** UTC seconds of the axis days: from the earliest first day of the loaded documents to the last day they all have. */
export type StatsAxis = { start: number; end: number; days: number[]; n: number };

/** Everything the charts read. Amounts are in USD unless noted. */
export type StatsDailyData = {
  /** Perps plus swaps, all chains. */
  totalVolume: DailyValues;
  /** Perps trading volume, by chain and by asset group. */
  volume: Record<ChainKey, DailyValues>;
  volumeByBucket: Record<BucketKey, DailyValues>;
  /** Open interest at entry value, by chain and by asset group (stock). */
  openInterest: Record<ChainKey, DailyValues>;
  openInterestByBucket: Record<BucketKey, DailyValues>;
  /** Open interest by side, for all markets and per asset group (stock). Long plus short is the total. */
  openInterestBySide: Record<OpenInterestGroup, Record<Side, DailyValues>>;
  /** GM pool value by chain and by market group (stock). GLV is not counted twice. */
  tvl: Record<ChainKey, DailyValues>;
  tvlByBucket: Record<BucketKey, DailyValues>;
  /** Number of trades by asset group. */
  trades: Record<BucketKey, DailyValues>;
  /** Swap volume of swap orders. */
  swapVolume: DailyValues;
  /** Gross fees, funding excluded. The chain split and the fee-type split each add up to the total. */
  fees: DailyValues;
  feesByChain: Record<ChainKey, DailyValues>;
  feesByType: Record<FeeType, DailyValues>;
  /**
   * Distinct trading wallets per day. Distinct wallets per week, month or year can't be added up from days, so they
   * come per period: see StatsData.activeTradersByGrain.
   */
  activeTraders: Record<ChainKey, DailyValues>;
  /** Wallets that traded for the first time that day. */
  newTraders: Record<ChainKey, DailyValues>;
  /** GMX staked (stock, GMX) and its daily net flow (GMX). Arbitrum and Avalanche. */
  gmxStaked: DailyValues;
  gmxStakedFlow: DailyValues;
  /** esGMX staked (stock, esGMX) and its daily net flow (esGMX). Arbitrum and Avalanche. */
  esGmxStaked: DailyValues;
  esGmxStakedFlow: DailyValues;
  /** esGMX held by the vesting contracts (stock, esGMX). */
  esGmxVesting: DailyValues;
  /** GMX bought back that day (GMX), and its USD estimate at the day's closing price. */
  buyback: DailyValues;
  buybackUsd: DailyValues;
  /** Treasury value by asset type (stock). */
  treasury: Record<TreasuryAssetKey, DailyValues>;
  /** GLV vaults: the value of the vault's GM tokens by asset (stock), from the vault's first day (UTC seconds). */
  glv: Record<string, { label: string; shortLabel: string; start: number; markets: Record<string, DailyValues> }>;
};

export type TopPeriod = "7D" | "30D" | "All";
/** One of the traders with the largest perps volume (USD) in a period, largest first. */
export type TopUserRow = {
  address: string;
  chains: string[];
  /** The chain to open the trader's page on: Arbitrum first, then Avalanche. Solana wallets have no trader page. */
  traderChainId: number | undefined;
  volume: number;
  trades: number;
};

export type HolderType = "wallet" | "treasury" | "exchange" | "lp" | "protocol" | "burn";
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

/** GMX token snapshot: amounts in GMX, the rest in USD. */
export type GmxTokenSnapshot = { price: number; supply: number; staked: number; stakedUsd: number; marketCap: number };

/** How the GMX supply splits, in GMX; liquidity is per venue (Uniswap, TraderJoe, GMX V2). */
export type GmxDistribution = { supply: number; staked: number; notStaked: number; liquidity: Record<string, number> };

/** What the treasury wallets hold now, by asset type (USD). asOf in UTC seconds. */
export type TreasuryHoldings = { asOf: number; total: number; byAsset: Record<TreasuryAssetKey, number> };

/** Treasury reserves: treasury money spent on GT buybacks beyond the day's fees (Solana). Not a fee. */
export type FeeFlowInput = FeeType | "reserves";
export type FeeFlowOutput = "lp" | "referrals" | "stakers" | "treasury" | "chainlink" | "gt";
/** Where each day's fees go, per chain. A chain's inputs and outputs add up to the same total every day. */
export type FeeFlow = {
  inputs: Record<ChainKey, Record<FeeFlowInput, DailyValues>>;
  outputs: Record<ChainKey, Record<FeeFlowOutput, DailyValues>>;
};

/** Everything the Stats page shows, built from the documents that loaded. */
export type StatsData = {
  axis: StatsAxis;
  daily: StatsDailyData;
  /** The axis index of each daily document's first day: its charts start there. */
  firstIdx: Partial<Record<StatsPageChartId, number>>;
  /** The documents that loaded. A card whose documents are missing shows "No data available". */
  loaded: ReadonlySet<StatsPageChartId>;
  /** Active traders per period, from the source. */
  activeTradersByGrain: Partial<Record<Grain, StatsRow[]>>;
  topUsers: Record<TopPeriod, TopUserRow[]>;
  holders: GmxHolders;
  gmxToken: GmxTokenSnapshot;
  gmxDistribution: GmxDistribution;
  treasuryHoldings: TreasuryHoldings;
  feeFlow: FeeFlow;
  /**
   * All chains: perps plus swaps volume, open interest, TVL (the GM pools plus the GMX staked, from tvl-total) and the
   * GM pools' value on their own (from tvl-by-chain).
   */
  totals: { volume: DailyValues; openInterest: DailyValues; tvl: DailyValues; gmPools: DailyValues };
  /** Perps plus swaps volume and fees (USD) of the last full UTC day `day` (UTC seconds), from the trading summary. */
  lastDay: { day: number; volume: number; fees: number } | undefined;
  allTime: { users: number; volume: number; fees: number };
};

export type StatsSeries = {
  key: string;
  label: string;
  color: string;
  arr: DailyValues;
  kind?: SeriesKind;
};

/** A chart row: d = UTC start of the period; p = partial, the current period that isn't over yet. */
export type StatsRow = { d: number; p: boolean } & Record<string, number | boolean>;

/* ---------------- chart colours (DS tokens, plus one lighter blue derived from blue-300) ---------------- */
// The design system has no categorical chart palette yet; these are picked from the existing colour tokens.
/** A lighter shade of a palette colour (mixed with white), for two shades of one hue. The design system has no blue-200 yet. */
function tint(hex: string, white: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (shift: number) => {
    const c = (n >> shift) & 255;
    return Math.round(c + (255 - c) * white)
      .toString(16)
      .padStart(2, "0");
  };
  return "#" + ch(16) + ch(8) + ch(0);
}

export const CHART_COLORS = {
  s1: "var(--color-blue-300)",
  s2: "var(--color-green-300)",
  s3: "var(--color-yellow-500)",
  s4: "var(--color-blue-100)",
  s5: "var(--color-red-400)",
  s6: "var(--color-green-100)",
  s7: "var(--color-red-100)",
  // a GLV vault shows eight assets
  s8: "var(--color-red-700)",
  other: "var(--color-slate-500)",
  pos: "var(--color-green-500)",
  neg: "var(--color-red-500)",
  muted: "var(--color-slate-100)",
  // The parts of a holder's GMX: staked and not staked are two shades of one blue (staked darker), LP pools stay green.
  // Both blues come from blue-300's value (the same in both themes), so they always stay one hue.
  staked: colors.blue[300].dark,
  notStaked: tint(colors.blue[300].dark, 0.3),
  lp: "var(--color-green-300)",
};

export const CHAINS: { key: ChainKey; label: string; color: string }[] = [
  { key: "evm", label: "EVM", color: CHART_COLORS.s1 },
  { key: "sol", label: "Solana", color: CHART_COLORS.s2 },
];
export const BUCKETS: { key: BucketKey; label: string; color: string }[] = [
  { key: "btc", label: "BTC", color: CHART_COLORS.s1 },
  { key: "eth", label: "ETH", color: CHART_COLORS.s2 },
  { key: "sol", label: "SOL", color: CHART_COLORS.s3 },
  { key: "rwa", label: "RWA", color: CHART_COLORS.s4 },
  { key: "other", label: "Other", color: CHART_COLORS.other },
];

/* ---------------- dates ---------------- */
export const DAY = 86400;
/** UTC seconds of a YYYY-MM-DD day. */
const dayTs = (day: string) => Date.parse(day + "T00:00:00Z") / 1000;
/** The axis index of a UTC day (seconds). */
export const idxOf = (axis: StatsAxis, ts: number) => Math.max(0, Math.round((ts - axis.start) / DAY));

export function bucketStart(ts: number, g: Grain) {
  if (g === "D") return ts;
  const d = new Date(ts * 1000);
  if (g === "W") return ts - ((d.getUTCDay() + 6) % 7) * DAY;
  if (g === "M") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
  if (g === "Q") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (d.getUTCMonth() % 3), 1) / 1000;
  return Date.UTC(d.getUTCFullYear(), 0, 1) / 1000;
}

export function bucketEnd(s: number, g: Grain) {
  if (g === "D") return s;
  const d = new Date(s * 1000);
  if (g === "W") return s + 6 * DAY;
  if (g === "M") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000 - DAY;
  if (g === "Q") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1) / 1000 - DAY;
  return Date.UTC(d.getUTCFullYear() + 1, 0, 1) / 1000 - DAY;
}

const IN_UTC = { in: tz("UTC") };

/** A period's label in UTC, like the app's other charts. long = full dates, for tooltips and tables. */
export function fmtDate(ts: number, g: Grain, long?: boolean) {
  const ms = ts * 1000;
  if (g === "Y") return format(ms, "yyyy", IN_UTC);
  if (g === "Q") return format(ms, "QQQ yyyy", IN_UTC);
  if (g === "M") return format(ms, long ? "MMM yyyy" : "MMM ''yy", IN_UTC);
  if (g === "W" && long)
    return format(ms, "MMM d", IN_UTC) + " – " + format(ms + 6 * DAY * 1000, "MMM d, yyyy", IN_UTC);
  return format(ms, long ? "MMM d, yyyy" : "MMM d", IN_UTC);
}

/** A snapshot's time in UTC, like "Nov 25, 2026 17:30". */
export function fmtTime(ts: number) {
  return format(ts * 1000, "MMM d, yyyy HH:mm", IN_UTC);
}

/* ---------------- formatting ---------------- */
const SUFFIX: Partial<Record<Unit, string>> = { gmx: " GMX", esgmx: " esGMX" };
const COMPACT: [number, string][] = [
  [1e3, "K"],
  [1e6, "M"],
  [1e9, "B"],
];

export function fmtCompact(v: number, unit: Unit, dec?: number) {
  const sign = v < 0 ? "-" : "";
  const x = Math.abs(v);
  const pre = unit === "usd" ? "$" : "";
  let i = -1;
  for (let j = 0; j < COMPACT.length; j++) if (x >= COMPACT[j][0]) i = j;
  if (i < 0) {
    if (Math.round(x) < 1000) return sign + pre + Math.round(x);
    i = 0;
  }
  let [div, suffix] = COMPACT[i];
  let s = (x / div).toFixed(dec ?? (x >= div * 10 ? 0 : 1));
  // 999,950 would round to "1000K": show the next unit instead ("1.0M")
  if (Number(s) >= 1000 && i < COMPACT.length - 1) {
    [div, suffix] = COMPACT[i + 1];
    s = (x / div).toFixed(dec ?? 1);
  }
  return sign + pre + s + suffix;
}

export const fmtFull = (v: number, unit: Unit) =>
  (v < 0 ? "-" : "") +
  (unit === "usd" ? "$" : "") +
  Math.round(Math.abs(v)).toLocaleString("en-US") +
  (SUFFIX[unit] || "");

export const fmtPct = (v: number) => v.toFixed(1) + "%";

export const pctChange = (a: number, b: number) => (b ? (a / b - 1) * 100 : 0);

export const fmtAddress = (address: string) => address.slice(0, 6) + "…" + address.slice(-4);

/* ---------------- data from the stats API ---------------- */
const TOKEN_DECIMALS = 18;

function unitDecimals(unit: string) {
  if (unit === "usd") return USD_DECIMALS;
  if (unit === "gmx" || unit === "esgmx") return TOKEN_DECIMALS;
  return 0;
}

/** An API amount as a number: strings are integers with `decimals` decimals; null (no reading) is NaN. */
function toNumber(value: StatsPageDailyValue | undefined, decimals: number) {
  if (value === null || value === undefined) return NaN;
  return typeof value === "number" ? value : bigintToNumber(BigInt(value), decimals);
}

const emptyDaily = (axis: StatsAxis): DailyValues => new Float64Array(axis.n);

/** A document's daily array placed on the axis. A null day (treasury history only, a stock) keeps the day before. */
function onAxis(
  axis: StatsAxis,
  from: string,
  values: StatsPageDailyValue[] | undefined,
  decimals: number
): DailyValues {
  const out = emptyDaily(axis);
  if (!values) return out;
  const offset = Math.round((dayTs(from) - axis.start) / DAY);
  let last = 0;
  for (let i = Math.max(0, -offset); i < values.length && offset + i < axis.n; i++) {
    const v = toNumber(values[i], decimals);
    if (!Number.isNaN(v)) last = v;
    out[offset + i] = last;
  }
  return out;
}

type DailyDocument = StatsPageSeriesDocument | StatsPageVariantsDocument | StatsPageFlowGraphDocument;

function isDailyDocument(doc: object | undefined): doc is DailyDocument {
  return doc !== undefined && "from" in doc && "dataThrough" in doc;
}

function makeAxis(docs: DailyDocument[]): StatsAxis {
  if (!docs.length) return { start: 0, end: 0, days: [], n: 0 };
  const start = Math.min(...docs.map((doc) => dayTs(doc.from)));
  // The axis ends on the last day every document has: a document published a day ahead is cut, never padded.
  const end = Math.min(...docs.map((doc) => dayTs(doc.dataThrough)));
  const days: number[] = [];
  for (let ts = start; ts <= end; ts += DAY) days.push(ts);
  return { start, end, days, n: days.length };
}

function seriesOf(axis: StatsAxis, doc: StatsPageSeriesDocument | undefined, key: string, decimals?: number) {
  return doc ? onAxis(axis, doc.from, doc.series[key], decimals ?? unitDecimals(doc.unit)) : emptyDaily(axis);
}

// The API calls the Solana chain "solana".
const byChain = (axis: StatsAxis, doc: StatsPageSeriesDocument | undefined): Record<ChainKey, DailyValues> => ({
  evm: seriesOf(axis, doc, "evm"),
  sol: seriesOf(axis, doc, "solana"),
});

const byBucket = (axis: StatsAxis, doc: StatsPageSeriesDocument | undefined): Record<BucketKey, DailyValues> => ({
  btc: seriesOf(axis, doc, "btc"),
  eth: seriesOf(axis, doc, "eth"),
  sol: seriesOf(axis, doc, "sol"),
  rwa: seriesOf(axis, doc, "rwa"),
  other: seriesOf(axis, doc, "other"),
});

const OPEN_INTEREST_GROUPS: OpenInterestGroup[] = ["all", "btc", "eth", "sol", "rwa", "other"];

function getOpenInterestBySide(axis: StatsAxis, doc: StatsPageVariantsDocument | undefined) {
  const side = (group: OpenInterestGroup, key: Side) =>
    doc ? onAxis(axis, doc.from, doc.variants[group]?.[key], unitDecimals(doc.unit)) : emptyDaily(axis);
  const out = {} as StatsDailyData["openInterestBySide"];
  for (const group of OPEN_INTEREST_GROUPS) out[group] = { long: side(group, "long"), short: side(group, "short") };
  return out;
}

function addArrays(n: number, ...list: DailyValues[]) {
  const out = new Float64Array(n);
  for (const a of list) for (let i = 0; i < n; i++) out[i] += a[i];
  return out;
}

const sumOf = (a: DailyValues) => a.reduce((x, y) => x + y, 0);

/** The change of a stock against the day before, from the second day of its document on. */
function netFlow(stock: DailyValues, fromIdx: number) {
  const out = new Float64Array(stock.length);
  for (let i = fromIdx + 1; i < stock.length; i++) out[i] = stock[i] - stock[i - 1];
  return out;
}

function mapKeys<K extends string>(apiKeys: Record<K, string>, get: (apiKey: string) => DailyValues) {
  const out = {} as Record<K, DailyValues>;
  for (const key of Object.keys(apiKeys) as K[]) out[key] = get(apiKeys[key]);
  return out;
}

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
const CHAINS_API: Record<ChainKey, string> = { evm: "evm", sol: "solana" };
const TREASURY_CATEGORIES_API: Record<TreasuryAssetKey, StatsPageTreasuryCategory> = {
  stable: "stablecoins",
  eth: "eth",
  btc: "btc",
  gmx: "gmx",
  other: "other",
};

function getFeeFlow(axis: StatsAxis, doc: StatsPageFlowGraphDocument | undefined): FeeFlow {
  const part = (side: "inputs" | "outputs", chain: ChainKey, key: string) =>
    doc ? onAxis(axis, doc.from, doc[side][CHAINS_API[chain]]?.[key], USD_DECIMALS) : emptyDaily(axis);
  const inputs = (chain: ChainKey) => mapKeys(FEE_FLOW_INPUTS_API, (key) => part("inputs", chain, key));
  const outputs = (chain: ChainKey) => mapKeys(FEE_FLOW_OUTPUTS_API, (key) => part("outputs", chain, key));
  return {
    inputs: { evm: inputs("evm"), sol: inputs("sol") },
    outputs: { evm: outputs("evm"), sol: outputs("sol") },
  };
}

function getGlvVaults(axis: StatsAxis, doc: StatsPageVariantsDocument | undefined): StatsDailyData["glv"] {
  const out: StatsDailyData["glv"] = {};
  if (!doc || !axis.n) return out;
  for (const [name, assets] of Object.entries(doc.variants)) {
    const markets: Record<string, DailyValues> = {};
    for (const [key, values] of Object.entries(assets)) markets[key] = onAxis(axis, doc.from, values, USD_DECIMALS);
    // The vaults launched on different days: a vault's chart starts on the first day it holds anything.
    let first = axis.n - 1;
    for (const values of Object.values(markets)) {
      const i = values.findIndex((v) => v > 0);
      if (i >= 0 && i < first) first = i;
    }
    out[name] = { label: "GLV · " + name, shortLabel: name, start: axis.days[first], markets };
  }
  return out;
}

const UNIQUE_GRAINS: [StatsPageUniquePeriod, Grain][] = [
  ["1d", "D"],
  ["1w", "W"],
  ["1m", "M"],
  ["1q", "Q"],
  ["1y", "Y"],
];

/** Active traders per period, one row per period from fromIdx on. The API leaves out a period without traders: 0. */
function getActiveTraderRows(axis: StatsAxis, doc: StatsPageUniqueDocument | undefined, fromIdx: number) {
  const out: Partial<Record<Grain, StatsRow[]>> = {};
  if (!doc || !axis.n) return out;
  for (const [period, g] of UNIQUE_GRAINS) {
    const source = doc.periods[period];
    if (!source) continue;
    const at = new Map(source.buckets.map((bucket, i) => [dayTs(bucket), i]));
    const value = (chain: string, i: number | undefined) => (i === undefined ? 0 : source.series[chain]?.[i] ?? 0);
    const rows: StatsRow[] = [];
    for (let d = bucketStart(axis.days[fromIdx], g); d <= axis.end; d = bucketEnd(d, g) + DAY) {
      const i = at.get(d);
      rows.push({ d, p: bucketEnd(d, g) > axis.end, evm: value("evm", i), sol: value("solana", i) } as StatsRow);
    }
    out[g] = rows;
  }
  return out;
}

function getActiveTradersDaily(axis: StatsAxis, rows: StatsRow[] | undefined): Record<ChainKey, DailyValues> {
  const out = { evm: emptyDaily(axis), sol: emptyDaily(axis) };
  for (const row of rows ?? []) {
    const i = Math.round((row.d - axis.start) / DAY);
    if (i < 0 || i >= axis.n) continue;
    out.evm[i] = row.evm as number;
    out.sol[i] = row.sol as number;
  }
  return out;
}

const CHAIN_NAMES: Record<string, string> = { arbitrum: "Arbitrum", avalanche: "Avalanche", solana: "Solana" };
const TOP_PERIODS_API: Record<TopPeriod, StatsPageRankingPeriod> = { "7D": "7d", "30D": "30d", All: "all" };

function getTopUsers(doc: StatsPageRankingDocument | undefined): Record<TopPeriod, TopUserRow[]> {
  const rows = (period: TopPeriod): TopUserRow[] =>
    (doc?.periods[TOP_PERIODS_API[period]] ?? []).map((row) => ({
      address: row.account,
      chains: row.chains.map((chain) => CHAIN_NAMES[chain] ?? chain),
      traderChainId: row.chains.includes("arbitrum")
        ? ARBITRUM
        : row.chains.includes("avalanche")
          ? AVALANCHE
          : undefined,
      volume: toNumber(row.volume, USD_DECIMALS),
      trades: row.trades,
    }));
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

function getHolders(doc: StatsPageGmxHoldersDocument | undefined): GmxHolders {
  if (!doc) return { rows: [], rest: { gmx: 0, staked: 0 }, supply: 0 };
  const gmx = (value: string) => toNumber(value, TOKEN_DECIMALS);
  const holderType = (type: string, address: string): HolderType => {
    if (type === "liquidity") return "lp";
    if (type === "exchange") return "exchange";
    return TREASURY_WALLETS.has(address.toLowerCase()) ? "treasury" : "wallet";
  };
  const rows = doc.holders.map((holder): HolderRow => {
    const staked = gmx(holder.staked);
    const type = holderType(holder.type, holder.address);
    // the API's own type and name come first: the known owners only fill in plain wallets
    const known = type === "wallet" && !holder.name ? KNOWN_HOLDERS[holder.address.toLowerCase()] : undefined;
    return {
      address: holder.address,
      name: holder.name ?? known?.name,
      type: known?.type ?? type,
      gmx: staked + gmx(holder.notStaked),
      staked,
    };
  });
  const restStaked = gmx(doc.other.staked);
  return {
    rows,
    rest: { gmx: restStaked + gmx(doc.other.notStaked), staked: restStaked },
    supply: gmx(doc.totalSupply),
  };
}

function getGmxToken(doc: StatsPageGmxTokenDocument | undefined): GmxTokenSnapshot {
  if (!doc) return { price: 0, supply: 0, staked: 0, stakedUsd: 0, marketCap: 0 };
  return {
    price: toNumber(doc.priceUsd, USD_DECIMALS),
    supply: toNumber(doc.totalSupply, TOKEN_DECIMALS),
    staked: toNumber(doc.staked, TOKEN_DECIMALS),
    stakedUsd: toNumber(doc.stakedUsd, USD_DECIMALS),
    marketCap: toNumber(doc.marketCapUsd, USD_DECIMALS),
  };
}

function getGmxDistribution(doc: StatsPageGmxDistributionDocument | undefined): GmxDistribution {
  if (!doc) return { supply: 0, staked: 0, notStaked: 0, liquidity: {} };
  const liquidity: Record<string, number> = {};
  for (const venue of doc.liquidity)
    liquidity[venue.name] = (liquidity[venue.name] ?? 0) + toNumber(venue.amount, TOKEN_DECIMALS);
  return {
    supply: toNumber(doc.totalSupply, TOKEN_DECIMALS),
    staked: toNumber(doc.staked, TOKEN_DECIMALS),
    notStaked: toNumber(doc.notStaked, TOKEN_DECIMALS),
    liquidity,
  };
}

function getTreasuryHoldings(doc: StatsPageTreasuryHoldingsDocument | undefined): TreasuryHoldings {
  const byAsset: Record<TreasuryAssetKey, number> = { stable: 0, eth: 0, btc: 0, gmx: 0, other: 0 };
  if (!doc) return { asOf: 0, total: 0, byAsset };
  for (const key of Object.keys(byAsset) as TreasuryAssetKey[])
    byAsset[key] = toNumber(doc.categories[TREASURY_CATEGORIES_API[key]], USD_DECIMALS);
  return { asOf: Date.parse(doc.asOf) / 1000, total: toNumber(doc.totalUsd, USD_DECIMALS), byAsset };
}

function getLastDay(doc: StatsPageSummaryDocument | undefined): StatsData["lastDay"] {
  if (!doc) return undefined;
  return {
    day: dayTs(doc.dataThrough),
    volume: toNumber(doc.volume.lastDay, USD_DECIMALS),
    fees: toNumber(doc.fees.lastDay, USD_DECIMALS),
  };
}

/** Everything the page shows, from the documents that loaded. Missing documents give zeros; their cards say so. */
export function buildStatsData(docs: StatsPageDocuments): StatsData {
  const ids = Object.keys(docs) as StatsPageChartId[];
  const dailyDocs = ids.map((id) => docs[id]).filter(isDailyDocument);
  const axis = makeAxis(dailyDocs);
  const firstIdx: Partial<Record<StatsPageChartId, number>> = {};
  for (const id of ids) {
    const doc = docs[id];
    if (isDailyDocument(doc)) firstIdx[id] = idxOf(axis, dayTs(doc.from));
  }
  const activeTradersDoc = docs["active-traders"];
  const firstActiveDay = activeTradersDoc?.periods["1d"]?.buckets[0];
  if (firstActiveDay && axis.n) firstIdx["active-traders"] = Math.min(axis.n - 1, idxOf(axis, dayTs(firstActiveDay)));
  const activeTradersByGrain = getActiveTraderRows(axis, activeTradersDoc, firstIdx["active-traders"] ?? 0);

  const split = docs["fee-split"];
  const buyback = docs["gmx-buyback"];
  const tvlTotal = docs["tvl-total"];
  const gmxStaked = seriesOf(axis, docs["gmx-staked"], "total");
  const esGmxStaked = seriesOf(axis, docs["esgmx-staked"], "total");
  const daily: StatsDailyData = {
    totalVolume: seriesOf(axis, docs["total-volume"], "total"),
    volume: byChain(axis, docs["trading-volume-by-chain"]),
    volumeByBucket: byBucket(axis, docs["trading-volume-by-asset"]),
    openInterest: byChain(axis, docs["open-interest-by-chain"]),
    openInterestByBucket: byBucket(axis, docs["open-interest-by-asset"]),
    openInterestBySide: getOpenInterestBySide(axis, docs["open-interest-long-short"]),
    tvl: byChain(axis, docs["tvl-by-chain"]),
    tvlByBucket: byBucket(axis, docs["tvl-by-asset"]),
    trades: byBucket(axis, docs["trades-by-asset"]),
    swapVolume: seriesOf(axis, docs["swap-volume"], "total"),
    fees: seriesOf(axis, docs.fees, "total"),
    feesByChain: byChain(axis, docs["fees-by-chain"]),
    feesByType: mapKeys(FEE_TYPES_API, (key) => seriesOf(axis, split, key)),
    activeTraders: getActiveTradersDaily(axis, activeTradersByGrain.D),
    newTraders: byChain(axis, docs["new-traders"]),
    gmxStaked,
    gmxStakedFlow: netFlow(gmxStaked, firstIdx["gmx-staked"] ?? 0),
    esGmxStaked,
    esGmxStakedFlow: netFlow(esGmxStaked, firstIdx["esgmx-staked"] ?? 0),
    esGmxVesting: seriesOf(axis, docs["esgmx-vesting"], "total"),
    // The buyback document's unit is GMX; its usd series is in USD.
    buyback: seriesOf(axis, buyback, "gmx", TOKEN_DECIMALS),
    buybackUsd: seriesOf(axis, buyback, "usd", USD_DECIMALS),
    treasury: mapKeys(TREASURY_CATEGORIES_API, (key) => seriesOf(axis, docs["treasury-by-asset"], key)),
    glv: getGlvVaults(axis, docs["glv-composition"]),
  };

  return {
    axis,
    daily,
    firstIdx,
    loaded: new Set(ids),
    activeTradersByGrain,
    topUsers: getTopUsers(docs["top-users"]),
    holders: getHolders(docs["gmx-holders"]),
    gmxToken: getGmxToken(docs["gmx-token"]),
    gmxDistribution: getGmxDistribution(docs["gmx-distribution"]),
    treasuryHoldings: getTreasuryHoldings(docs["treasury-holdings"]),
    feeFlow: getFeeFlow(axis, docs["fee-flow"]),
    totals: {
      volume: daily.totalVolume,
      openInterest: addArrays(axis.n, daily.openInterest.evm, daily.openInterest.sol),
      tvl: addArrays(
        axis.n,
        seriesOf(axis, tvlTotal, "evm"),
        seriesOf(axis, tvlTotal, "solana"),
        seriesOf(axis, tvlTotal, "stakedGmx")
      ),
      gmPools: addArrays(axis.n, daily.tvl.evm, daily.tvl.sol),
    },
    lastDay: getLastDay(docs["trading-summary"]),
    allTime: {
      users: sumOf(daily.newTraders.evm) + sumOf(daily.newTraders.sol),
      volume: sumOf(daily.totalVolume),
      fees: sumOf(daily.fees),
    },
  };
}

/* ---------------- aggregation ---------------- */

/** Daily values → one row per period. Flows add up, stocks keep the period's last day. Only the current period is partial. */
export function aggregate(
  axis: StatsAxis,
  series: StatsSeries[],
  kind: SeriesKind,
  g: Grain,
  fromIdx: number
): StatsRow[] {
  const rows: StatsRow[] = [];
  let cur: StatsRow | null = null;
  for (let i = fromIdx; i < axis.n; i++) {
    const b = bucketStart(axis.days[i], g);
    if (!cur || cur.d !== b) {
      cur = { d: b, p: bucketEnd(b, g) > axis.end } as StatsRow;
      rows.push(cur);
      for (const s of series) cur[s.key] = 0;
    }
    for (const s of series) {
      const v = s.arr[i];
      if ((s.kind || kind) === "stock") cur[s.key] = v;
      else cur[s.key] = (cur[s.key] as number) + v;
    }
  }
  return rows;
}

// A spike's periods are drawn this much taller than the tallest other period
const SPIKE_HEADROOM = 1.15;

/** Whether the period that starts at `d` overlaps the spike's days. */
export function overlapsSpike(d: number, g: Grain, spike: StatsSpike) {
  return d <= spike.to && bucketEnd(d, g) >= spike.from;
}

/** Factors that shorten the spike's periods to just above the tallest other period (1: drawn as they are). */
export function spikeScale(totals: number[], inSpike: boolean[]) {
  let cap = 0;
  totals.forEach((v, i) => {
    if (!inSpike[i]) cap = Math.max(cap, v);
  });
  cap *= SPIKE_HEADROOM;
  return totals.map((v, i) => (inSpike[i] && cap > 0 && v > cap ? cap / v : 1));
}

/** The rows that fall inside [from, to] (UTC seconds). A range after the last period shows the last period. */
export function sliceRows(rows: StatsRow[], g: Grain, from: number, to: number): [number, number] {
  let si = rows.findIndex((r) => bucketEnd(r.d, g) >= from);
  if (si < 0) si = rows.length - 1;
  let ei = rows.length - 1;
  while (ei > 0 && rows[ei].d > to) ei--;
  if (ei < si) ei = si;
  return [si, ei];
}

/* ---------------- buyback rate ---------------- */
const WEDNESDAY = 3;
const BUYBACK_RATE_WEEKS = 4;

/**
 * The Dashboard's annualized buyback rate: the average of the last 4 full weeks with buys, × 52, ÷ total supply.
 * Weeks run Wednesday to Tuesday (UTC), like the buyback API's: buys happen on Tuesdays, so a week is full once its
 * buy is in. Undefined with fewer than 4 such weeks.
 */
export function buybackAnnualizedRate(axis: StatsAxis, gmx: DailyValues, supply: number) {
  const weeks: number[] = [];
  let current: number | null = null;
  for (let i = 0; i < axis.n; i++) {
    const d = axis.days[i];
    const weekStart = d - ((new Date(d * 1000).getUTCDay() - WEDNESDAY + 7) % 7) * DAY;
    // a week the axis starts in the middle of, or one that has not ended yet, is not full
    if (weekStart < axis.days[0]) continue;
    if (weekStart + 6 * DAY > axis.end) break;
    if (weekStart !== current) {
      current = weekStart;
      weeks.push(0);
    }
    weeks[weeks.length - 1] += gmx[i];
  }
  const recent = weeks.filter((w) => w > 0).slice(-BUYBACK_RATE_WEEKS);
  if (recent.length < BUYBACK_RATE_WEEKS || !supply) return undefined;
  return ((recent.reduce((a, w) => a + w, 0) / BUYBACK_RATE_WEEKS) * 52) / supply;
}

/* ---------------- chart card configs ---------------- */
export type ChartType = "stackedBar" | "bar" | "line" | "area" | "pct" | "barCum" | "flowTotal";

export type ChartVariant = { id: string; label: string; shortLabel?: string; series: StatsSeries[]; fromIdx?: number };

export type ChartCardConfig = {
  id: string;
  /** The documents behind the card. It says "No data available" when one of them is missing. */
  docs: StatsPageChartId[];
  title: string;
  unit: Unit;
  kind: SeriesKind;
  types: ChartType[];
  series?: StatsSeries[];
  variants?: ChartVariant[];
  variantSeg?: string;
  /** Picks the variant from a dropdown instead of buttons. */
  variantDropdown?: boolean;
  grains?: Grain[];
  /** The interval the card opens with. Weekly when not set. */
  defaultGrain?: Grain;
  fromIdx?: number;
  /** A one-off spike that would flatten every other period. */
  spike?: StatsSpike;
  /** Series drawn below the axis, like short open interest (not in the % share view). Tooltip and table stay positive. */
  mirror?: string[];
  cumulative?: boolean;
  /** Hides the table view button. */
  noTable?: boolean;
  /** Shows the latest day's value in large type under the title (for a stock, like the GM pool value). */
  headline?: boolean;
  /** Rows per period from the source, used instead of adding up days (needed for distinct wallets). */
  rowsByGrain?: Partial<Record<Grain, StatsRow[]>>;
  composite?: boolean;
  pctStyle?: "area";
  breakdown?: string;
  note?: string;
  badge?: string;
  span2?: boolean;
};

/**
 * Days (UTC seconds, both included) with a one-off spike. The card draws the periods that overlap them shortened, to
 * just above the tallest other period, and lighter; the tooltip shows the real numbers and the note.
 */
export type StatsSpike = { from: number; to: number; note: string };

export type SpecialCard = {
  special: "top" | "holders" | "holdings" | "feeflow" | "buyback";
  docs: StatsPageChartId[];
};
export type CardConfig = ChartCardConfig | SpecialCard;
export type SectionTop = "treasuryKpis" | "gmxToken";
export type TabId = "overview" | "fees" | "protocol" | "liquidity";
export type TabConfig = {
  id: TabId;
  label: string;
  overview?: boolean;
  sections: { label?: string; top?: SectionTop; cards: CardConfig[] }[];
};

export const TAB_IDS: TabId[] = ["overview", "fees", "protocol", "liquidity"];

/** The documents behind the top of the Overview tab and behind each section top. */
export const OVERVIEW_TOP_DOCS: StatsPageChartId[] = [
  "trading-summary",
  "total-volume",
  "open-interest-by-chain",
  "tvl-total",
  "fees",
  "new-traders",
];
export const SECTION_TOP_DOCS: Record<SectionTop, StatsPageChartId[]> = {
  treasuryKpis: ["treasury-holdings"],
  gmxToken: ["gmx-token", "gmx-distribution"],
};

/** The documents each tab loads when it is shown. */
export const TAB_DOCS: Record<TabId, StatsPageChartId[]> = {
  overview: [
    ...OVERVIEW_TOP_DOCS,
    "trading-volume-by-chain",
    "trading-volume-by-asset",
    "open-interest-by-asset",
    "open-interest-long-short",
    "swap-volume",
    "active-traders",
    "trades-by-asset",
    "top-users",
  ],
  fees: ["fees", "fees-by-chain", "fee-split", "fee-flow"],
  protocol: [
    "treasury-holdings",
    "treasury-by-asset",
    "gmx-token",
    "gmx-distribution",
    "gmx-staked",
    "gmx-holders",
    "gmx-buyback",
    "esgmx-staked",
    "esgmx-vesting",
  ],
  liquidity: ["tvl-by-chain", "tvl-by-asset", "glv-composition"],
};

/* ---------------- page layout (labels follow the app language) ---------------- */
const S = (meta: Omit<StatsSeries, "arr">, a: DailyValues): StatsSeries => ({ ...meta, arr: a });
const bucketLabel = (b: { key: BucketKey; label: string }) => (b.key === "other" ? t`Other` : b.label);
const chainSeries = (by: Record<ChainKey, DailyValues>) => CHAINS.map((c) => S(c, by[c.key]));
const bucketSeries = (by: Record<BucketKey, DailyValues>) =>
  BUCKETS.map((b) => S({ key: b.key, label: bucketLabel(b), color: b.color }, by[b.key]));

export function getTreasuryNote() {
  return t`The treasury wallets of the current Stats page (11 addresses on Arbitrum and Avalanche), the GMX buyback wallet among them. Tokens at the oracle price, GM and GLV tokens at pool value, plus Uniswap V3 and Venus positions. MegaETH and Pendle positions are not included.`;
}

/** A treasury group's series: the asset types it adds up. */
export type TreasuryGroupSeries = { key: string; label: string; color: string; parts: TreasuryAssetKey[] };
export type TreasuryGroup = { id: string; label: string; series: TreasuryGroupSeries[] };

export function getTreasuryGroups(): TreasuryGroup[] {
  return [
    {
      id: "asset",
      label: t`Asset type`,
      series: [
        { key: "stable", label: t`Stablecoins`, color: CHART_COLORS.s2, parts: ["stable"] },
        { key: "eth", label: "ETH", color: CHART_COLORS.s3, parts: ["eth"] },
        { key: "btc", label: "BTC", color: CHART_COLORS.s4, parts: ["btc"] },
        { key: "gmx", label: t`GMX (own token)`, color: CHART_COLORS.s1, parts: ["gmx"] },
        { key: "other", label: t`Other tokens`, color: CHART_COLORS.other, parts: ["other"] },
      ],
    },
    {
      id: "liq",
      label: t`Liquidity`,
      series: [
        { key: "cash", label: t`Cash and stable pools`, color: CHART_COLORS.s2, parts: ["stable"] },
        { key: "majors", label: t`ETH and BTC`, color: CHART_COLORS.s3, parts: ["eth", "btc"] },
        { key: "other", label: t`Other tokens`, color: CHART_COLORS.other, parts: ["other"] },
        { key: "gmx", label: t`GMX (own token)`, color: CHART_COLORS.s1, parts: ["gmx"] },
      ],
    },
  ];
}

function treasuryVariants(data: StatsData): ChartVariant[] {
  const { axis, daily, firstIdx } = data;
  return getTreasuryGroups().map((group) => ({
    id: group.id,
    label: group.label,
    fromIdx: firstIdx["treasury-by-asset"],
    series: group.series.map(({ key, label, color, parts }) =>
      S({ key, label, color }, addArrays(axis.n, ...parts.map((part) => daily.treasury[part])))
    ),
  }));
}

function openInterestSideVariants(data: StatsData): ChartVariant[] {
  const bySide = data.daily.openInterestBySide;
  const groups = [{ id: "all" as const, label: t`All` }, ...BUCKETS.map((b) => ({ id: b.key, label: bucketLabel(b) }))];
  return groups.map(({ id, label }) => ({
    id,
    label,
    series: [
      S({ key: "long", label: t`Long`, color: CHART_COLORS.pos }, bySide[id].long),
      S({ key: "short", label: t`Short`, color: CHART_COLORS.neg }, bySide[id].short),
    ],
  }));
}

const GLV_PALETTE = [
  CHART_COLORS.s1,
  CHART_COLORS.s2,
  CHART_COLORS.s3,
  CHART_COLORS.s4,
  CHART_COLORS.s5,
  CHART_COLORS.s6,
  CHART_COLORS.s7,
  CHART_COLORS.s8,
];
const glvLabel = (key: string) => (key === "other" ? t`Other` : key.toUpperCase());

function glvVariants(data: StatsData): ChartVariant[] {
  const { axis, daily } = data;
  const vaults = Object.keys(daily.glv);
  // the card always needs one variant to show its empty state
  if (!vaults.length) return [{ id: "none", label: "—", series: [] }];
  return vaults.map((id) => {
    const vault = daily.glv[id];
    const last = (key: string) => vault.markets[key][axis.n - 1] ?? 0;
    // the largest asset first and Other last, so the colours follow size
    const keys = Object.keys(vault.markets).sort((a, b) => {
      if (a === "other" || b === "other") return a === "other" ? 1 : -1;
      return last(b) - last(a);
    });
    return {
      id,
      label: vault.label,
      shortLabel: vault.shortLabel,
      fromIdx: idxOf(axis, vault.start),
      series: keys.map((key, i) =>
        S(
          {
            key,
            label: glvLabel(key),
            color: key === "other" ? CHART_COLORS.other : GLV_PALETTE[i % GLV_PALETTE.length],
          },
          vault.markets[key]
        )
      ),
    };
  });
}

let tabsCache: { locale: string; data: StatsData; tabs: TabConfig[] } | undefined;

/** The page: tabs, sections and chart cards in the design's order. Built once per data and app language. */
export function getStatsTabs(locale: string, data: StatsData): TabConfig[] {
  if (tabsCache?.locale !== locale || tabsCache.data !== data) tabsCache = { locale, data, tabs: buildTabs(data) };
  return tabsCache.tabs;
}

function buildTabs(data: StatsData): TabConfig[] {
  const { daily, firstIdx, totals } = data;
  const from = (id: StatsPageChartId) => firstIdx[id] ?? 0;
  const byChainLabel = t`By chain`;
  const byAssetLabel = t`By asset`;
  const tradingVolume = t`Trading volume`;
  const openInterest = t`Open interest`;
  const openInterestNote = t`Long plus short, at entry value.`;
  const totalStaked = t`Total staked`;
  const netFlow = t`Net flow`;
  const arbitrumAndAvalanche = t`Arbitrum and Avalanche.`;
  // Not "TVL": GMX's TVL (current Stats page) also counts staked GMX and position collateral
  const gmPoolValue = t`GM pool value`;
  // 2023-09-26 to 10-03: active wallets jumped from ~400 to up to ~20,000 a day, ~90% of them first-time traders,
  // while volume stayed in its usual range (stats API, checked 2026-11-26).
  const walletSpikeFrom = Date.UTC(2023, 8, 26) / 1000;
  const walletSpikeTo = Date.UTC(2023, 9, 3) / 1000;
  const walletSpike: StatsSpike = {
    from: walletSpikeFrom,
    to: walletSpikeTo,
    note: t`${fmtDate(walletSpikeFrom, "D", true)} – ${fmtDate(walletSpikeTo, "D", true)}: tens of thousands of first-time wallets traded, without a rise in volume.`,
  };
  return [
    {
      id: "overview",
      label: t`Overview`,
      overview: true,
      sections: [
        {
          label: t`Volume and open interest`,
          cards: [
            {
              id: "pv-chain",
              docs: ["trading-volume-by-chain"],
              title: tradingVolume,
              breakdown: byChainLabel,
              unit: "usd",
              kind: "flow",
              fromIdx: from("trading-volume-by-chain"),
              series: chainSeries(daily.volume),
              types: ["stackedBar", "pct"],
              defaultGrain: "M",
            },
            {
              id: "pv-bucket",
              docs: ["trading-volume-by-asset"],
              title: tradingVolume,
              breakdown: byAssetLabel,
              unit: "usd",
              kind: "flow",
              fromIdx: from("trading-volume-by-asset"),
              series: bucketSeries(daily.volumeByBucket),
              types: ["stackedBar", "pct"],
              defaultGrain: "M",
              note: t`The same asset on different chains is one group.`,
            },
            {
              id: "oi-chain",
              docs: ["open-interest-by-chain"],
              title: openInterest,
              breakdown: byChainLabel,
              unit: "usd",
              kind: "stock",
              fromIdx: from("open-interest-by-chain"),
              series: chainSeries(daily.openInterest),
              types: ["area", "pct"],
              note: openInterestNote,
            },
            {
              id: "oi-bucket",
              docs: ["open-interest-by-asset"],
              title: openInterest,
              breakdown: byAssetLabel,
              unit: "usd",
              kind: "stock",
              fromIdx: from("open-interest-by-asset"),
              series: bucketSeries(daily.openInterestByBucket),
              types: ["area", "pct"],
              note: openInterestNote,
            },
            {
              id: "oi-side",
              docs: ["open-interest-long-short"],
              title: openInterest,
              breakdown: t`Long vs short`,
              unit: "usd",
              kind: "stock",
              fromIdx: from("open-interest-long-short"),
              variants: openInterestSideVariants(data),
              variantSeg: t`Asset`,
              types: ["area", "pct"],
              mirror: ["short"],
              note: t`Long above the axis, short below, at entry value. Together they are the total open interest.`,
            },
            {
              id: "swap",
              docs: ["swap-volume"],
              title: t`Swap volume`,
              unit: "usd",
              kind: "flow",
              fromIdx: from("swap-volume"),
              series: [S({ key: "v", label: t`Swap volume`, color: CHART_COLORS.s1 }, daily.swapVolume)],
              types: ["bar", "line"],
              note: t`Swap orders only: swaps inside position orders, GM deposits and withdrawals are not included.`,
            },
          ],
        },
        {
          label: t`Traders`,
          cards: [
            {
              id: "active",
              docs: ["active-traders"],
              title: t`Active traders`,
              breakdown: byChainLabel,
              unit: "count",
              kind: "unique",
              fromIdx: from("active-traders"),
              series: chainSeries(daily.activeTraders),
              rowsByGrain: data.activeTradersByGrain,
              types: ["stackedBar", "line", "pct"],
              spike: walletSpike,
            },
            {
              id: "new",
              docs: ["new-traders"],
              title: t`New traders`,
              breakdown: byChainLabel,
              unit: "count",
              kind: "flow",
              fromIdx: from("new-traders"),
              series: chainSeries(daily.newTraders),
              types: ["stackedBar", "line", "pct"],
              spike: walletSpike,
              note: t`A wallet counts on the day of its first trade.`,
            },
            {
              id: "trades",
              docs: ["trades-by-asset"],
              title: t`Number of trades`,
              breakdown: byAssetLabel,
              unit: "count",
              kind: "flow",
              fromIdx: from("trades-by-asset"),
              series: bucketSeries(daily.trades),
              types: ["stackedBar", "line", "pct"],
              defaultGrain: "M",
            },
            { special: "top", docs: ["top-users"] },
          ],
        },
      ],
    },
    {
      id: "fees",
      label: t`Fees`,
      sections: [
        {
          cards: [
            {
              id: "fees",
              docs: ["fees"],
              title: t`Fees`,
              unit: "usd",
              kind: "flow",
              fromIdx: from("fees"),
              series: [S({ key: "v", label: t`Fees`, color: CHART_COLORS.s1 }, daily.fees)],
              types: ["bar", "barCum"],
              cumulative: true,
              noTable: true,
              note: t`Gross fees; funding is excluded.`,
            },
            {
              id: "fees-chain",
              docs: ["fees-by-chain"],
              title: t`Fees`,
              breakdown: byChainLabel,
              unit: "usd",
              kind: "flow",
              fromIdx: from("fees-by-chain"),
              series: chainSeries(daily.feesByChain),
              types: ["stackedBar", "line", "pct"],
              note: t`Gross fees by chain; funding is excluded.`,
            },
            {
              id: "split",
              docs: ["fee-split"],
              title: t`Fee split`,
              breakdown: t`By fee type`,
              unit: "usd",
              kind: "flow",
              fromIdx: from("fee-split"),
              series: [
                S({ key: "oc", label: t`Position`, color: CHART_COLORS.s1 }, daily.feesByType.oc),
                S({ key: "borrow", label: t`Borrowing`, color: CHART_COLORS.s2 }, daily.feesByType.borrow),
                S({ key: "liq", label: t`Liquidation`, color: CHART_COLORS.s3 }, daily.feesByType.liq),
                S({ key: "swap", label: t`Swap`, color: CHART_COLORS.s4 }, daily.feesByType.swap),
              ],
              types: ["stackedBar", "line", "pct"],
            },
            { special: "feeflow", docs: ["fee-flow"] },
          ],
        },
      ],
    },
    {
      id: "protocol",
      label: t`Protocol`,
      sections: [
        {
          label: t`Treasury`,
          top: "treasuryKpis",
          cards: [
            { special: "holdings", docs: ["treasury-holdings"] },
            {
              id: "treasury",
              docs: ["treasury-by-asset"],
              title: t`Treasury over time`,
              unit: "usd",
              kind: "stock",
              variants: treasuryVariants(data),
              variantSeg: t`Group by`,
              types: ["area", "pct"],
              note: getTreasuryNote(),
            },
          ],
        },
        {
          label: t`GMX token`,
          top: "gmxToken",
          cards: [
            {
              id: "gmx-staked",
              docs: ["gmx-staked"],
              title: t`GMX staked`,
              unit: "gmx",
              kind: "stock",
              composite: true,
              fromIdx: from("gmx-staked"),
              series: [
                S({ key: "total", label: totalStaked, color: CHART_COLORS.s1 }, daily.gmxStaked),
                S({ key: "flow", label: netFlow, color: CHART_COLORS.pos, kind: "flow" }, daily.gmxStakedFlow),
              ],
              types: ["flowTotal"],
              defaultGrain: "M",
              note: arbitrumAndAvalanche,
            },
            { special: "holders", docs: ["gmx-holders"] },
          ],
        },
        {
          label: t`Buyback`,
          cards: [{ special: "buyback", docs: ["gmx-buyback", "gmx-token"] }],
        },
        {
          label: "esGMX",
          cards: [
            {
              id: "es-staked",
              docs: ["esgmx-staked"],
              title: t`esGMX staked`,
              unit: "esgmx",
              kind: "stock",
              composite: true,
              fromIdx: from("esgmx-staked"),
              series: [
                S({ key: "total", label: totalStaked, color: CHART_COLORS.s1 }, daily.esGmxStaked),
                S({ key: "flow", label: netFlow, color: CHART_COLORS.pos, kind: "flow" }, daily.esGmxStakedFlow),
              ],
              types: ["flowTotal", "line"],
              note: arbitrumAndAvalanche,
            },
            {
              id: "vesting",
              docs: ["esgmx-vesting"],
              title: t`esGMX vesting`,
              unit: "esgmx",
              kind: "stock",
              fromIdx: from("esgmx-vesting"),
              series: [S({ key: "v", label: t`esGMX vesting`, color: CHART_COLORS.s1 }, daily.esGmxVesting)],
              types: ["line", "bar"],
              note: t`esGMX held by the vesting contracts at the end of the day. It is an upper bound of what is still vesting: vested esGMX is burned only at the account's next deposit, claim or withdrawal.`,
            },
          ],
        },
      ],
    },
    {
      id: "liquidity",
      label: t`Liquidity`,
      sections: [
        {
          cards: [
            {
              id: "tvl-total",
              docs: ["tvl-by-chain"],
              title: gmPoolValue,
              breakdown: t`All chains, GLV included`,
              unit: "usd",
              kind: "stock",
              span2: true,
              headline: true,
              fromIdx: from("tvl-by-chain"),
              series: [S({ key: "v", label: gmPoolValue, color: CHART_COLORS.s1 }, totals.gmPools)],
              types: ["area", "bar"],
              defaultGrain: "M",
              note: t`All chains (EVM and Solana). GLV vaults hold GM tokens, so their liquidity is in the GM pools' value and counts once. This is not GMX's TVL, which also counts staked GMX and position collateral. Solana values before 2026 change only on some days.`,
            },
            {
              id: "tvl-chain",
              docs: ["tvl-by-chain"],
              title: gmPoolValue,
              breakdown: byChainLabel,
              unit: "usd",
              kind: "stock",
              fromIdx: from("tvl-by-chain"),
              series: chainSeries(daily.tvl),
              types: ["area", "pct"],
              defaultGrain: "M",
              note: t`GM pool value only; GLV is not counted twice. Solana values before 2026 change only on some days.`,
            },
            {
              id: "tvl-market",
              docs: ["tvl-by-asset"],
              title: gmPoolValue,
              breakdown: t`By backed market`,
              unit: "usd",
              kind: "stock",
              fromIdx: from("tvl-by-asset"),
              series: bucketSeries(daily.tvlByBucket),
              types: ["area", "pct"],
              defaultGrain: "M",
              note: t`Each pool counts under the market it backs, the market it supports trading for: its index token on EVM, the pair in its name on Solana. Pools backing the same market are added up, across pools and chains, and RWA and Other each combine several markets. Swap-only pools back no market and count under their long token.`,
            },
            {
              id: "glv",
              docs: ["glv-composition"],
              title: t`GLV composition`,
              unit: "usd",
              kind: "stock",
              span2: true,
              types: ["pct", "area"],
              defaultGrain: "M",
              pctStyle: "area",
              variants: glvVariants(data),
              variantDropdown: true,
              note: t`The value of the GM tokens each vault holds, by the market's asset: the vault's eight largest assets on the last day, and Other. Arbitrum and Avalanche only.`,
            },
          ],
        },
      ],
    },
  ];
}
