/*
 * The Stats page's tabs, sections and chart cards, in the design's order. Each chart card reads one stats API document
 * (domain/stats/statsPage): it loads, ends on its last day and shows "No data available" with that document alone.
 */
import { t } from "@lingui/macro";

import { colors } from "config/colors";
import {
  addArrays,
  bucketEnd,
  bucketStart,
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
  ChainView,
  MarketLiquidations,
  ReferralCodeVolume,
  StatsPageChartData,
  StatsPageDataId,
  TreasuryAssetKey,
} from "domain/stats/statsPage/statsPageData";
import { SECONDS_IN_DAY } from "lib/dates";
import { shortenAddress } from "lib/legacy";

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

/**
 * Series too many to draw one by one (referral codes). The card draws the `count` keys with the most in the periods it
 * shows, each in its own colour, and adds the rest up in grey on top of them. Rows come from rowsByGrain: each key's
 * value, the sum of all keys under ALL_KEY, and the number of keys with a value under COUNT_KEY. `labels` names every
 * key. `codes` holds the same values as the rows, to rank the keys: adding them up from the rows is a lookup by name
 * for each of them, too slow while a range handle is dragged.
 */
export type TopSeries = { count: number; labels: Map<string, string>; codes: KeyedCode[] };

export type ChartVariant = {
  id: string;
  label: string;
  series: StatsSeries[];
  fromIdx?: number;
  /** Rows per period from the source, used instead of adding up days. */
  rowsByGrain?: Partial<Record<Grain, StatsRow[]>>;
  top?: TopSeries;
};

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
  /**
   * The area series whose line is drawn again over the stack. A series stacked on it that is 0 (Solana before its
   * launch) runs along its line and covers it.
   */
  lineOnTop?: string;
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

/** Cards with their own layout. Each loads its own documents. */
export type SpecialCard = { special: "top" | "holders" | "holdings" | "feeflow" | "buyback" | "liquidationMap" };
export type CardConfig = ChartCardConfig | SpecialCard;
export type SectionTop = "treasuryKpis" | "gmxToken";
export type TabId = "overview" | "fees" | "protocol" | "liquidity" | "referrals";
export type TabConfig = {
  id: TabId;
  label: string;
  overview?: boolean;
  sections: { label?: string; top?: SectionTop; cards: CardConfig[] }[];
};

export const TAB_IDS: TabId[] = ["overview", "fees", "protocol", "liquidity", "referrals"];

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

/* ---------------- all chains or one: liquidations and referrals ---------------- */
function chainViews(): { id: ChainView; label: string }[] {
  return [{ id: "all", label: t`All` }, ...CHAINS.map((c) => ({ id: c.key, label: c.label }))];
}

/** One variant per chain view (all, EVM, Solana) with the same series. */
function chainViewVariants<K extends string>(
  byChain: Record<ChainView, Record<K, DailyValues>>,
  series: { key: K; label: string; color: string }[]
): ChartVariant[] {
  return chainViews().map(({ id, label }) => ({ id, label, series: series.map((s) => S(s, byChain[id][s.key])) }));
}

const sideSeries = () => [
  { key: "long" as const, label: t`Long`, color: CHART_COLORS.pos },
  { key: "short" as const, label: t`Short`, color: CHART_COLORS.neg },
];

// Referral in the first colour; organic, the rest of the traders, in the grey the page uses for "Other"
const referralSeries = () => [
  { key: "referral" as const, label: t`Referral`, color: CHART_COLORS.s1 },
  { key: "organic" as const, label: t`Organic`, color: CHART_COLORS.other },
];

/* ---------------- volume by referral code ---------------- */
/** The row key that holds the sum of all keys of a row (TopSeries). */
export const ALL_KEY = "_all";
/** The view row key that adds up a period's keys outside the largest ones (TopSeries). */
export const OTHER_KEY = "other";
/** The row key with the number of keys that have a value in the period (TopSeries). */
export const COUNT_KEY = "_n";
const NO_VALUES: DailyValues = new Float64Array(0);
/**
 * The colours of the largest codes, by size: the palette's eight, then twelve more. Picked and ordered so that codes
 * next to each other in the stack stay apart, also under colour-blind simulation (OKLab ΔE ×100: at least 19 for normal
 * vision and 11 for protan and deutan, on the dark card).
 */
