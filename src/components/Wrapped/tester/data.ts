// Wrapped prototype (design review only): made-up example data and the card list (card list final since 2026-12-09).
// 2026-12-14 design review: new bull and bear art from the Figma file (same style as the trader type icons)
import bearPicture from "./assets/animal-bear.png";
import bullPicture from "./assets/animal-bull.png";
import { isStillShot } from "./capture";
import { countWord, formatCount, formatShort, formatUsdShort } from "./format";
import type { CardLayout, Picture } from "./pictures";
import type { GlyphName } from "./pixelGlyphs";
import type { DataMode, GuessMode, TesterSettings, TribeCase } from "./store";
import type { CardBg } from "./storyBg";

export const EXAMPLE_ADDRESS = "0x1234…cdef";
export const EXAMPLE_REFERRAL_CODE = "GMXFRIEND";
// the code the made-up trader joined with (Tester "Joined with a code")
export const EXAMPLE_USED_REFERRAL_CODE = "TRADEWITHGMX";
// Local time (PM feedback 2 point 1 + PM feedback 3 point 1): every hour and day in the story is the trader's own
// time zone, like Spotify, so the note needs no "(UTC)". Dev note: trades stay in UTC; the app sends the browser's
// time zone name and the backend counts Night Owl hours, days active, the day squares, the streak and this date in
// that zone. A zone name (not a fixed offset) keeps half-hour zones and summer time right. No zone → UTC, and the
// note says "(UTC)" again.
export const DATA_NOTE = "Data to 08 Dec 2026 · Arbitrum, Avalanche, Botanix, Solana";

export type Visual =
  | { type: "glyph"; glyph: GlyphName }
  | { type: "tokens"; symbols: string[] }
  // Figma design (06 Bull or bear, 2026-12-10): a picture under the label, cropped like the Figma mask (80 x 80)
  | { type: "image"; src: string };

// spoken: how the label reads inside a sentence ("7+" → "You picked 7 or more.")
export type GuessOption = { id: string; label: string; spoken?: string; visual?: Visual };

// Figma design, 2026-12-10 (full-year screens): money the trader gained is mint green ("Wrapped/Title fill gain")
// and some cards say their number as a sentence in 28 px lines ("Wrapped/Lead 28")
// leadSize "tiny": the lead in "Wrapped/Title 20" (08, Figma 2026-12-14), else 28 px
export type SentencePart = { lead: string; value: string; usd?: boolean; isGain?: boolean; leadSize?: "tiny" };

export type Reveal = {
  value: string;
  usd?: boolean;
  line: string;
  comparison?: string;
  // 2026-12-15 Figma (15): the comparison in the Tag look instead of the Chip
  isComparisonTag?: boolean;
  visual?: Visual;
  // an icon over the answer besides the picture (06 Long vs short, 2026-12-14 design review: the bull or bear)
  icon?: Visual;
  // fits long names like "Diamond Hands" on one line
  valueSize?: "big" | "medium";
  // fix 4 (PM feedback 1): a pixel picture and where it sits
  picture?: Picture;
  layout?: CardLayout;
  isGain?: boolean;
  // the plain version (no guess) names the card with this lead instead of the tag (07 Funding)
  lead?: string;
  // the guess options as tiles, the answer lit, instead of a big value (09 Toolkit); answerNote goes in the lit tile
  tiles?: { options: GuessOption[]; answerId: string; answerNote?: string };
  // no tag over the answer (16 Market tribe, Figma design 2026-12-10: the tribe tiles say it already)
  isTagless?: boolean;
  // the share image's headline, playful and by range of the trader's own number (see shareLeads below)
  shareLead?: string;
  // 2026-12-14 Figma (06 answers): the line shows only on the plain version; an asked guess says it in its
  // answer line ("Spot on. You're a bull at heart.")
  isLinePlainOnly?: boolean;
};

// The rank a comparison line repeats: when card 11 or 12 shows that rank, the line is left off (card list)
export type RankKind = "volume" | "days" | "streak" | "markets";

type Base = { id: string; no: number; tag: string; sameAsRank?: RankKind };

export type ShowCard = Base & {
  kind: "show";
  value: string;
  usd?: boolean;
  // "{usd}" in the line is replaced by lineAmount, or hidden with the $ amounts
  line: string;
  lineAmount?: string;
  comparison?: string;
  // card 10 asks to share the trader's own code
  action?: "shareCode";
  // a lead line above the number ("You traded"); it names the card, so the tag is left off (Figma design, 2026-12-10)
  lead?: string;
  // 2026-12-14 Figma (01): a Body 16 line between the lead and the number ("Let's start big:" / "You traded")
  subLead?: string;
  // a long value ("Leverage\nthe World") breaks into lines at a smaller size
  valueSize?: "big" | "medium";
  // a row of numbers under the line, like the closing card's (the GMX in 2026 idea)
  stats?: { label: string; value: string; usd?: boolean }[];
  picture?: Picture;
  layout?: CardLayout;
  isGain?: boolean;
  // no tag pill on top (Figma design, 2026-12-10: 10 Referral savings)
  isTagless?: boolean;
  // the lead in 28 px; "soft" = periwinkle text with no title look (13 Share of GMX)
  leadSize?: "small";
  isLeadSoft?: boolean;
  // the line in 28 px periwinkle, like the lead (13 Share of GMX)
  isLineBig?: boolean;
  // the line in "Wrapped/Title 20" right under the number (08: "37 times / you took the side the market needed.")
  isLineTitle?: boolean;
  // a second lead + number under the first (08: "You balanced the market / 37 times / and earned / $90")
  then?: SentencePart;
  // 2026-12-14 design review (card 4, "I want to have here counting animation"): the number counts up from 0
  countUp?: boolean;
};

// "\n" breaks the line; {guess} = the trader's guess ("110", "7+", "Bear"), {answer} = the real answer ("Bull").
// A line can differ by the real answer (06: bull or bear). A grade with no line uses the shared ones (contents.tsx).
type ResultLine = string | Record<string, string>;
export type ResultCopy = Partial<Record<"right" | "close" | "far" | "farAbove" | "farBelow" | "wrong", ResultLine>>;

