// Prototype of GMX Wrapped 2026 for design review only (never merged).
import { useSyncExternalStore } from "react";

import type { CentreShade } from "./StoryBackground";
import type { BgStyle, BgTone } from "./storyBg";

// desktop and tablet: how the card stands off the blurred backdrop (design review 2026-12-11: "the card blends
// with the background"): A a thin light edge, B a soft blue glow around the card, C (2026-12-14 design review: "like
// a voice AI interface, a wave, the gradient changes colours, outside the card, slower") a slow glow in GMX colours
// that travels around the card's edge
export type CardEdge = "line" | "glow" | "beam";

export type WalletMode = "connected" | "disconnected";
export type DataMode = "full" | "short" | "none" | "loading" | "error";
export type GuessMode = "max5" | "plain" | "all";
export type EntryMode = "a" | "b";
// 2026-12-16 design review: menu item A · gift + star (as before), B · Shine (wallet pill look, pixel wave in,
// then a small pixel trail of light sweeps its ring)
export type MenuItemLook = "star" | "glow";
// Fix 5 (PM feedback 1, point 4): how the share window picks the tall or the wide image
export type ShareChooser = "tabs" | "both";
// 2026-12-15 team decision: two share formats, Story (9:16) and Square (1:1); the wide Post is gone.
// 2026-12-16 design review: the Square is wide now (1.91:1): posted on X, its link preview cut the square to a wide strip
export type ShareFormat = "story" | "wide";
// Fix 5, decision 2: the wide image follows each card's story layout (A) or keeps one split on every card (B)
export type WideLayout = "story" | "split";
// Fix 5, decision 3 + PM feedback 3 point 7: the guess score and the dare sit on the closing card (A) or get their own card (B)
export type DareMode = "closing" | "card";
// PM feedback 5 point 4: whose referral code the share uses, like the live position share (Tester only):
// own = the trader's own code, used = the code they joined with, none = no code (the share window offers to make one)
export type ReferralCase = "own" | "used" | "none";
// PM feedback 2 point 3 + PM feedback 3 point 4: which tribe the made-up trader lands in (Tester only)
export type TribeCase = "gold" | "ethMaxi" | "mix";
// A trader whose volume is mostly BTC and ETH, with no coin at 60%+: a 7th tribe, "Blue Chipper" (A), or no tribe card (B)
export type MixTribe = "blueChip" | "skip";
// PM feedback 3 point 2 (new card idea): the biggest win and what the market did that day.
// A · its own card after the win rate; B · no new card, the heatmap marks the busiest day instead
export type BigWin = "off" | "card" | "heatmap";
// PM feedback 2 point 4 + PM feedback 3 point 5 (new card idea): one ending card, "GMX in 2026 · Leverage the World"
// A · GMX stats: a row of GMX-wide numbers (the ask: "stats about GMX in general"). B · Lighter: one GMX number in the line
export type EndCard = "off" | "stats" | "light";

export type TesterSettings = {
  wallet: WalletMode;
  data: DataMode;
  guesses: GuessMode;
  comparisons: boolean;
  entry: EntryMode;
  menuItem: MenuItemLook;
  shareChooser: ShareChooser;
  wideLayout: WideLayout;
  dare: DareMode;
  referral: ReferralCase;
  tribeCase: TribeCase;
  mixTribe: MixTribe;
  bigWin: BigWin;
  endCard: EndCard;
  bgTone: BgTone;
  bgStyle: BgStyle;
  cardEdge: CardEdge;
  // 2026-12-10 design review: "more darker color in the center bg where I have content" (Figma swatch #050B2E)
  centreShade: CentreShade;
  centreDark: boolean;
  isPanelOpen: boolean;
};

export type OpenSource = "app" | "link";

type State = {
  settings: TesterSettings;
  isOpen: boolean;
  source: OpenSource;
  // The disconnected flow can connect inside the story (simulated); it resets when the story closes.
  isSessionConnected: boolean;
  wish: { text: string; date: string } | null;
  isEntryDismissed: boolean;
  // 2026-12-16 design review: the trader went through Wrapped (reached the closing card); the menu item turns plain
  isSeen: boolean;
  // a code made in the share window (simulated, no transaction); cleared when the Tester case changes
  createdReferralCode: string | null;
};

// Saved settings win over defaults, so the key changes when a pick becomes a default, to show it in browsers that
// saved the old key: v3 biggest win A + darker background A, v4 ending card A (all 2026-12-10)
const SETTINGS_KEY = "wrapped-tester-state-v4";
const WISH_KEY = "wrapped-tester-wish-v1";
const ENTRY_KEY = "wrapped-tester-entry-dismissed-v2";
const SEEN_KEY = "wrapped-tester-seen";

const DEFAULT_SETTINGS: TesterSettings = {
  wallet: "connected",
  data: "full",
  // 2026-12-14 design review: "Ask all 8" (was "max5", the card list's at most 5 guesses, never more than 2 in a row)
  guesses: "all",
  comparisons: true,
  entry: "b",
  // the newest option, so it shows first; A stays one tap away
  menuItem: "glow",
  shareChooser: "tabs",
  wideLayout: "story",
  dare: "closing",
  referral: "own",
  tribeCase: "gold",
  mixTribe: "blueChip",
  // 2026-12-14 design review: "remove this proposal" (05b Biggest win), off by default; the Tester switch stays
  bigWin: "off",
  endCard: "stats",
  bgTone: "night",
  // 2026-12-11 design review picked B · Experiment (sand, dots, soft folds)
  bgStyle: "experiment",
  // 2026-12-11 design review picked B · blue glow; 2026-12-14 asked for C · moving glow
  cardEdge: "beam",
  // 2026-12-10 later: design review removed the two blurred ovals in Figma ("remove it everywhere"); the Tester switch stays
  centreDark: false,
  // 2026-12-10 design review picked A: the palette navy centre (Deep Cobalt -> Midnight Ink)
  centreShade: "off",
  isPanelOpen: false,
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function readRaw<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

// 2026-12-10: the darkest background (C) became the default; switch saved settings to it once, later picks stay
const BG_C_KEY = "wrapped-tester-bg-c-v1";
function withDarkestBgOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(BG_C_KEY)) return settings;
    window.localStorage.setItem(BG_C_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, bgTone: "c" };
}