const TOP_PALETTE = [
  CHART_COLORS.s1,
  CHART_COLORS.s2,
  CHART_COLORS.s3,
  CHART_COLORS.s4,
  CHART_COLORS.s5,
  CHART_COLORS.s6,
  CHART_COLORS.s7,
  CHART_COLORS.s8,
  "#48DBFB",
  "#E84393",
  "#3D51FF",
  "#F28E2B",
  "#E056FD",
  "#A29B3B",
  "#A55EEA",
  "#1ABC9C",
  "#8E44AD",
  "#FFE166",
  "#B37FEB",
  "#BADC58",
];

/** The `top.count` keys with the most in the weeks that start from `from` to `to` (UTC seconds), largest first. */
export function pickTopSeries(top: TopSeries, from: number, to: number): StatsSeries[] {
  const sums: { key: string; sum: number }[] = [];
  for (const { key, code } of top.codes) {
    let sum = 0;
    for (let i = 0; i < code.weeks.length; i++) {
      if (code.weeks[i] >= from && code.weeks[i] <= to) sum += code.volume[i];
    }
    if (sum > 0) sums.push({ key, sum });
  }
  return sums
    .sort((a, b) => b.sum - a.sum)
    .slice(0, top.count)
    .map(({ key }, i) =>
      S({ key, label: top.labels.get(key) ?? key, color: TOP_PALETTE[i % TOP_PALETTE.length] }, NO_VALUES)
    );
}

/**
 * A period of a card with too many series (TopSeries), for its bar, tooltip and table: the largest series' values, the
 * rest added up under OTHER_KEY, and the period's total and number of keys.
 */
export function topSeriesRow(row: StatsRow, series: StatsSeries[]): StatsRow {
  const total = row[ALL_KEY] as number;
  const out = { d: row.d, p: row.p, [ALL_KEY]: total, [COUNT_KEY]: row[COUNT_KEY] } as StatsRow;
  let largest = 0;
  for (const { key } of series) {
    const value = (row[key] as number | undefined) ?? 0;
    out[key] = value;
    largest += value;
  }
  out[OTHER_KEY] = Math.max(0, total - largest);
  return out;
}

export type StackSlice = { key: string; color: string; value: number };

/** The slices of a topSeriesRow's bar, bottom to top: the largest series, then the rest in grey. They add up to its total. */
export function topSlices(row: StatsRow, series: StatsSeries[]): StackSlice[] {
  return [...series, { key: OTHER_KEY, color: CHART_COLORS.other }]
    .map(({ key, color }) => ({ key, color, value: row[key] as number }))
    .filter(({ value }) => value > 0);
}

/** Weekly data: a week counts in the month and year of its Monday. There are no daily values. */
export const REFERRAL_CODE_GRAINS: Grain[] = ["W", "M", "Y"];
const TOP_CODES = 20;
const CODE_LABEL_LENGTH = 20;
const HEX_CODE = /^0x[0-9a-f]{20,}$/i;

/** A code as the user wrote it, shortened when long: a code that isn't readable text comes as hex. */
export function referralCodeLabel(code: string) {
  if (HEX_CODE.test(code)) return shortenAddress(code, 13) ?? code;
  if (!code.trim()) return "—";
  return code.length > CODE_LABEL_LENGTH ? code.slice(0, CODE_LABEL_LENGTH - 1) + "…" : code;
}

/** The last day of the weeks that count in a period: its last Monday's week can end in the next period. */
function lastWeekEnd(start: number, grain: Grain) {
  return bucketEnd(bucketStart(bucketEnd(start, grain), "W"), "W");
}

export type KeyedCode = { key: string; code: ReferralCodeVolume };

/**
 * One row per period from the axis start: each code's volume under its key, all of them under ALL_KEY, and the number
 * of codes with volume under COUNT_KEY.
 */
