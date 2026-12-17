// The Wrapped document of the stats app (gmx-apps apps/stats/src/domain/wrapped/wrappedDocument.ts, version 6).
// Kept in the wire shape: USD values are bigint strings with 30 decimals, shares are bps, days are YYYY-MM-DD,
// and values a hidden card would only bring as bad news are null. The biggestWin card has no UI (the design dropped it)
// and is left out.

export enum WrappedTraderType {
  Whale = "whale",
  Sniper = "sniper",
  Scalper = "scalper",
  DiamondHands = "diamondHands",
  NightOwl = "nightOwl",
  Contrarian = "contrarian",
  Explorer = "explorer",
  Phoenix = "phoenix",
  Tourist = "tourist",
}

export enum WrappedTribe {
  EthMaxi = "ethMaxi",
  BtcMaxi = "btcMaxi",
  AltHunter = "altHunter",
  MemeLord = "memeLord",
  GoldBug = "goldBug",
  RwaExplorer = "rwaExplorer",
  BlueChipper = "blueChipper",
}

export enum WrappedOrderTool {
  Limit = "limit",
  TakeProfit = "takeProfit",
  StopLoss = "stopLoss",
  Twap = "twap",
}

export enum WrappedOtherRankKey {
  DaysActive = "daysActive",
  Markets = "markets",
  Streak = "streak",
}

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
  tribe: {
    show: boolean;
    tribe: WrappedTribe | null;
    shareBps: number | null;
    options: WrappedTribe[];
    /** the market with the most of the wallet's volume; absent before version 6 */
    topMarket?: { show: boolean; market: string | null; volumeUsd: string | null };
  };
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

/** GMX-wide numbers of the year, the same for every wallet */
export type WrappedGmxYear = { show: boolean; traders: number; volumeUsd: string; markets: number };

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
  /** absent before version 6 */
  gmxYear?: WrappedGmxYear;
  cards: WrappedCards | null;
};