export type GuessCard = Base & {
  kind: "guess";
  guessKind: "slider" | "range" | "thisOrThat" | "oneOfFour";
  question: string;
  // the question at 26 px, so a long second line still fits the card on every phone (05 Win rate)
  isQuestionCompact?: boolean;
  // slider
  min?: number;
  max?: number;
  // the word under the slider handle ("days", "years")
  unit?: string;
  answerNumber?: number;
  // range, this or that, one of four
  options?: GuessOption[];
  answerId?: string;
  // the line under tile questions (default "Pick one to lock it in")
  hint?: string;
  // a short line under the question, over the tiles (06: "Which side did you take more often?")
  subtitle?: string;
  // 2026-12-14 Figma (02, 05, 06 answers): the card's own answer lines, used instead of the shared ones
  results?: ResultCopy;
  reveal: Reveal;
  isPlain: boolean;
  // the answer is obvious (one side, one tribe): always the plain version
  isObvious?: boolean;
};

export type HeatmapCard = Base & {
  kind: "heatmap";
  value: string;
  line: string;
  comparison?: string;
  days: number[]; // trades per day of 2026, -1 = after the data date
  // biggest win option B: the busiest day, marked in the grid
  highlight?: number;
};

export type RankCard = Base & {
  kind: "rank";
  rankOf: RankKind;
  rank: number;
  outOf: number;
  line: string;
  comparison: string;
};

export type WishCard = Base & { kind: "wish" };
export type ClosingCard = Base & {
  kind: "closing";
  typeName: string;
  glyph: GlyphName;
  // a small line under the type (2026-12-15 Figma, Closing: "only 7% of GMX traders")
  typeNote?: string;
  stats: { label: string; value: string; usd?: boolean }[];
};

// Fix 5 decision 3, option B: the guess score gets its own card before the closing card
export type ScoreCard = Base & { kind: "score" };

export type StoryCard = ShowCard | GuessCard | HeatmapCard | RankCard | WishCard | ClosingCard | ScoreCard;

export const CARD_DURATION_MS = 6000;
export const REVEAL_DURATION_MS = 6000;
export const HEATMAP_DURATION_MS = 8000;
export const RANK_DURATION_MS = 8000;
export const THANKS_DURATION_MS = 5000;

export function getCardDuration(card: StoryCard) {
  switch (card.kind) {
    case "heatmap":
      return HEATMAP_DURATION_MS;
    case "rank":
      return RANK_DURATION_MS;
    case "wish":
      return THANKS_DURATION_MS;
    case "guess":
      return REVEAL_DURATION_MS;
    default:
      return CARD_DURATION_MS;
  }
}

// ---------- Heatmap data: one value per day of 2026 ----------
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAYS_IN_2026 = 365;
const DATA_DAY_INDEX = 341; // 08 Dec 2026 (0 = 01 Jan)

function makeDays(targetActiveDays: number, seed: number) {
  const random = mulberry32(seed);
  const days: number[] = [];
  // busier months come in waves, like real trading years
  const monthWeight = [0.55, 0.7, 0.9, 0.6, 0.35, 0.3, 0.45, 0.6, 0.4, 0.5, 0.75, 0.65];
  for (let i = 0; i < DAYS_IN_2026; i++) {
    if (i > DATA_DAY_INDEX) {
      days.push(-1);
      continue;
    }
    const month = new Date(Date.UTC(2026, 0, 1 + i)).getUTCMonth();
    const isActive = random() < monthWeight[month] * (targetActiveDays / 190);
    days.push(isActive ? 1 + Math.floor(random() * random() * 9) : 0);
  }
  return days;
}

const FULL_DAYS = makeDays(142, 7);
// The busiest day, for the biggest win idea (PM feedback 3 point 2): 20 Mar, tied for the most trades (8), so no
// example number elsewhere changes
const BUSIEST_DAY = 78;

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "20 Mar" (dates as "08 Dec 2026", the year left off inside the story)
function dayLabel(index: number) {
  const date = new Date(Date.UTC(2026, 0, 1 + index));
  return `${String(date.getUTCDate()).padStart(2, "0")} ${SHORT_MONTHS[date.getUTCMonth()]}`;
}

// ---------- New card idea (PM feedback 3 point 2, needs the card-list owner) ----------
// "No biggest winning trade card: an obvious highlight. Tie the busiest day or the biggest win to what the market
// did that day: 14 Mar. ETH moved 9% that day. Good catch!" Good news only, like every card (card list).
// Option A: the biggest win gets its own card, after the win rate. Example numbers, like the card list's.
const BIG_WIN_CARD: ShowCard = {
  id: "big-win",
  no: 21,
  kind: "show",
  tag: "Biggest win",
  value: "+$4,210",
  usd: true,
  line: `Long ETH/USD, closed on ${dayLabel(BUSIEST_DAY)}`,
  comparison: "ETH moved 9% that day. Good catch!",
  // Figma design, 2026-12-10: no hour-by-hour chart (the "move" picture stays in pictures.tsx if it comes back)
  layout: "valueFirst",
};
// ---------- New card idea: the ending card (PM feedback 2 point 4 + PM feedback 3 point 5, needs the card-list owner) ----------
// One card for both asks: "GMX in 2026" (stats about GMX in general) and "Leverage the World" (the new asset classes as a
// pixel globe, congratulate traders for a tough year, the new slogan, set up 2027). Last before the closing card, as the
// PM said "end on". Bright classes are the ones the trader traded; the chip names the rest for 2027.
const ASSET_CLASSES = ["Crypto", "Forex", "Stocks", "Metals", "Energy"];

function listOf(words: string[]) {
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words.join("");
}

// A adds GMX-wide numbers (example values; GMX's own, so they don't hide with the trader's $ amounts) and the line
// congratulates. B keeps one GMX number in the line.
function gmxStats() {
  return [
    { label: "Traders", value: formatCount(ALL_TRADERS) },
    { label: "Volume", value: "$96b" },
    { label: "Markets", value: "90+" },
  ];
}

