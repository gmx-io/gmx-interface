// The Wrapped document of the stats app (gmx-apps apps/stats/src/domain/wrapped/wrappedDocument.ts, version 6).
// Kept in the wire shape: USD values are bigint strings with 30 decimals, shares are bps, days are YYYY-MM-DD,
// and values a hidden card would only bring as bad news are null. The biggestWin card and the tribe's topMarket line
// have no UI yet and are left out.

export const WRAPPED_TRADER_TYPES = [
  "whale",
  "sniper",
  "scalper",
  "diamondHands",
  "nightOwl",
  "contrarian",
  "explorer",
  "phoenix",
  "tourist",
] as const;
export type WrappedTraderType = (typeof WRAPPED_TRADER_TYPES)[number];

export const WRAPPED_TRIBES = [
  "ethMaxi",
  "btcMaxi",
  "altHunter",
  "memeLord",
  "goldBug",
  "rwaExplorer",
  "blueChipper",
] as const;
export type WrappedTribe = (typeof WRAPPED_TRIBES)[number];

export const WRAPPED_ORDER_TOOLS = ["limit", "takeProfit", "stopLoss", "twap"] as const;
export type WrappedOrderTool = (typeof WRAPPED_ORDER_TOOLS)[number];

export const WRAPPED_OTHER_RANK_KEYS = ["daysActive", "markets", "streak"] as const;
export type WrappedOtherRankKey = (typeof WRAPPED_OTHER_RANK_KEYS)[number];

export type WrappedComparison = { show: boolean; beatsBps: number | null };

export type WrappedTraderMeasures = {
  averagePositionSizeUsd?: string | null;
  winRateBps?: number | null;
  medianHoldSeconds?: number | null;
  medianHeldSeconds?: number | null;
  shortHoldShareBps?: number | null;
  longHoldShareBps?: number | null;
  nightShareBps?: number | null;
  balancingVolumeShareBps?: number | null;
  markets?: number;
  pnlLowUsd?: string | null;
  pnlLowMonth?: string | null;
  pnlFinalUsd?: string | null;
};

export type WrappedCards = {
  volume: {
    show: boolean;
    volumeUsd: string;
    trades: number;
    orders: number;
    closedPositions: number;
    showTrades: boolean;
    comparison: WrappedComparison;
  };
  daysActive: { show: boolean; days: number; comparison: WrappedComparison };
  heatmap: { show: boolean; days: string[]; months: number };
  streak: { show: boolean; days: number; from: string | null; to: string | null; comparison: WrappedComparison };
  winRate: {
    show: boolean;
    winRateBps: number | null;
    wins: number | null;
    closedPositions: number;
    guessOptionsBps: number[];
    comparison: WrappedComparison;
  };
  longShort: {
    show: boolean;
    isGuess: boolean;
    longShareBps: number | null;
    longVolumeUsd: string;
    shortVolumeUsd: string;
    positions: number;
  };
  funding: {
    show: boolean;
    isEarned: boolean | null;
    earnedUsd: string | null;
    paidUsd: string | null;
    netUsd: string | null;
  };
  marketBalancer: { show: boolean; trades: number | null; earnedUsd: string | null };
  toolkit: {
    show: boolean;
    tool: WrappedOrderTool | null;
    shareBps: number | null;
    orders: Record<WrappedOrderTool, number>;
    options: WrappedOrderTool[];
  };
  referralSavings: { show: boolean; savedUsd: string | null };
  volumeRank: { show: boolean; topBps: number | null };
  otherRank: { show: boolean; by: WrappedOtherRankKey | null; topBps: number | null };
  gmxShare: { show: boolean; month: string | null; shareBps: number | null; volumeUsd: string | null };
  traderType: {
    show: boolean;
    type: WrappedTraderType;
    options: WrappedTraderType[];
    meetsRule: boolean;
    rarityBps: number | null;
    measures: WrappedTraderMeasures;
  };
  tradingAge: {
    show: boolean;
    age: number | null;
    averageLeverageBps: number | null;
    medianHoldSeconds: number | null;
    stopLossShareBps: number | null;
  };
  /** the Blue Chipper's share is of BTC and ETH together */
  tribe: { show: boolean; tribe: WrappedTribe | null; shareBps: number | null; options: WrappedTribe[] };
  summary: {
    show: boolean;
    volumeUsd: string;
    trades: number | null;
    daysActive: number;
    longestStreakDays: number;
    traderType: WrappedTraderType;
    tribe: WrappedTribe | null;
    topRank: { by: "volume" | WrappedOtherRankKey; topBps: number } | null;
  };
};

export type WrappedDocument = {
  version: number;
  year: number;
  address: string;
  population: "evm" | "solana";
  mode: "preview" | "final" | "sample";
  from: string;
  dataThrough: string;
  isTrader: boolean;
  networks: string[];
  hourlyTradesUtc: number[] | null;
  cards: WrappedCards | null;
};
