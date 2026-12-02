/*
 * The Stats page's tabs, sections and chart cards, in the design's order. Each chart card reads one stats API document
 * (domain/stats/statsPage): it loads, ends on its last day and shows "No data available" with that document alone.
 */
import { t } from "@lingui/macro";

import { colors } from "config/colors";
import {
  addArrays,
  bucketEnd,
  type DailySeries,
  type DailyValues,
  type Grain,
  type SeriesKind,
  type StatsAxis,
  type StatsRow,
} from "domain/stats/statsPage/dailySeries";
import type {
  BucketKey,
  ChainKey,
  StatsPageChartData,
  StatsPageDataId,
  TreasuryAssetKey,
} from "domain/stats/statsPage/statsPageData";
import { SECONDS_IN_DAY } from "lib/dates";

import { formatPeriod, type Unit } from "./statsFormat";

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
  // BTC, ETH and SOL show in their own colours: Bitcoin's orange, which the palette lacks, and for ETH and SOL the
  // palette's blue (s1) and green (s2), a shade off Ethereum's #627EEA and Solana's #14F195
  btc: "#F7931A",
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
  { key: "btc", label: "BTC", color: CHART_COLORS.btc },
  { key: "eth", label: "ETH", color: CHART_COLORS.s1 },
  { key: "sol", label: "SOL", color: CHART_COLORS.s2 },
  { key: "rwa", label: "RWA", color: CHART_COLORS.s4 },
  { key: "other", label: "Other", color: CHART_COLORS.other },
];

/* ---------------- chart behaviour ---------------- */

/** Daily bars open on the last 180 days: the full history is over 1,000 bars per series, too many to draw smoothly. */
export const DAILY_VIEW_DAYS = 180;

/** Where a chart starts when no dates are picked: its first day, or for daily bars the last DAILY_VIEW_DAYS days. */
export function defaultChartStart(firstDay: number, lastDay: number, grain: Grain) {
  return grain === "D" ? Math.max(firstDay, lastDay - (DAILY_VIEW_DAYS - 1) * SECONDS_IN_DAY) : firstDay;
}

/**
 * Days (UTC seconds, both included) with a one-off spike. The card draws the periods that overlap them shortened, to
 * just above the tallest other period, and lighter; the tooltip shows the real numbers and the note.
 */
export type StatsSpike = { from: number; to: number; note: string };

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

/* ---------------- chart card configs ---------------- */
export type StatsSeries = DailySeries & { label: string; color: string };

export type ChartType = "stackedBar" | "bar" | "line" | "area" | "pct" | "barCum" | "flowTotal";

export type ChartVariant = { id: string; label: string; series: StatsSeries[]; fromIdx?: number };

/** What a chart card draws from its document's data: the series, or the variants to pick from. */
export type ChartSelection = {
  axis: StatsAxis;
  series?: StatsSeries[];
  variants?: ChartVariant[];
  /** Rows per period from the source, used instead of adding up days (needed for distinct wallets). */
  rowsByGrain?: Partial<Record<Grain, StatsRow[]>>;
};

export type ChartCardConfig = {
  id: string;
  /** The document behind the card. */
  doc: StatsPageDataId;
  /** The card's series or variants, from its document's data. */
  select(data: StatsPageChartData[StatsPageDataId]): ChartSelection;
  title: string;
  unit: Unit;
  kind: SeriesKind;
  types: ChartType[];
  /** The label of the variant picker. */
  variantSeg?: string;
  /** Picks the variant from a dropdown instead of buttons. */
  variantDropdown?: boolean;
  grains?: Grain[];
  /** The interval the card opens with. Weekly when not set. */
  defaultGrain?: Grain;
  /** A one-off spike that would flatten every other period. */
  spike?: StatsSpike;
  /** Series drawn below the axis, like short open interest (not in the % share view). Tooltip and table stay positive. */
  mirror?: string[];
  cumulative?: boolean;
  /** Hides the table view button. */
  noTable?: boolean;
  /** Shows the latest day's value in large type under the title (for a stock, like the GM pool value). */
  headline?: boolean;
  composite?: boolean;
  pctStyle?: "area";
  breakdown?: string;
  note?: string;
  badge?: string;
  span2?: boolean;
};

/** A chart card whose `select` reads the data of the card's own document. */
function chartCard<Id extends StatsPageDataId>(
  card: Omit<ChartCardConfig, "doc" | "select"> & { doc: Id; select: (data: StatsPageChartData[Id]) => ChartSelection }
): ChartCardConfig {
  return card as ChartCardConfig;
}