function endCard(traded: string[], version: "stats" | "light"): ShowCard {
  const next = ASSET_CLASSES.filter((c) => !traded.includes(c)).map((c) => c.toLowerCase());
  const withStats = version === "stats";
  return {
    id: "gmx-2026",
    no: 22,
    kind: "show",
    tag: "GMX in 2026",
    // 2026-12-14 Figma (17b): "the world" in lower case; with the GMX numbers the line says what's next, no chip
    value: "Leverage\nthe world",
    valueSize: "medium",
    // "tough year" stays together, so the line never ends on one word
    line: withStats
      ? "Congrats on making it through a tough\u00A0year. Rest up. More markets to trade in\u00A02027."
      : `One of ${formatCount(ALL_TRADERS)} traders who made it through a tough\u00A0year`,
    stats: withStats ? gmxStats() : undefined,
    comparison: withStats ? undefined : next.length > 3 ? "In 2027: the rest of the world" : `In 2027: ${listOf(next)}`,
    // 2026-12-14 Figma (17b): with the GMX numbers, no globe
    picture: withStats
      ? undefined
      : {
          kind: "globe",
          classes: ASSET_CLASSES.map((label) => ({ label, isTraded: traded.includes(label) })),
          isCompact: withStats,
        },
    layout: "center",
  };
}

// Option B: no new card. The heatmap marks the busiest day and says what the market did
// short enough for one chip line on a 375 px phone
const BUSIEST_DAY_LINE = `Busiest day ${dayLabel(BUSIEST_DAY)}: ETH moved 9%`;
const SHORT_DAYS = (() => {
  const days: number[] = Array.from({ length: DAYS_IN_2026 }, (_, i) => (i > DATA_DAY_INDEX ? -1 : 0));
  days[118] = 1;
  days[119] = 2;
  days[301] = 1;
  return days;
})();

export function countActiveDays(days: number[]) {
  return days.filter((d) => d > 0).length;
}

export function countTrades(days: number[]) {
  return days.reduce((sum, d) => sum + Math.max(0, d), 0);
}