export function referralCodeRows(axis: StatsAxis, codes: KeyedCode[], grain: Grain): StatsRow[] {
  const rows: StatsRow[] = [];
  const byStart = new Map<number, StatsRow>();
  for (let d = bucketStart(axis.start, grain); d <= axis.end; d = bucketEnd(d, grain) + SECONDS_IN_DAY) {
    const row = { d, p: lastWeekEnd(d, grain) > axis.end, [ALL_KEY]: 0, [COUNT_KEY]: 0 } as StatsRow;
    rows.push(row);
    byStart.set(d, row);
  }
  for (const { key, code } of codes) {
    code.weeks.forEach((week, i) => {
      const row = byStart.get(bucketStart(week, grain));
      if (!row) return;
      const before = (row[key] as number | undefined) ?? 0;
      row[key] = before + code.volume[i];
      row[ALL_KEY] = (row[ALL_KEY] as number) + code.volume[i];
      if (before <= 0 && (row[key] as number) > 0) row[COUNT_KEY] = (row[COUNT_KEY] as number) + 1;
    });
  }
  return rows;
}

function referralCodeVariants({ axis, codes }: StatsPageChartData["trading-volume-by-referral-code"]): ChartVariant[] {
  const keyed: KeyedCode[] = codes.map((code, i) => ({ key: "c" + i, code }));
  const chainLabels = new Map(CHAINS.map((c) => [c.key, c.label]));
  return chainViews().map(({ id, label }) => {
    const shown = id === "all" ? keyed : keyed.filter(({ code }) => code.chain === id);
    // the same name on EVM and on Solana is two codes: with both chains shown, each label names its chain
    const labels = new Map(
      shown.map(({ key, code }) => {
        const name = referralCodeLabel(code.code);
        return [key, id === "all" ? `${name} · ${chainLabels.get(code.chain)}` : name];
      })
    );
    const rowsByGrain = Object.fromEntries(REFERRAL_CODE_GRAINS.map((g) => [g, referralCodeRows(axis, shown, g)]));
    return { id, label, series: [], rowsByGrain, top: { count: TOP_CODES, labels, codes: shown } };
  });
}

/* ---------------- liquidations by market ---------------- */
export type LiquidationTile = { name: string; long: number; short: number; total: number; markets: number };

/** The liquidation map's quick periods: the last day, 7, 30 or 365 days. */
export const LIQUIDATION_PERIOD_DAYS = { D: 1, W: 7, M: 30, Y: 365 };
export type LiquidationPeriod = keyof typeof LIQUIDATION_PERIOD_DAYS;

/** At most this many markets get a square of their own; the rest are added up in one. */
const MAX_LIQUIDATION_TILES = 100;
/**
 * A market under this share of the period's liquidations goes into the added-up square: its own would be too small to
 * point at. On 2026-12-22 that left under 1% in the added-up square for every period, with 59 squares over 30 days.
 */
const MIN_LIQUIDATION_TILE_SHARE = 0.0005;

/**
 * Each market's liquidations over the axis days fromIdx to toIdx, largest first, without the markets that have none.
 * `tiles` keeps the largest markets (at most 100, each at least 0.05% of the total) and adds up the rest in one tile
 * named by `otherName`, with the number of markets it holds.
 */
