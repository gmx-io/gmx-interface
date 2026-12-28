// Loaded in the order they're needed: the first screen waits for the font and the background's first frame, Start
// waits for the first cards' pictures, then the rest load one at a time at low priority. Every wait has a cap, so a
// slow or failed download never blocks the story.
import type { WrappedStoryCard, WrappedVisual } from "./wrappedCards";
import { getWrappedTraderArtUrl } from "./WrappedTraderIcon";

export const WRAPPED_FIRST_SCREEN_CAP_MS = 5000;
export const WRAPPED_STORY_PICTURES_CAP_MS = 3000;
// a shorter wait shows nothing, so no skeleton flashes for a moment
export const WRAPPED_SKELETON_AFTER_MS = 200;
export const WRAPPED_FIRST_CARDS = 6;

export function loadWrappedFont(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();

  // one variable file holds every weight
  return document.fonts.load('600 1em "WrappedInter"').then(
    () => undefined,
    () => undefined
  );
}

function getVisualUrl(visual: WrappedVisual | undefined) {
  if (visual?.type === "image") return visual.src;
  if (visual?.type === "trader") return getWrappedTraderArtUrl(visual.traderType);

  return undefined;
}

export function getWrappedCardPictureUrls(card: WrappedStoryCard): string[] {
  const urls = new Set<string>();
  const add = (url: string | undefined) => url && urls.add(url);

  if (card.type === "guess") {
    card.options.forEach((option) => add(getVisualUrl(option.visual)));
  }

  if (card.type === "guess" || card.type === "show") {
    add(getVisualUrl(card.view.visual));
    add(getVisualUrl(card.view.icon));
  }

  if (card.type === "closing" && card.traderType) {
    add(getWrappedTraderArtUrl(card.traderType));
  }

  return [...urls];
}

// decoded once per page; the images are kept so the decoded pictures stay ready
const pictures = new Map<string, { image: HTMLImageElement; ready: Promise<void> }>();

export function loadWrappedPicture(url: string, isLowPriority = false): Promise<void> {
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

/** Resolves when the promise does, or after ms, whichever comes first */
export function withWrappedCap(promise: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([
    promise.then(
      () => undefined,
      () => undefined
    ),
    new Promise<void>((resolve) => window.setTimeout(resolve, Math.max(0, ms))),
  ]);
}