export function longestStreak(days: number[]) {
  let best = 0;
  let run = 0;
  for (const d of days) {
    run = d > 0 ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

// Where the longest streak starts (day of the year) and how long it is
export function longestStreakRange(days: number[]) {
  let best = { start: 0, length: 0 };
  let runStart = 0;
  days.forEach((trades, i) => {
    if (trades <= 0) {
      runStart = i + 1;
      return;
    }
    if (i - runStart + 1 > best.length) best = { start: runStart, length: i - runStart + 1 };
  });
  return best;
}

// ---------- Trader types and market tribes ----------
// 2026-12-15 Figma (14 answers): one short proof line each, shown in a chip under the type (Tourist keeps its two
// sentences as a plain line: too long for a chip)
export const TRADER_TYPES: { name: string; glyph: GlyphName; line: string; isLongLine?: boolean }[] = [
  { name: "Whale", glyph: "whale", line: "Your average position was $480K" },
  { name: "Sniper", glyph: "sniper", line: "71% of your trades closed in profit" },
  { name: "Scalper", glyph: "scalper", line: "Your typical position lasted 14 minutes" },
  { name: "Diamond Hands", glyph: "diamond", line: "Your typical position stayed open 23 days" },
  // at night in the trader's own time zone (see DATA_NOTE)
  { name: "Night Owl", glyph: "moon", line: "62% of your trades were at night" },
  { name: "Contrarian", glyph: "contrarian", line: "68% of your volume bucked the crowd" },
  { name: "Explorer", glyph: "flag", line: "You traded 23 markets, from BTC to gold" },
  { name: "Phoenix", glyph: "flame", line: "Down in May. Up by December." },
  {
    name: "Tourist",
    glyph: "camera",
    line: "You came, you looked around.\n2027 is the year to stay.",
    isLongLine: true,
  },
];

// Market tribes (card list, card 16: shown when a tribe's rule is met).
// PM feedback 2 point 3: a Maxi needs 60%+ of volume in that one coin (the PM said 60–70%; the card list's limits are first
// proposals, tuned on real data). The other tribes keep 30%+ of volume in their group. If several rules are met, the
// tribe with the biggest share wins, like trader types (a design call).
// PM feedback 3 point 4: the top market is the proof line on the reveal, so it needs no card of its own.
// Blue Chipper (isNew, option A of this fix): BTC and ETH together 60%+ with no coin at 60%, the most common GMX mix.
// Without it (option B) that trader meets no rule and gets no tribe card.
export type MarketTribe = { name: string; symbols: string[]; line: string; topMarket: string; isNew?: boolean };
export const MARKET_TRIBES: MarketTribe[] = [
  // 2026-12-15 Figma (16): a line that names the top market is the chip itself, with no second "top market" chip.
  // 2026-12-15 design review (picked A): chip lines short enough for one line on a 375 px phone (297 px of text)
  { name: "ETH Maxi", symbols: ["ETH"], line: "72% of your volume was on ETH/USD", topMarket: "ETH/USD" },
  { name: "BTC Maxi", symbols: ["BTC"], line: "64% of your volume was on BTC/USD", topMarket: "BTC/USD" },
  {
    name: "Blue Chipper",
    symbols: ["BTC", "ETH"],
    // "BTC and ETH" stays on one line
    line: "81% of your volume was BTC\u00A0and\u00A0ETH",
    topMarket: "ETH/USD",
    isNew: true,
  },
  {
    name: "Alt Hunter",
    symbols: ["SOL", "ARB", "WIF"],
    line: "41% of your volume was on altcoins",
    topMarket: "SOL/USD",
  },
  {
    name: "Meme Lord",
    symbols: ["DOGE", "PEPE", "BONK"],
    line: "35% of your volume was on memecoins",
    topMarket: "DOGE/USD",
  },
  {
    name: "Gold Bug",
    symbols: ["GOLD"],
    line: "38% of your volume was on GOLD/USD",
    topMarket: "GOLD/USD",
  },
  {
    name: "RWA Explorer",
    symbols: ["SPY", "GOLD"],
    line: "44% of your volume was on GMX's stocks",
    topMarket: "SPY/USD",
  },
];

function tribeReveal(name: string, line?: string): Reveal {
  const tribe = MARKET_TRIBES.find((t) => t.name === name)!;
  const shown = line ?? tribe.line;
  return {
    value: tribe.name,
    valueSize: "medium",
    // 2026-12-15 Figma (16, every tribe): the tribe's line is the chip, with no line over it and no "top market" chip
    line: "",
    comparison: shown,
    // 2026-12-14 design review (A · only my tribe): only your tribe's coins, not all the tiles
    picture: { kind: "tribe", symbols: tribe.symbols },
    layout: "pictureFirst",
    isTagless: true,
  };
}

// Tester: the tribe the made-up trader lands in; the guess shows it plus the next three by share
const TRIBE_CASES: Record<TribeCase, { answer: string; options: string[] }> = {
  gold: { answer: "Gold Bug", options: ["BTC Maxi", "ETH Maxi", "Meme Lord", "Gold Bug"] },
  ethMaxi: { answer: "ETH Maxi", options: ["BTC Maxi", "ETH Maxi", "Alt Hunter", "Meme Lord"] },
  mix: { answer: "Blue Chipper", options: ["ETH Maxi", "BTC Maxi", "Blue Chipper", "Alt Hunter"] },
};

// 2026-12-14 Figma (14 answers)
// 2026-12-15 Figma (14 wrong pick): "Almost!" / "Your trades point to:"
const TYPE_RESULTS: ResultCopy = {
  right: "Yes indeed!",
  wrong: "Almost!\nYour trades point to:",
};

// 2026-12-14 Figma (16 answers)
const TRIBE_RESULTS: ResultCopy = {
  right: "Exactly right!",
  wrong: "Not this time.\nYou picked {guess}.",
};

// the trader type's proof: a chip, or a plain line when it is too long for one (Tourist)
const traderProof = (name: string): Pick<Reveal, "line" | "comparison"> => {
  const type = TRADER_TYPES.find((t) => t.name === name)!;
  return type.isLongLine ? { line: type.line } : { line: "", comparison: type.line };
};
const tribeLine = (name: string) => MARKET_TRIBES.find((t) => t.name === name)!.line;

function typeOption(name: string): GuessOption {
  const type = TRADER_TYPES.find((t) => t.name === name)!;
  return { id: type.name, label: type.name, visual: { type: "glyph", glyph: type.glyph } };
}

// 2026-12-14 design review: "randomly images with contrast colour, avoid all blue icons at once". Five of the nine
// trader icons are blue, so the three wrong options are picked at random each time the story is built, with at most two
// blue icons in the four; the rest come from the warm and green ones. The order is shuffled too. Still shots keep the
// fixed pick, so captures stay the same.
const BLUE_TYPES = ["Whale", "Sniper", "Diamond Hands", "Night Owl", "Explorer"];
const BRIGHT_TYPES = ["Scalper", "Phoenix", "Contrarian", "Tourist"];

function shuffled<T>(list: T[]) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function typeOptions(answer: string, fixed: string[]): GuessOption[] {
  if (isStillShot) return fixed.map(typeOption);
  const blueSlots = 2 - (BLUE_TYPES.includes(answer) ? 1 : 0);
  const blues = Math.floor(Math.random() * (blueSlots + 1));
  const others = [
    ...shuffled(BLUE_TYPES.filter((name) => name !== answer)).slice(0, blues),
    ...shuffled(BRIGHT_TYPES.filter((name) => name !== answer)).slice(0, 3 - blues),
  ];
  return shuffled([answer, ...others]).map(typeOption);
}

function tribeOption(name: string): GuessOption {
  const tribe = MARKET_TRIBES.find((t) => t.name === name)!;
  return { id: tribe.name, label: tribe.name, visual: { type: "tokens", symbols: tribe.symbols } };
}

// ---------- Guess plan (card list): at most 5 guesses per story, never more than 2 in a row ----------
// Picked by fun; every other guess card shows its plain version
// 2026-12-14 design review ("swap them"): the tribe (16) is asked before the trading age (15). The card list's goal
// names trader type, win rate and tribe as the guesses; 14, 15 and 16 in a row would break the 2-in-a-row rule, so
// the trading age shows its answer only whenever the tribe is asked.
const GUESS_PRIORITY = [14, 16, 2, 5, 6, 15, 9, 7];
export const MAX_GUESSES = 5;
const MAX_GUESSES_IN_A_ROW = 2;

function longestGuessRun(order: number[], guesses: Set<number>) {
  let best = 0;
  let run = 0;
  for (const no of order) {
    run = guesses.has(no) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

function getGuessCardNumbers(mode: GuessMode, order: number[], available: number[]) {
  if (mode === "plain") return new Set<number>();
  if (mode === "all") return new Set(available);
  const picked = new Set<number>();
  for (const no of GUESS_PRIORITY) {
    if (picked.size === MAX_GUESSES) break;
    if (!available.includes(no)) continue;
    picked.add(no);
    if (longestGuessRun(order, picked) > MAX_GUESSES_IN_A_ROW) picked.delete(no);
  }
  return picked;
}

// ---------- The story: cards 1–17 from the card list plus the closing card ----------
type CardDraft = Omit<GuessCard, "isPlain"> | Exclude<StoryCard, GuessCard>;

const ALL_TRADERS = 68_412;

const TOOL_OPTIONS: GuessOption[] = [
  { id: "stop-loss", label: "Stop-loss" },
  { id: "take-profit", label: "Take-profit" },
  { id: "limit", label: "Limit order" },
  { id: "twap", label: "TWAP" },
];

// Share images (design review, 2026-12-10): a playful, more abstract headline instead of the card's name or the guess result,
// e.g. "Nice! You nailed it · 250 Days" or "It was chilly for you · 5 Days". Each line covers a range of the trader's
// own number, from the top down; the first range the number reaches wins. 16 Market tribe has none: its tribe tiles
// already say it, and a headline would push the share image's footer off (a design call).
function byRange(value: number, ranges: [number, string][]) {
  return (ranges.find(([from]) => value >= from) ?? ranges[ranges.length - 1])[1];
}

export const shareLeads = {
  days: (days: number) =>
    byRange(days, [
      [250, "Nice! You nailed it"],
      [150, "Here most days"],
      [80, "You kept coming back"],
      [20, "In and out, on your terms"],
      [0, "It was chilly for you"],
    ]),
  winRate: (pct: number) =>
    byRange(pct, [
      [70, "Green, green, green"],
      [55, "More green than red"],
      [45, "Right down the middle"],
      [0, "Tough year, still here"],
    ]),
  longShare: (pctLong: number) =>
    byRange(pctLong, [
      [65, "Bullish all year"],
      [50, "Leaning bull"],
      [35, "Leaning bear"],
      [0, "Bear season, every season"],
    ]),
  // 2026-12-15 design review: no share image when funding cost you ("we don't need this share card"), so only the
  // "paid you" headline is left; a funding cost shows on the 07 card but isn't offered as a share image
  funding: () => "Funding paid off",
  tool: (toolId: string) =>
    ({
      "stop-loss": "Safety first",
      "take-profit": "Always cash out",
      limit: "Patience pays",
      twap: "Slow and steady",
    })[toolId] ?? "Your go-to tool",
  age: (years: number) =>
    byRange(years, [
      [60, "Old soul, steady hands"],
      [40, "Seasoned and steady"],
      [25, "Young and bold"],
      [0, "Pure youthful energy"],
    ]),
};

function fullStory(): CardDraft[] {
  const volume = 1_240_000;
  const trades = countTrades(FULL_DAYS);
  const activeDays = countActiveDays(FULL_DAYS);
  const streak = longestStreak(FULL_DAYS);
  const tradesPerDay = Number((trades / (DATA_DAY_INDEX + 1)).toFixed(1));

  return [
    {
      id: "volume",
      no: 1,
      kind: "show",
      tag: "Volume and trades",
      // Figma design, 2026-12-10: a lead instead of the tag, no month chart (the month chart code was removed 2026-12-14)
      // 2026-12-14 Figma: "Let's start big:" as the lead, "You traded" as a small line under it
      lead: "Let's start big:",
      subLead: "You traded",
      value: formatUsdShort(volume),
      usd: true,
      // 2026-12-14 Figma: "about one a day" (small counts in words)
      line: `${formatCount(trades)} trades, about ${countWord(tradesPerDay)} a day`,
      comparison: "More volume than 98% of GMX traders",
      sameAsRank: "volume",
      layout: "valueFirst",
    },
    {
      id: "days",
      no: 2,
      kind: "guess",
      guessKind: "slider",
      tag: "Days active",
      // 2026-12-14 Figma (02 guess)
      // "in 2026?" stays together, as it breaks in Figma
      question: "Guess how many days you showed up to trade in\u00A02026?",
      unit: "days",
      min: 0,
      max: DATA_DAY_INDEX + 1,
      answerNumber: activeDays,
      // 2026-12-15 Figma (02 answers): the comparison is a chip now; it stays on even when card 12 shows the days rank
      // (it was always shown as the line before), so no sameAsRank here
      // 2026-12-14 Figma (02 answers): only the exact day count is "Spot on"; 118 for 121 is "So close!"
      results: {
        right: "Spot on.\nYou know your year.",
        close: "So close!\nYou said {guess}.",
        far: "You said {guess}.\nNot quite that often.",
      },
      // Figma design, 2026-12-10: "121 Days", no ruler picture
      // 2026-12-15 Figma (02 answers): the comparison moved from the line into a chip under the number
      reveal: {
        value: `${activeDays} Days`,
        line: "",
        comparison: "More days than 89% of GMX traders",
        shareLead: shareLeads.days(activeDays),
        layout: "valueFirst",
      },
    },
    {
      id: "heatmap",
      no: 3,
      kind: "heatmap",
      tag: "Trading heatmap",
      value: `${activeDays} squares lit`,
      // 2026-12-14 Figma (03)
      line: "Every lit square is a day you traded",
      days: FULL_DAYS,
    },
    {
      id: "streak",
      no: 4,
      kind: "show",
      // Figma design, 2026-12-10: fire in the tag, "8 Days", no comparison chip
      tag: "🔥 Longest streak",
      // 2026-12-15 Figma (04): "8 days" in lower case
      value: `${streak} days`,
      countUp: true,
      line: "In a row, no days off",
      sameAsRank: "streak",
      // Figma design, 2026-12-10 (later): no streak strip, just the tag, the number and the line
      layout: "valueFirst",
    },
    {
      id: "win-rate",
      no: 5,
      kind: "guess",
      guessKind: "range",
      tag: "Win rate",
      // 2026-12-14 design review (Figma 05 Win rate, "the whole win rate block changed"): asked as wins out of
      // every 10 trades, tiles 4 / 5 / 6 / 7+ (was 40–50%, 50–60%, 60–70%, 70% or more), the answer is the number
      // 2026-12-15 design review: the line breaks after "trades,"
      question: "Out of every 10 trades,\nhow many closed in profit?",
      // 2026-12-15 design review (picked A): 26 px, so "how many closed in profit?" stays on one line (30 px wraps it)
      isQuestionCompact: true,
      options: [
        { id: "4", label: "4" },
        { id: "5", label: "5" },
        { id: "6", label: "6" },
        // 2026-12-15 Figma (05 far answer): "You picked 7+" (was "7 or more")
        { id: "7", label: "7+" },
      ],
      answerId: "5",
      hint: "Be honest. Only you see your guess.",
      // 2026-12-14 Figma (05 answers)
      results: {
        right: "That's right!",
        close: "Close!\nYou picked {guess}.",
        // 2026-12-15 Figma (05 far answer): breaks after the first sentence
        // copy check 2026-12-16: two sentences keep their periods, like "Close!\nYou picked 4."
        farAbove: "A little optimistic.\nYou picked {guess}.",
      },
      reveal: {
        // 58% of trades closed in profit = 5 out of every 10
        value: "5",
        shareLead: shareLeads.winRate(58),
        // Figma design, 2026-12-10: no square picture and no line, the comparison chip right under the number
        line: "",
        comparison: "That beats 64% of GMX traders",
        layout: "valueFirst",
      },
    },
    {
      id: "long-short",
      no: 6,
      kind: "guess",
      guessKind: "thisOrThat",
      tag: "Long vs short",
      question: "Bull or bear?",
      // 2026-12-14 Figma (06 Long vs short guess): a line that says what the question means
      subtitle: "Which side did you take more often?",
      options: [
        { id: "bull", label: "Bull", visual: { type: "image", src: bullPicture } },
        { id: "bear", label: "Bear", visual: { type: "image", src: bearPicture } },
      ],
      answerId: "bull",
      // 2026-12-14 Figma (06 answers)
      // 2026-12-15 design review (Figma 06 answer): the wrong line breaks after the comma
      results: {
        right: { bull: "Spot on.\nYou're a bull at heart.", bear: "Exactly right!\nEmbrace that bear." },
        wrong: "You picked {guess},\nbut your trades say {answer}:",
      },
      reveal: {
        value: "68% long",
        shareLead: shareLeads.longShare(68),
        line: "A bull at heart",
        isLinePlainOnly: true,
        icon: { type: "image", src: bullPicture },
        picture: { kind: "split", leftPct: 68, leftLabel: "Long 68%", rightLabel: "Short 32%" },
        layout: "valueFirst",
      },
    },
    {
      id: "funding",
      no: 7,
      kind: "guess",
      guessKind: "thisOrThat",
      tag: "Funding",
      // 2026-12-15 Figma (07): the questions and leads break as drawn
      question: "Did funding pay you\nor cost you?",
      options: [
        { id: "paid", label: "Paid me" },
        { id: "cost", label: "Cost me" },
      ],
      answerId: "paid",
      reveal: {
        value: "+$640",
        shareLead: shareLeads.funding(),
        usd: true,
        isGain: true,
        // Figma design, 2026-12-10: the plain version asks the question as its title, no months chart
        // 2026-12-14 Figma (07 Funding)
        lead: "Did funding pay you\nto hold?",
        line: "earned by being on the less crowded side.",
        layout: "valueFirst",
      },
    },
    {
      id: "balancer",
      no: 8,
      kind: "show",
      tag: "Market balancer",
      // Figma design, 2026-12-10: no seesaw picture and no chip
      // 2026-12-15 Figma (08): the count is the lead, then "+$90" with a Title 20 line 12 px under it
      isTagless: true,
      lead: "37 times you took the side the market needed.",
      value: `+${formatUsdShort(90)}`,
      usd: true,
      isGain: true,
      valueSize: "medium",
      line: "is how much GMX paid you for balancing the pools.",
      isLineTitle: true,
      layout: "valueFirst",
    },
    {
      id: "toolkit",
      no: 9,
      kind: "guess",
      guessKind: "oneOfFour",
      tag: "Toolkit",
      // 2026-12-14 Figma (09 guess + answers)
      question: "Which tool\ndid you reach for most?",
      options: TOOL_OPTIONS,
      answerId: "stop-loss",
      results: {
        right: "Correct!",
        // 2026-12-15 Figma (09 wrong pick)
        wrong: "Not quite.\nYour go-to tool was:",
      },
      reveal: {
        value: "Stop-loss",
        shareLead: shareLeads.tool("stop-loss"),
        valueSize: "medium",
        // 2026-12-15 Figma (09 answers): the share is the chip; the second chip (other tools) is gone
        line: "",
        comparison: "On 72% of your trades",
        // PM, 2026-12-11: the trader picks a tool, the answer gives the numbers (option A, picked in design review).
        // The answer looks like every other answer card and never repeats the question: no tiles, no "?"
        lead: "Your go-to tool",
        layout: "valueFirst",
      },
    },
    {
      id: "referral",
      no: 10,
      kind: "show",
      tag: "Referral savings",
      // Figma design, 2026-12-10: "+$210" in gain green, no tag and no jar picture
      value: `+${formatUsdShort(210)}`,
      usd: true,
      isGain: true,
      isTagless: true,
      // 2026-12-14 Figma (10): a lead names the card, no line; the note is a tip over "Share my code"
      lead: "Your referral code\nsaved you:",
      line: "",
      action: "shareCode",
      layout: "valueFirst",
    },
    {
      id: "rank-volume",
      no: 11,
      kind: "rank",
      rankOf: "volume",
      tag: "Rank by volume",
      rank: 1284,
      outOf: ALL_TRADERS,
      // Figma design, 2026-12-10: "Top 2%" as the big number, the ladder under the line
      // 2026-12-14 Figma (11): the line says the rank in words, "1 in 50" from the same Top 2%; it breaks after
      // "traders" (2026-12-15 Figma)
      line: `Only 1 in ${Math.round(100 / Math.ceil((1284 / ALL_TRADERS) * 100))} GMX traders\ndid more volume than you`,
      comparison: "Top 2%",
    },
    // 12 Rank by days active: taken out of the story (2026-12-15 Figma: the frame is faded out)
    {
      id: "share",
      no: 13,
      kind: "show",
      tag: "Share of GMX",
      // Figma design, 2026-12-10: the grid, then one sentence around the number, no caption
      // 2026-12-14 Figma (13)
      lead: "March was your month",
      leadSize: "small",
      isLeadSoft: true,
      value: "0.8%",
      line: "of all GMX volume\nwas yours!",
      isLineBig: true,
      picture: { kind: "share", squares: 8, label: "You · 0.8%" },
      layout: "pictureFirst",
    },
    {
      id: "type",
      no: 14,
      kind: "guess",
      guessKind: "oneOfFour",
      tag: "Trader type",
      // 2026-12-14 Figma (14)
      question: "What kind of trader\nwere you in 2026?",
      results: TYPE_RESULTS,
      options: typeOptions("Night Owl", ["Scalper", "Night Owl", "Phoenix", "Contrarian"]),
      answerId: "Night Owl",
      reveal: {
        value: "Night Owl",
        valueSize: "medium",
        // no share headline and no tag: the type's name and picture say it, like 16 Market tribe (design review, 2026-12-15)
        isTagless: true,
        // 2026-12-15 Figma (14 answers): the proof line is the chip (the "Only 7% … Night Owls" chip is gone)
        ...traderProof("Night Owl"),
        visual: { type: "glyph", glyph: "moon" },
        layout: "center",
      },
    },
    {
      id: "age",
      no: 15,
      kind: "guess",
      guessKind: "slider",
      tag: "Trading age",
      // 2026-12-14 Figma (15); a guess above the answer gets its own line (design review kept "a lot younger")
      question: "If your trading style had an age, what would it be?",
      results: {
        right: "Exactly right!",
        close: "Close! You said {guess}.",
        // 2026-12-15 Figma (15 far answer): no "You said …" part
        farBelow: "Your trades are a lot more grown-up:",
        farAbove: "Your trades are a lot younger:",
      },
      unit: "years",
      min: 18,
      max: 99,
      answerNumber: 62,
      reveal: {
        value: "62",
        shareLead: shareLeads.age(62),
        // 2026-12-15 Figma (15 answers): the line is a tag under the number
        line: "",
        comparison: "You trade like a pension fund",
        isComparisonTag: true,
        // 2026-12-10 Figma design: no ruler under the answer
        layout: "valueFirst",
      },
    },
    {
      id: "tribe",
      no: 16,
      kind: "guess",
      guessKind: "oneOfFour",
      tag: "Market tribe",
      // 2026-12-15 Figma (16 guess)
      question: "What's your trading tribe?",
      results: TRIBE_RESULTS,
      options: [tribeOption("BTC Maxi"), tribeOption("ETH Maxi"), tribeOption("Meme Lord"), tribeOption("Gold Bug")],
      answerId: "Gold Bug",
      reveal: {
        value: "Gold Bug",
        valueSize: "medium",
        // 2026-12-15 Figma (16 answer): the line names the market, so it is the chip
        line: "",
        comparison: tribeLine("Gold Bug"),
        picture: { kind: "tribe", symbols: ["GOLD"] },
        layout: "pictureFirst",
        isTagless: true,
      },
    },
    { id: "wish", no: 17, kind: "wish", tag: "Wish for 2027" },
    {
      id: "closing",
      no: 19,
      kind: "closing",
      tag: "My 2026 on GMX",
      typeName: "Night Owl",
      glyph: "moon",
      // 2026-12-15 Figma (Closing): the big trader picture, the type, how rare it is, then two tiles (no volume rank)
      typeNote: "only 7% of GMX traders",
      stats: [
        { label: "Volume", value: formatUsdShort(volume), usd: true },
        { label: "Trades", value: formatCount(trades) },
      ],
    },
  ];
}

// A trader who qualifies for only a few cards (card list "Shown when")
function shortStory(): CardDraft[] {
  const volume = 2_400;
  const activeDays = countActiveDays(SHORT_DAYS);
  const trades = countTrades(SHORT_DAYS);
  return [
    {
      id: "volume",
      no: 1,
      kind: "show",
      tag: "Volume and trades",
      // same as the full story's card 1 (Figma design, 2026-12-10); the line no longer repeats "traded"
      lead: "You traded",
      value: formatUsdShort(volume),
      usd: true,
      // the trades line shows from 10 trades
      line: "On GMX in 2026",
      layout: "valueFirst",
    },
    {
      id: "heatmap",
      no: 3,
      kind: "heatmap",
      tag: "Trading heatmap",
      value: `${activeDays} squares lit`,
      line: "Every lit square is a day you traded",
      days: SHORT_DAYS,
    },
    {
      id: "type",
      no: 14,
      kind: "guess",
      guessKind: "oneOfFour",
      tag: "Trader type",
      // 2026-12-14 Figma (14)
      question: "What kind of trader\nwere you in 2026?",
      results: TYPE_RESULTS,
      options: typeOptions("Tourist", ["Tourist", "Sniper", "Phoenix", "Night Owl"]),
      answerId: "Tourist",
      reveal: {
        value: "Tourist",
        // no share headline and no tag: the type's name and picture say it, like 16 Market tribe (design review, 2026-12-15)
        isTagless: true,
        valueSize: "medium",
        // 2026-12-15 Figma (14 Tourist): its two sentences as a plain line, no chip
        ...traderProof("Tourist"),
        visual: { type: "glyph", glyph: "camera" },
        layout: "center",
      },
    },
    {
      id: "tribe",
      no: 16,
      kind: "guess",
      guessKind: "oneOfFour",
      isObvious: true,
      tag: "Market tribe",
      // 2026-12-15 Figma (16 guess)
      question: "What's your trading tribe?",
      results: TRIBE_RESULTS,
      options: [tribeOption("BTC Maxi"), tribeOption("ETH Maxi"), tribeOption("Meme Lord"), tribeOption("Gold Bug")],
      answerId: "ETH Maxi",
      reveal: {
        value: "ETH Maxi",
        valueSize: "medium",
        line: "All of your volume was on Ethereum",
        picture: { kind: "tribe", symbols: ["ETH"] },
        layout: "pictureFirst",
      },
    },
    { id: "wish", no: 17, kind: "wish", tag: "Wish for 2027" },
    {
      id: "closing",
      no: 19,
      kind: "closing",
      tag: "My 2026 on GMX",
      typeName: "Tourist",
      glyph: "camera",
      stats: [
        { label: "Volume", value: formatUsdShort(volume), usd: true },
        { label: "Trades", value: formatCount(trades) },
        { label: "Days active", value: formatCount(activeDays) },
      ],
    },
  ];
}

const COMPARISON_CARDS = new Set([1, 2, 4, 5]);

// 2026-12-16 PM feedback 6.1: the "Create your code" box comes filled in with a code made from the trader's type
// (Night Owl → NIGHTOWL), so one tap makes them a referrer. Dev note: check it's free (the app's code-taken check) and
// add a number when it isn't (NIGHTOWL7).
export function suggestReferralCode(cards: StoryCard[]) {
  const closing = cards.find((card) => card.kind === "closing");
  const name = closing?.kind === "closing" ? closing.typeName : "";
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "")
    .slice(0, 20);
}

// 2026-12-16 PM feedback 6.5: the X / Telegram post comes written, with who the trader is: their type and, when it's a
// brag, their volume rank ("Top 2%"). design call: the rank goes in only for the top 10%
export type PostFacts = { typeName?: string; volumeTop?: number };

export function getPostFacts(cards: StoryCard[]): PostFacts {
  const closing = cards.find((card) => card.kind === "closing");
  const rank = cards.find((card): card is RankCard => card.kind === "rank" && card.rankOf === "volume");
  const top = Number(rank?.comparison.match(/^Top (\d+)%$/)?.[1]);
  return {
    typeName: closing?.kind === "closing" ? closing.typeName : undefined,
    volumeTop: top > 0 && top <= 10 ? top : undefined,
  };
}

export function buildStory(
  settings: Pick<TesterSettings, "guesses" | "comparisons" | "dare" | "tribeCase" | "mixTribe" | "bigWin" | "endCard">,
  data: DataMode
): StoryCard[] {
  const withBlueChipper = settings.mixTribe === "blueChip";
  const drafts = (data === "short" ? shortStory() : fullStory()).flatMap((draft): CardDraft[] => {
    if (data === "full" && settings.bigWin === "card" && draft.id === "win-rate") return [draft, BIG_WIN_CARD];
    if (data === "full" && settings.bigWin === "heatmap" && draft.kind === "heatmap") {
      return [{ ...draft, highlight: BUSIEST_DAY, comparison: BUSIEST_DAY_LINE }];
    }
    // the example trader traded crypto and gold (Gold Bug); the short story's trader only ETH
    if (settings.endCard !== "off" && draft.kind === "closing") {
      return [endCard(data === "short" ? ["Crypto"] : ["Crypto", "Metals"], settings.endCard), draft];
    }
    if (draft.kind !== "guess" || draft.id !== "tribe") return [draft];
    if (data === "short") {
      return [{ ...draft, reveal: tribeReveal("ETH Maxi", "All of your volume was ETH") }];
    }
    // option B: a BTC + ETH mix with no coin at 60% meets no tribe rule, so the card is left out
    if (settings.tribeCase === "mix" && !withBlueChipper) return [];
    const tribeCase = TRIBE_CASES[settings.tribeCase];
    return [
      {
        ...draft,
        // a real choice of 4 tribes, so it can be asked (only the ETH-only short story is obvious)
        isObvious: false,
        options: tribeCase.options.map(tribeOption),
        answerId: tribeCase.answer,
        reveal: tribeReveal(tribeCase.answer),
      },
    ];
  });
  const guessNumbers = getGuessCardNumbers(
    settings.guesses,
    drafts.map((c) => c.no),
    drafts.flatMap((c) => (c.kind === "guess" && !c.isObvious ? [c.no] : []))
  );
  // Each comparison appears once: a line that repeats the rank on card 11 or 12 is left off (card list)
  const shownRanks = new Set(drafts.flatMap((c) => (c.kind === "rank" ? [c.rankOf] : [])));

  const story: StoryCard[] = drafts.map((draft) => {
    const repeatsRank = draft.sameAsRank !== undefined && shownRanks.has(draft.sameAsRank);
    const withoutComparison = COMPARISON_CARDS.has(draft.no) && (!settings.comparisons || repeatsRank);
    if (draft.kind === "guess") {
      const reveal = withoutComparison ? { ...draft.reveal, comparison: undefined } : draft.reveal;
      return { ...draft, reveal, isPlain: !guessNumbers.has(draft.no) };
    }
    if (withoutComparison && draft.kind === "show") {
      return { ...draft, comparison: undefined };
    }
    return draft;
  });

  // option B: "Know thyself" score card right before the closing card, when the story had real guesses
  if (settings.dare === "card" && guessNumbers.size > 0) {
    const closingIndex = story.findIndex((c) => c.kind === "closing");
    story.splice(closingIndex, 0, { id: "score", no: 20, kind: "score", tag: "Know thyself" });
  }
  return story;
}

// ---------- Backgrounds ----------
// Look A (new GMX blue) for the way in and the closing card. The cards between rotate through variations
// of the approved BG builder looks. Picked so the text area stays dark blue all through the loop, as on look A
// (Mint and Soft can't go that dark, so they're left out). The first card starts on a different one than the
// intro, so the switch shows right after Start.
// night (default, 2026-12-10 evening): the designer's BG builder setting for the way in and the closing, and on the cards
// six variations of it with their own pixels and sizes, all dark in the middle (storyBg.ts NIGHT_LOOKS)
export const STORY_BG: CardBg = { look: "announcement", seed: 59, shade: -8, night: { look: 0, seed: 601838 } };
const CARD_BGS: CardBg[] = [
  { look: "cobalt", seed: 42, shade: -12, night: { look: 1, seed: 42 } },
  { look: "announcement", seed: 32, shade: -16, night: { look: 2, seed: 32 } },
  { look: "cobalt", seed: 58, shade: -12, night: { look: 3, seed: 58 } },
  { look: "cobalt", seed: 2, shade: -16, night: { look: 4, seed: 2 } },
  { look: "cobalt", seed: 59, shade: -16, night: { look: 5, seed: 59 } },
  { look: "announcement", seed: 59, shade: -8, night: { look: 6, seed: 601838 } },
];

export function getCardBg(cards: StoryCard[], index: number): CardBg {
  const card = cards[index];
  if (!card || card.kind === "closing") return STORY_BG;
  return CARD_BGS[index % CARD_BGS.length];
}

export function getStoryTitle(card: StoryCard) {
  if (card.kind === "score") return "Guess score";
  if (card.no > 20) return `${card.tag} (new idea)`;
  return card.no === 19 ? "Closing" : `Card ${card.no}`;
}

export { formatShort };