/** Cards with their own layout. Each loads its own data: stats API documents, or the treasury's assets from the chains. */
export type SpecialCard = {
  special: "top" | "holders" | "holdings" | "treasuryAssets" | "feeflow" | "buyback";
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

/* ---------------- page layout (labels follow the app language) ---------------- */
const S = (meta: Omit<StatsSeries, "arr">, arr: DailyValues): StatsSeries => ({ ...meta, arr });
const bucketLabel = (b: { key: BucketKey; label: string }) => (b.key === "other" ? t`Other` : b.label);
const chainSeries = (by: Record<ChainKey, DailyValues>) => CHAINS.map((c) => S(c, by[c.key]));
const bucketSeries = (by: Record<BucketKey, DailyValues>) =>
  BUCKETS.map((b) => S({ key: b.key, label: bucketLabel(b), color: b.color }, by[b.key]));

export function getTreasuryNote() {
  return t`The 11 GMX treasury wallets on Arbitrum and Avalanche, the GMX buyback wallet among them. Tokens at the oracle price, GM and GLV tokens at pool value, plus Uniswap V3 and Venus positions. MegaETH and Pendle positions are not included.`;
}

/** A treasury group's series: the asset types it adds up. */
export type TreasuryGroupSeries = { key: string; label: string; color: string; parts: TreasuryAssetKey[] };
export type TreasuryGroup = { id: string; label: string; series: TreasuryGroupSeries[] };

/** ETH and BTC in their colours from the asset charts; GMX in the light blue, as ETH has the palette's blue. */
export function getTreasuryGroups(): TreasuryGroup[] {
  return [
    {
      id: "asset",
      label: t`Asset type`,
      series: [
        { key: "stable", label: t`Stablecoins`, color: CHART_COLORS.s2, parts: ["stable"] },
        { key: "eth", label: "ETH", color: CHART_COLORS.s1, parts: ["eth"] },
        { key: "btc", label: "BTC", color: CHART_COLORS.btc, parts: ["btc"] },
        { key: "gmx", label: t`GMX (own token)`, color: CHART_COLORS.s4, parts: ["gmx"] },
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
        { key: "gmx", label: t`GMX (own token)`, color: CHART_COLORS.s4, parts: ["gmx"] },
      ],
    },
  ];
}

function treasuryVariants({ axis, series }: StatsPageChartData["treasury-by-asset"]): ChartVariant[] {
  return getTreasuryGroups().map((group) => ({
    id: group.id,
    label: group.label,
    series: group.series.map(({ key, label, color, parts }) =>
      S({ key, label, color }, addArrays(axis.n, ...parts.map((part) => series[part])))
    ),
  }));
}

function openInterestSideVariants({ bySide }: StatsPageChartData["open-interest-long-short"]): ChartVariant[] {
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
/**
 * BTC, ETH and SOL in a vault: their colours from the asset charts (BUCKETS), and the palette colour each one holds
 * back from the vault's other assets, its own or, for BTC, the yellow, too close to its orange.
 */
const GLV_TOKENS: Partial<Record<string, { color: string; held: string }>> = {
  BTC: { color: CHART_COLORS.btc, held: CHART_COLORS.s3 },
  ETH: { color: CHART_COLORS.s1, held: CHART_COLORS.s1 },
  SOL: { color: CHART_COLORS.s2, held: CHART_COLORS.s2 },
};
const glvLabel = (key: string) => (key === "other" ? t`Other` : key.toUpperCase());

/**
 * The Solana vaults under their names on Solana: their GLV tokens' names, which GMTrade shows. The Stats API names a
 * vault by its pair, and the vaults that share a pair by the start of their GLV token address.
 */
const SOLANA_GLV_NAMES: Record<string, string> = {
  "SOL-USDC": "GLV(Crypto)[WSOL-USDC]", // 7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu
  "GMX-USDC": "GLV(Crypto)[GMX-USDC]", // HhVNkJ9EWi64j645aVfnNBqXguXvhvKHk7wRnS4wAYmz
  "USDC (7uwz…)": "GLV(Crypto)[USDC]", // 7uwzUKKbXHNmpC5x67apE7JgAmPoWWQpCf7jJZRTqjMk
  "USDC (ERHv…)": "GLV(Stock)[USDC]", // ERHvgcB3PRqvPSPGBWckhzatM7Xzgifpp6FeawxShd7o
  "USDC (GYWB…)": "GLV(Commodity)[USDC]", // GYWBcNWvTHeKiQpV9P3gMpLAioZrx38NGBwmR7puLg9a
  "USDC (3JSk…)": "GLV(Forex)[USDC]", // 3JSkb3H1kP8F1HKhCiYa9FUnUa5mS2m9RnP8c2uiqCAF
};

function glvVariants({ axis, vaults }: StatsPageChartData["glv-composition"]): ChartVariant[] {
  return vaults.map((vault) => {
    const last = (key: string) => vault.markets[key][axis.n - 1] ?? 0;
    // the largest asset first and Other last, so the colours follow size
    const keys = Object.keys(vault.markets).sort((a, b) => {
      if (a === "other" || b === "other") return a === "other" ? 1 : -1;
      return last(b) - last(a);
    });
    const token = (key: string) => GLV_TOKENS[key.toUpperCase()];
    // BTC, ETH and SOL keep their colours; the other assets take the rest of the palette
    const held = new Set(keys.map((key) => token(key)?.held));
    const palette = GLV_PALETTE.filter((color) => !held.has(color));
    const others = keys.filter((key) => key !== "other" && !token(key));
    const colorOf = (key: string) =>
      key === "other" ? CHART_COLORS.other : token(key)?.color ?? palette[others.indexOf(key) % palette.length];
    return {
      id: vault.name,
      label: SOLANA_GLV_NAMES[vault.name] ?? vault.name,
      fromIdx: vault.startIdx,
      series: keys.map((key) => S({ key, label: glvLabel(key), color: colorOf(key) }, vault.markets[key])),
    };
  });
}

let tabsCache: { locale: string; tabs: TabConfig[] } | undefined;

/** The page: tabs, sections and chart cards in the design's order. Built once per app language. */
export function getStatsTabs(locale: string): TabConfig[] {
  if (tabsCache?.locale !== locale) tabsCache = { locale, tabs: buildTabs() };
  return tabsCache.tabs;
}

function buildTabs(): TabConfig[] {
  const byChainLabel = t`By chain`;
  const byAssetLabel = t`By asset`;
  const tradingVolume = t`Trading volume`;
  const openInterest = t`Open interest`;
  const openInterestNote = t`Long plus short, at entry value.`;
  const totalStaked = t`Total staked`;
  const netFlow = t`Net flow`;
  const arbitrumAndAvalanche = t`Arbitrum and Avalanche.`;
  // Not "TVL": the Overview's TVL also counts the GMX staked
  const gmPoolValue = t`GM pool value`;
  // 2023-09-26 to 10-03: active wallets jumped from ~400 to up to ~20,000 a day, ~90% of them first-time traders,
  // while volume stayed in its usual range (stats API, checked 2026-11-26).
  const walletSpikeFrom = Date.UTC(2023, 8, 26) / 1000;
  const walletSpikeTo = Date.UTC(2023, 9, 3) / 1000;
  const walletSpike: StatsSpike = {
    from: walletSpikeFrom,
    to: walletSpikeTo,
    note: t`${formatPeriod(walletSpikeFrom, "D", true)} – ${formatPeriod(walletSpikeTo, "D", true)}: tens of thousands of first-time wallets traded, without a rise in volume.`,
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
            chartCard({
              id: "pv-chain",
              doc: "trading-volume-by-chain",
              select: ({ axis, series }) => ({ axis, series: chainSeries(series) }),
              title: tradingVolume,
              breakdown: byChainLabel,
              unit: "usd",
              kind: "flow",
              types: ["stackedBar", "pct"],
              defaultGrain: "M",
            }),
            chartCard({
              id: "pv-bucket",
              doc: "trading-volume-by-asset",
              select: ({ axis, series }) => ({ axis, series: bucketSeries(series) }),
              title: tradingVolume,
              breakdown: byAssetLabel,
              unit: "usd",
              kind: "flow",
              types: ["stackedBar", "pct"],
              defaultGrain: "M",
              note: t`The same asset on different chains is one group.`,
            }),
            chartCard({
              id: "oi-chain",
              doc: "open-interest-by-chain",
              select: ({ axis, series }) => ({ axis, series: chainSeries(series) }),
              title: openInterest,
              breakdown: byChainLabel,
              unit: "usd",
              kind: "stock",
              types: ["area", "pct"],
              note: openInterestNote,
            }),
            chartCard({
              id: "oi-bucket",
              doc: "open-interest-by-asset",
              select: ({ axis, series }) => ({ axis, series: bucketSeries(series) }),
              title: openInterest,
              breakdown: byAssetLabel,
              unit: "usd",
              kind: "stock",
              types: ["area", "pct"],
              note: openInterestNote,
            }),
            chartCard({
              id: "oi-side",
              doc: "open-interest-long-short",
              select: (data) => ({ axis: data.axis, variants: openInterestSideVariants(data) }),
              title: openInterest,
              breakdown: t`Long vs short`,
              unit: "usd",
              kind: "stock",
              variantSeg: t`Asset`,
              types: ["area", "pct"],
              mirror: ["short"],
              note: t`Long above the axis, short below, at entry value. Together they are the total open interest.`,
            }),
            chartCard({
              id: "swap",
              doc: "swap-volume",
              select: ({ axis, series }) => ({
                axis,
                series: [S({ key: "v", label: t`Swap volume`, color: CHART_COLORS.s1 }, series.total)],
              }),
              title: t`Swap volume`,
              unit: "usd",
              kind: "flow",
              types: ["bar", "line"],
              defaultGrain: "M",
              note: t`Swap orders only: swaps inside position orders, GM deposits and withdrawals are not included.`,
            }),
          ],
        },
        {
          label: t`Traders`,
          cards: [
            chartCard({
              id: "active",
              doc: "active-traders",
              select: ({ axis, series, rowsByGrain }) => ({ axis, series: chainSeries(series), rowsByGrain }),
              title: t`Active traders`,
              breakdown: byChainLabel,
              unit: "count",
              kind: "unique",
              types: ["stackedBar", "line", "pct"],
              spike: walletSpike,
            }),
            chartCard({
              id: "new",
              doc: "new-traders",
              select: ({ axis, series }) => ({ axis, series: chainSeries(series) }),
              title: t`New traders`,
              breakdown: byChainLabel,
              unit: "count",
              kind: "flow",
              types: ["stackedBar", "line", "pct"],
              spike: walletSpike,
              note: t`A wallet counts on the day of its first trade.`,
            }),
            chartCard({
              id: "trades",
              doc: "trades-by-asset",
              select: ({ axis, series }) => ({ axis, series: bucketSeries(series) }),
              title: t`Number of trades`,
              breakdown: byAssetLabel,
              unit: "count",
              kind: "flow",
              types: ["stackedBar", "line", "pct"],
              defaultGrain: "M",
            }),
            { special: "top" },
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
            chartCard({
              id: "fees",
              doc: "fees",
              select: ({ axis, series }) => ({
                axis,
                series: [S({ key: "v", label: t`Fees`, color: CHART_COLORS.s1 }, series.total)],
              }),
              title: t`Fees`,
              unit: "usd",
              kind: "flow",
              types: ["bar", "barCum"],
              cumulative: true,
              noTable: true,
              note: t`Gross fees; funding is excluded.`,
            }),
            chartCard({
              id: "fees-chain",
              doc: "fees-by-chain",
              select: ({ axis, series }) => ({ axis, series: chainSeries(series) }),
              title: t`Fees`,
              breakdown: byChainLabel,
              unit: "usd",
              kind: "flow",
              types: ["stackedBar", "line", "pct"],
              note: t`Gross fees by chain; funding is excluded.`,
            }),
            chartCard({
              id: "split",
              doc: "fee-split",
              select: ({ axis, series }) => ({
                axis,
                series: [
                  S(
                    { key: "oc", label: t({ message: "Position", context: "Fee type" }), color: CHART_COLORS.s1 },
                    series.oc
                  ),
                  S(
                    { key: "borrow", label: t({ message: "Borrowing", context: "Fee type" }), color: CHART_COLORS.s2 },
                    series.borrow
                  ),
                  S(
                    { key: "liq", label: t({ message: "Liquidation", context: "Fee type" }), color: CHART_COLORS.s3 },
                    series.liq
                  ),
                  S(
                    { key: "swap", label: t({ message: "Swap", context: "Fee type" }), color: CHART_COLORS.s4 },
                    series.swap
                  ),
                ],
              }),
              title: t`Fee split`,
              breakdown: t`By fee type`,
              unit: "usd",
              kind: "flow",
              types: ["stackedBar", "line", "pct"],
            }),
            { special: "feeflow" },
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
            { special: "holdings" },
            chartCard({
              id: "treasury",
              doc: "treasury-by-asset",
              select: (data) => ({ axis: data.axis, variants: treasuryVariants(data) }),
              title: t`Treasury over time`,
              unit: "usd",
              kind: "stock",
              variantSeg: t`Group by`,
              types: ["area", "pct"],
              note: getTreasuryNote(),
            }),
            { special: "treasuryAssets" },
          ],
        },
        {
          label: t`GMX token`,
          top: "gmxToken",
          cards: [
            chartCard({
              id: "gmx-staked",
              doc: "gmx-staked",
              select: ({ axis, series }) => ({
                axis,
                series: [
                  S({ key: "total", label: totalStaked, color: CHART_COLORS.s1 }, series.total),
                  S({ key: "flow", label: netFlow, color: CHART_COLORS.pos, kind: "flow" }, series.flow),
                ],
              }),
              title: t`GMX staked`,
              unit: "gmx",
              kind: "stock",
              composite: true,
              types: ["flowTotal"],
              defaultGrain: "M",
              note: arbitrumAndAvalanche,
            }),
            { special: "holders" },
          ],
        },
        {
          label: t`Buyback`,
          cards: [{ special: "buyback" }],
        },
        {
          label: "esGMX",
          cards: [
            chartCard({
              id: "es-staked",
              doc: "esgmx-staked",
              select: ({ axis, series }) => ({
                axis,
                series: [
                  S({ key: "total", label: totalStaked, color: CHART_COLORS.s1 }, series.total),
                  S({ key: "flow", label: netFlow, color: CHART_COLORS.pos, kind: "flow" }, series.flow),
                ],
              }),
              title: t`esGMX staked`,
              unit: "esgmx",
              kind: "stock",
              composite: true,
              types: ["flowTotal", "line"],
              note: arbitrumAndAvalanche,
            }),
            chartCard({
              id: "vesting",
              doc: "esgmx-vesting",
              select: ({ axis, series }) => ({
                axis,
                series: [S({ key: "v", label: t`esGMX vesting`, color: CHART_COLORS.s1 }, series.total)],
              }),
              title: t`esGMX vesting`,
              unit: "esgmx",
              kind: "stock",
              types: ["line", "bar"],
              note: t`esGMX held by the vesting contracts at the end of the day. It is an upper bound of what is still vesting: vested esGMX is burned only at the account's next deposit, claim or withdrawal.`,
            }),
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
            chartCard({
              id: "tvl-total",
              doc: "tvl-by-chain",
              select: ({ axis, series }) => ({
                axis,
                series: [
                  S(
                    { key: "v", label: gmPoolValue, color: CHART_COLORS.s1 },
                    addArrays(axis.n, series.evm, series.sol)
                  ),
                ],
              }),
              title: gmPoolValue,
              breakdown: t`All chains, GLV included`,
              unit: "usd",
              kind: "stock",
              span2: true,
              headline: true,
              types: ["area", "bar"],
              defaultGrain: "M",
              note: t`All chains (EVM and Solana). GLV vaults hold GM tokens, so their liquidity is in the GM pools' value and counts once. This is not the TVL on the Overview tab, which also counts the GMX staked. Solana values before 2026 change only on some days.`,
            }),
            chartCard({
              id: "tvl-chain",
              doc: "tvl-by-chain",
              select: ({ axis, series }) => ({ axis, series: chainSeries(series) }),
              title: gmPoolValue,
              breakdown: byChainLabel,
              unit: "usd",
              kind: "stock",
              types: ["area", "pct"],
              defaultGrain: "M",
              note: t`GM pool value only; GLV is not counted twice. Solana values before 2026 change only on some days.`,
            }),
            chartCard({
              id: "tvl-market",
              doc: "tvl-by-asset",
              select: ({ axis, series }) => ({ axis, series: bucketSeries(series) }),
              title: gmPoolValue,
              breakdown: t`By backed market`,
              unit: "usd",
              kind: "stock",
              types: ["area", "pct"],
              defaultGrain: "M",
              note: t`Each pool counts under the market it backs, the market it supports trading for: its index token on EVM, the pair in its name on Solana. Pools backing the same market are added up, across pools and chains, and RWA and Other each combine several markets. Swap-only pools back no market and count under their long token.`,
            }),
            chartCard({
              id: "glv",
              doc: "glv-composition",
              select: (data) => ({ axis: data.axis, variants: glvVariants(data) }),
              title: t`GLV composition`,
              unit: "usd",
              kind: "stock",
              span2: true,
              types: ["pct", "area"],
              defaultGrain: "M",
              pctStyle: "area",
              variantDropdown: true,
              note: t`The value of the GM tokens each vault holds, by the market's asset: the vault's eight largest assets on the last day, and Other. Vaults on all chains: EVM vaults by their token pair, Solana vaults by their name on Solana.`,
            }),
          ],
        },
      ],
    },
  ];
}