export function liquidationTiles(
  markets: MarketLiquidations[],
  fromIdx: number,
  toIdx: number,
  otherName: string
): { rows: LiquidationTile[]; tiles: LiquidationTile[]; total: number } {
  const rows: LiquidationTile[] = [];
  for (const market of markets) {
    let long = 0;
    let short = 0;
    for (let i = Math.max(0, fromIdx); i <= toIdx && i < market.long.length; i++) {
      long += market.long[i];
      short += market.short[i];
    }
    if (long + short > 0) rows.push({ name: market.name, long, short, total: long + short, markets: 1 });
  }
  rows.sort((a, b) => b.total - a.total);
  const total = rows.reduce((sum, r) => sum + r.total, 0);
  let shown = 0;
  while (
    shown < rows.length &&
    shown < MAX_LIQUIDATION_TILES &&
    rows[shown].total >= total * MIN_LIQUIDATION_TILE_SHARE
  ) {
    shown++;
  }
  const rest = rows.slice(shown);
  const tiles = rows.slice(0, shown);
  // a single market left keeps its own square
  if (rest.length === 1) tiles.push(rest[0]);
  else if (rest.length) {
    const sum = (side: "long" | "short") => rest.reduce((a, r) => a + r[side], 0);
    const long = sum("long");
    const short = sum("short");
    tiles.push({ name: otherName, long, short, total: long + short, markets: rest.length });
  }
  return { rows, tiles, total };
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
  // The same days: 79,853 of the 85,491 EVM codes were registered then, against 41 to 182 a month in 2025 and 2026
  // (stats API, checked 2026-12-23).
  const codeSpike: StatsSpike = {
    from: walletSpikeFrom,
    to: walletSpikeTo,
    note: t`${formatPeriod(walletSpikeFrom, "D", true)} – ${formatPeriod(walletSpikeTo, "D", true)}: tens of thousands of referral codes were registered on EVM.`,
  };
  const chainLabel = t`Chain`;
  const referralVsOrganic = t`Referral vs organic`;
  const ownCodesNote = t`GMX's own discount codes count as organic.`;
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
              lineOnTop: "evm",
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
          label: t`Liquidations`,
          cards: [
            chartCard({
              id: "liq-side",
              doc: "liquidations-by-side",
              select: ({ axis, byChain }) => ({ axis, variants: chainViewVariants(byChain, sideSeries()) }),
              title: t`Liquidations`,
              breakdown: t`Long vs short`,
              unit: "usd",
              kind: "flow",
              variantSeg: chainLabel,
              types: ["stackedBar", "pct"],
              mirror: ["short"],
              note: t`The size of the positions liquidated, not the collateral traders lost. Long positions above the axis, short positions below.`,
            }),
            { special: "liquidationMap" },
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
              span2: true,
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
              lineOnTop: "evm",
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
    {
      id: "referrals",
      label: t`Referrals`,
      sections: [
        {
          cards: [
            chartCard({
              id: "ref-codes",
              doc: "referral-codes-created",
              select: ({ axis, series }) => ({ axis, series: chainSeries(series) }),
              title: t`Referral codes created`,
              breakdown: byChainLabel,
              unit: "count",
              kind: "flow",
              types: ["stackedBar"],
              defaultGrain: "M",
              spike: codeSpike,
              note:
                t`EVM: the day a code is registered; a code registered on both Arbitrum and Avalanche counts once. Solana: the day a wallet first uses a code, as code creation is not recorded there, so a code nobody has used is not counted.` +
                " " +
                t`GMX's own discount codes are not counted.`,
            }),
            chartCard({
              id: "ref-code-volume",
              doc: "trading-volume-by-referral-code",
              select: (data) => ({ axis: data.axis, variants: referralCodeVariants(data) }),
              title: tradingVolume,
              breakdown: t`By referral code`,
              unit: "usd",
              kind: "flow",
              variantSeg: chainLabel,
              types: ["stackedBar"],
              grains: REFERRAL_CODE_GRAINS,
              defaultGrain: "M",
              note: t`Trading volume through referral codes. The 20 codes with the most volume in the shown periods each have their own colour, and the other codes are added up in grey. Hover a bar for each code's volume and the period's total. The volume is weekly, so a week counts in the month and year of its Monday. The same code name on EVM and on Solana is two codes. GMX's own discount codes count as organic and are not shown.`,
            }),
            chartCard({
              id: "ref-volume",
              doc: "trading-volume-by-referral",
              select: ({ axis, byChain }) => ({ axis, variants: chainViewVariants(byChain, referralSeries()) }),
              title: tradingVolume,
              breakdown: referralVsOrganic,
              unit: "usd",
              kind: "flow",
              variantSeg: chainLabel,
              types: ["stackedBar", "pct"],
              defaultGrain: "M",
              note:
                t`Volume of traders with a referral code and without one. Together they are the trading volume.` +
                " " +
                ownCodesNote,
            }),
            chartCard({
              id: "ref-new",
              doc: "new-traders-by-referral",
              select: ({ axis, byChain }) => ({ axis, variants: chainViewVariants(byChain, referralSeries()) }),
              title: t`New traders`,
              breakdown: referralVsOrganic,
              unit: "count",
              kind: "flow",
              variantSeg: chainLabel,
              types: ["stackedBar", "pct"],
              defaultGrain: "M",
              spike: walletSpike,
              note:
                t`A wallet counts on the day of its first trade, as referral when it had a referral code that day. Together they are the new traders.` +
                " " +
                ownCodesNote,
            }),
          ],
        },
      ],
    },
  ];
}
