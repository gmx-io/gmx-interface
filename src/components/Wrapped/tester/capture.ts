// Wrapped prototype (design review only): "shot mode" to open any screen straight from the URL.
// ?wshot=<screen>&wcard=<card id>&wstate=<state>&wnum=<number>|wopt=<option id>&wset=<settings json>&wfmt=<story|post>
// &wscore=<known>-<total> (an example guess score for the closing card, the score card and the shared page)
// &wans=<json> answers to the other guesses of the story, e.g. {"days":90,"win-rate":"6"} (number = slider,
// text = option id), so a reveal shot shows the line it gets in a full story (graded lines never repeat)
// opens the story right at that screen and holds it still.
import type { Answer } from "./contents";
import type { ShareFormat, TesterSettings } from "./store";

export type ShotScreen = "app" | "intro" | "loading" | "error" | "story" | "noTrades" | "shared";
// 2026-12-14: "picked" (tiles with the marks) is gone, a pick goes straight to the answer
export type ShotState = "question" | "reveal" | "typed" | "thanks" | "menu";

export type Shot = {
  screen: ShotScreen;
  cardId?: string;
  state?: ShotState;
  answer?: Answer;
  format?: ShareFormat;
  score?: { known: number; total: number };
  answers?: Record<string, Answer>;
  settings: Partial<TesterSettings>;
};

export const SHOT_WISH_TEXT = "More markets and lower fees on every network";
// the current progress segment is drawn 40% full in shots
export const SHOT_PROGRESS = 0.4;

const toAnswer = (value: number | string): Answer =>
  typeof value === "number" ? { kind: "number", value } : { kind: "option", id: value };

// "3-5" → 3 of 5; also read from a shared link's ?score=
export function parseScore(value: string | null) {
  const match = value?.match(/^(\d+)-(\d+)$/);
  if (!match) return undefined;
  const known = Number(match[1]);
  const total = Number(match[2]);
  return total > 0 && known <= total ? { known, total } : undefined;
}

function parseShot(): Shot | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const screen = params.get("wshot") as ShotScreen | null;
  if (!screen) return null;
  let settings: Partial<TesterSettings> = {};
  try {
    settings = JSON.parse(params.get("wset") ?? "{}");
  } catch {
    settings = {};
  }
  const num = params.get("wnum");
  const opt = params.get("wopt");
  const fmt = params.get("wfmt");
  const score = parseScore(params.get("wscore"));
  let answers: Record<string, Answer> | undefined;
  try {
    const raw = JSON.parse(params.get("wans") ?? "null") as Record<string, number | string> | null;
    answers = raw ? Object.fromEntries(Object.entries(raw).map(([id, value]) => [id, toAnswer(value)])) : undefined;
  } catch {
    answers = undefined;
  }
  const answer: Answer | undefined =
    num !== null ? { kind: "number", value: Number(num) } : opt !== null ? { kind: "option", id: opt } : undefined;
  return {
    screen,
    cardId: params.get("wcard") ?? undefined,
    state: (params.get("wstate") as ShotState | null) ?? undefined,
    answer,
    format: fmt === "story" || fmt === "square" ? fmt : undefined,
    score,
    answers,
    settings,
  };
}

export const shot = parseShot();

export const isFigmaCapture = typeof window !== "undefined" && window.location.hash.includes("figmacapture");

// still frames: the moving background is shown as a picture Figma can read
export const isStillShot = Boolean(shot) || isFigmaCapture;
