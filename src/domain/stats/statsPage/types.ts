/*
 * Documents of the stats API (the `stats` app of gmx-apps): one ready JSON document per chart of the Stats page.
 * Amounts in USD are integer strings with 30 decimals, GMX and esGMX amounts integer strings with 18 decimals, counts
 * are numbers. Daily arrays hold one value per UTC day: index i is the day `from` + i, the last one is `dataThrough`.
 */

/** A value of a daily array. Only treasury history has null days (a day without a reading). */
export type StatsPageDailyValue = string | number | null;

type StatsPageDailyRange = {
  /** First UTC day, YYYY-MM-DD. */
  from: string;
  /** Last published UTC day, YYYY-MM-DD. */
  dataThrough: string;
};

/** `flow` (summed over a period) or `stock` (the last day of a period), one array per series key. */
export type StatsPageSeriesDocument = StatsPageDailyRange & {
  id: string;
  kind: "flow" | "stock";
  unit: string;
  series: Record<string, StatsPageDailyValue[]>;
};

/** Like a series document, with one more level of keys: `variants[variant][series]`. */
export type StatsPageVariantsDocument = StatsPageDailyRange & {
  id: string;
  kind: "flow" | "stock";
  unit: string;
  variants: Record<string, Record<string, StatsPageDailyValue[]>>;
};

export type StatsPageUniquePeriod = "1d" | "1w" | "1m" | "1q" | "1y";

/** Distinct wallets, precomputed per interval. A bucket is the first day of a calendar period; weeks start on Monday. */
export type StatsPageUniqueDocument = {
  id: string;
  kind: "unique";
  unit: string;
  dataThrough: string;
  periods: Partial<Record<StatsPageUniquePeriod, { buckets: string[]; series: Record<string, number[]> }>>;
};

/** A total of the last full UTC day (`dataThrough`) and one of the 7 full UTC days up to it; not a rolling window. */
export type StatsPageSummaryTotals = {
  lastDay: string;
  /** Null while fewer than 7 days are loaded. */
  last7Days: string | null;
};

/** Volume (perps plus swaps) and fees: the last value and the sum of the last 7 values of `total-volume` and `fees`. */
export type StatsPageSummaryDocument = {
  id: string;
  kind: "summary";
  unit: string;
  dataThrough: string;
  volume: StatsPageSummaryTotals;
  fees: StatsPageSummaryTotals;
};

export type StatsPageRankingPeriod = "7d" | "30d" | "all";

export type StatsPageRankingRow = {
  account: string;
  /** "arbitrum", "avalanche", "solana": an EVM wallet that traded on both EVM chains is one row. */
  chains: string[];
  /** USD, 30 decimals. */
  volume: string;
  trades: number;
};

export type StatsPageRankingDocument = {
  id: string;
  kind: "ranking";
  unit: string;
  dataThrough: string;
  /** The 20 largest rows of each period, largest first. */
  periods: Partial<Record<StatsPageRankingPeriod, StatsPageRankingRow[]>>;
};

/** Daily arrays per chain: `inputs[chain][feeType]` and `outputs[chain][destination]`; a day's inputs and outputs balance. */
export type StatsPageFlowGraphDocument = StatsPageDailyRange & {
  id: string;
  kind: "flowGraph";
  unit: string;
  inputs: Record<string, Record<string, StatsPageDailyValue[]>>;
  outputs: Record<string, Record<string, StatsPageDailyValue[]>>;
};

type StatsPageSnapshot = {
  id: string;
  kind: "snapshot";
  unit?: string;
  /** ISO time of the snapshot. */
  asOf: string;
};

export type StatsPageGmxTokenDocument = StatsPageSnapshot & {
  priceUsd: string;
  totalSupply: string;
  staked: string;
  stakedUsd: string;
  marketCapUsd: string;
};

export type StatsPageGmxDistributionDocument = StatsPageSnapshot & {
  totalSupply: string;
  staked: string;
  notStaked: string;
  liquidity: { name: string; amount: string }[];
};

export type StatsPageGmxHolder = {
  address: string;
  /** The venue of an LP pool, or the name of a known exchange wallet. */
  name?: string;
  type: "wallet" | "liquidity" | "exchange";
  chains: string[];
  staked: string;
  notStaked: string;
};

