// 2026-12-14 design review: "if it needs to wait a bit to download everything, don't rush to show the UI".
// Loaded in the order they're needed, so nothing waits on a download it doesn't need yet:
// 1. the first screen shows once the Wrapped font and the background's first frame are in (until then the frame stays
//    empty, then shows the intro's skeleton if the wait runs long);
// 2. then the pictures of the first cards: Start waits for them (the loading skeleton shows meanwhile);
// 3. then the rest of the story's pictures (this story's trader-type art only, not all nine), one at a time, in story
//    order, at low priority, long before their cards come up.
// Every wait has a cap, so a slow or failed download never blocks the story: it then shows as before.
import type { StoryCard } from "./data";
import { traderArtUrl } from "./traderIcons";

// the first screen shows by then at the latest
export const FIRST_SCREEN_CAP_MS = 5000;
// after Start, the story waits this long at most for the card pictures
export const STORY_PICTURES_CAP_MS = 3000;
// a wait shorter than this shows nothing at all (no skeleton flashing for a moment)
export const SKELETON_AFTER_MS = 200;
// Start waits for the pictures of this many first cards (about the first half minute of the story)
export const FIRST_CARDS = 6;

export function loadWrappedFont(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  // one variable file holds every weight, so loading one loads them all
  return document.fonts.load('600 1em "WrappedInter"').then(
    () => undefined,
    () => undefined
  );
}

const IMAGE_URL = /\.(png|jpe?g|webp|gif|svg)(\?.*)?$|^data:image\//i;

// every picture a card shows: image URLs in its data, plus the trader-type art for its glyph
export function cardPictureUrls(card: StoryCard): string[] {
  const urls = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (depth > 8 || value === null || value === undefined) return;
    if (typeof value === "string") {
      if (IMAGE_URL.test(value)) urls.add(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => walk(item, depth + 1));
      return;
    }
    if (typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (key === "glyph" && typeof item === "string") {
          const art = traderArtUrl(item);
          if (art) urls.add(art);
        }
        walk(item, depth + 1);
      }
    }
  };
  walk(card, 0);
  return [...urls];
}

// loaded and decoded once per page; the images are kept so the decoded pictures stay ready
const pictures = new Map<string, { image: HTMLImageElement; ready: Promise<void> }>();

export function loadPicture(url: string, isLowPriority = false): Promise<void> {
  const known = pictures.get(url);
  if (known) return known.ready;
  const image = new Image();
  image.decoding = "async";
  if (isLowPriority) image.setAttribute("fetchpriority", "low");
  image.src = url;
  const ready = image.decode().catch(() => undefined);
  pictures.set(url, { image, ready });
  return ready;
}

// resolves when `promise` does, or after `ms`, whichever comes first
export function withCap(promise: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([
    promise.then(
      () => undefined,
      () => undefined
    ),
    new Promise<void>((resolve) => window.setTimeout(resolve, Math.max(0, ms))),
  ]);
}