// same day, later: the darker centre (two blurred ovals) was removed; switch saved settings off once
const NO_CENTRE_KEY = "wrapped-tester-no-centre-v1";
function withoutCentreDarkOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(NO_CENTRE_KEY)) return settings;
    window.localStorage.setItem(NO_CENTRE_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, centreDark: false };
}

// then the palette navy centre (A) was picked; switch saved settings to it once
const SHADE_A_KEY = "wrapped-tester-centre-shade-a-v1";
function withCentreShadeOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(SHADE_A_KEY)) return settings;
    window.localStorage.setItem(SHADE_A_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, centreShade: "a" };
}

// 2026-12-10 evening: the designer's night background (obsidian to azure) became the default, and the centre shade was
// removed in Figma; switch saved settings to both once, later picks stay
const NIGHT_KEY = "wrapped-tester-bg-night-v1";
function withNightBgOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(NIGHT_KEY)) return settings;
    window.localStorage.setItem(NIGHT_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, bgTone: "night", centreShade: "off" };
}

// 2026-12-11: B · Experiment became the story background; switch saved settings once, later picks stay
const EXPERIMENT_KEY = "wrapped-tester-bg-experiment-v1";
function withExperimentBgOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(EXPERIMENT_KEY)) return settings;
    window.localStorage.setItem(EXPERIMENT_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, bgStyle: "experiment" };
}

// 2026-12-11: B · blue glow became the desktop card edge; switch saved settings once, later picks stay
const GLOW_KEY = "wrapped-tester-card-glow-v1";
function withCardGlowOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(GLOW_KEY)) return settings;
    window.localStorage.setItem(GLOW_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, cardEdge: "glow" };
}

// 2026-12-14: C · moving glow became the desktop card edge; switch saved settings once, later picks stay
const BEAM_KEY = "wrapped-tester-card-beam-v1";
function withCardBeamOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(BEAM_KEY)) return settings;
    window.localStorage.setItem(BEAM_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, cardEdge: "beam" };
}

// 2026-12-14: the Biggest win proposal was removed; switch saved settings off once, later picks stay
// 2026-12-14 "Ask all 8": saved settings switch to every guess asked, once (the Tester can still pick "Up to 5")
const ALL_GUESSES_KEY = "wrapped-tester-all-guesses-v1";
function withAllGuessesOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(ALL_GUESSES_KEY)) return settings;
    window.localStorage.setItem(ALL_GUESSES_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, guesses: "all" };
}

const BIG_WIN_OFF_KEY = "wrapped-tester-big-win-off-v1";
function withoutBigWinOnce(settings: TesterSettings): TesterSettings {
  try {
    if (window.localStorage.getItem(BIG_WIN_OFF_KEY)) return settings;
    window.localStorage.setItem(BIG_WIN_OFF_KEY, "1");
  } catch {
    return settings;
  }
  return { ...settings, bigWin: "off" };
}

function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

let state: State = {
  settings: withAllGuessesOnce(
    withoutBigWinOnce(
      withCardBeamOnce(
        withCardGlowOnce(
          withExperimentBgOnce(
            withNightBgOnce(
              withCentreShadeOnce(withoutCentreDarkOnce(withDarkestBgOnce(read(SETTINGS_KEY, DEFAULT_SETTINGS))))
            )
          )
        )
      )
    )
  ),
  isOpen: false,
  source: "app",
  isSessionConnected: false,
  wish: readRaw(WISH_KEY, null),
  isEntryDismissed: readRaw(ENTRY_KEY, false),
  isSeen: readRaw(SEEN_KEY, false),
  createdReferralCode: null,
};

const listeners = new Set<() => void>();

function setState(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useWrappedState() {
  return useSyncExternalStore(subscribe, () => state);
}

export const wrapped = {
  open(source: OpenSource = "app") {
    setState({ isOpen: true, source, isSessionConnected: state.settings.wallet === "connected" });
  },
  close() {
    setState({ isOpen: false, isSessionConnected: false });
  },
  connect() {
    setState({ isSessionConnected: true });
  },
  setSettings(next: Partial<TesterSettings>) {
    const settings = { ...state.settings, ...next };
    write(SETTINGS_KEY, settings);
    setState(next.referral ? { settings, createdReferralCode: null } : { settings });
  },
  createReferralCode(code: string) {
    setState({ createdReferralCode: code });
  },
  saveWish(text: string) {
    const wish = { text, date: "08 Dec 2026" };
    write(WISH_KEY, wish);
    setState({ wish });
  },
  resetWish() {
    write(WISH_KEY, null);
    setState({ wish: null });
  },
  dismissEntry() {
    write(ENTRY_KEY, true);
    setState({ isEntryDismissed: true });
  },
  resetEntry() {
    write(ENTRY_KEY, false);
    setState({ isEntryDismissed: false });
  },
  setSeen(isSeen: boolean) {
    if (state.isSeen === isSeen) return;
    write(SEEN_KEY, isSeen);
    setState({ isSeen });
  },
};