export type StatsPageGmxHoldersDocument = StatsPageSnapshot & {
  totalSupply: string;
  /** The 50 largest holders, largest first. */
  holders: StatsPageGmxHolder[];
  /** What everyone else holds. */
  other: { staked: string; notStaked: string };
};

export type StatsPageTreasuryCategory = "stablecoins" | "eth" | "btc" | "gmx" | "other";

export type StatsPageTreasuryHoldingsDocument = StatsPageSnapshot & {
  totalUsd: string;
  categories: Record<StatsPageTreasuryCategory, string>;
  assets: {
    chain: string;
    kind: string;
    symbol: string;
    address: string;
    category: StatsPageTreasuryCategory;
    valueUsd: string;
  }[];
};

/** A referral code's volume, for the weeks with volume only. */
export type StatsPageReferralCodeRow = {
  /** "evm" or "solana": the same name on both is two different codes. */
  chain: string;
  /** Written by users: on Solana the case matters, and an EVM code that isn't readable text comes as hex (`0x…`). */
  code: string;
  /** The weeks after `from`, oldest first. */
  weeks: number[];
  /** USD, 30 decimals, rounded to whole USD: each week's volume. */
  volume: string[];
};

/** Trading volume per referral code and week, Monday to Sunday: `from` is a Monday, the last week is partial. */
export type StatsPageReferralCodesDocument = StatsPageDailyRange & {
  id: string;
  kind: "flow";
  unit: string;
  codes: StatsPageReferralCodeRow[];
};

export type StatsPageDocumentById = {
  "total-volume": StatsPageSeriesDocument;
  "trading-volume-by-chain": StatsPageSeriesDocument;
  "trading-volume-by-asset": StatsPageSeriesDocument;
  "swap-volume": StatsPageSeriesDocument;
  "trades-by-asset": StatsPageSeriesDocument;
  /** `all`, `evm` and `solana`, each with `long` and `short`. */
  "liquidations-by-side": StatsPageVariantsDocument;
  /** One variant per market, its pools and chains combined, each with `long` and `short`. */
  "liquidations-by-market": StatsPageVariantsDocument;
  "liquidations-by-asset": StatsPageSeriesDocument;
  /** `evm` and `solana`, and `evm` per network: `arbitrum` plus `avalanche` is `evm`. */
  "open-interest-by-chain": StatsPageSeriesDocument;
  "open-interest-by-asset": StatsPageSeriesDocument;
  "open-interest-long-short": StatsPageVariantsDocument;
  "active-traders": StatsPageUniqueDocument;
  "new-traders": StatsPageSeriesDocument;
  /** `all`, `evm` and `solana`, each with `referral` and `organic`: together they are `new-traders`. */
  "new-traders-by-referral": StatsPageVariantsDocument;
  /** `all`, `evm` and `solana`, each with `referral` and `organic`: together they are `trading-volume-by-chain`. */
  "trading-volume-by-referral": StatsPageVariantsDocument;
  "trading-volume-by-referral-code": StatsPageReferralCodesDocument;
  /** `evm` and `solana`. */
  "referral-codes-created": StatsPageSeriesDocument;
  "top-users": StatsPageRankingDocument;
  fees: StatsPageSeriesDocument;
  "fees-by-chain": StatsPageSeriesDocument;
  "fee-split": StatsPageSeriesDocument;
  "fee-flow": StatsPageFlowGraphDocument;
  "trading-summary": StatsPageSummaryDocument;
  "tvl-by-chain": StatsPageSeriesDocument;
  "tvl-by-asset": StatsPageSeriesDocument;
  /** The GM pools (`evm`, `solana`, the same series as tvl-by-chain) and the GMX staked in USD (`stakedGmx`). */
  "tvl-total": StatsPageSeriesDocument;
  "glv-composition": StatsPageVariantsDocument;
  "gmx-staked": StatsPageSeriesDocument;
  "esgmx-staked": StatsPageSeriesDocument;
  "esgmx-vesting": StatsPageSeriesDocument;
  "gmx-buyback": StatsPageSeriesDocument;
  "gmx-token": StatsPageGmxTokenDocument;
  "gmx-distribution": StatsPageGmxDistributionDocument;
  "gmx-holders": StatsPageGmxHoldersDocument;
  "treasury-holdings": StatsPageTreasuryHoldingsDocument;
  "treasury-by-asset": StatsPageSeriesDocument;
};

export type StatsPageChartId = keyof StatsPageDocumentById;
