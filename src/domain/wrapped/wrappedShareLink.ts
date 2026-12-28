import { t } from "@lingui/macro";

import type { WrappedShareLinkParams } from "lib/shareImage";

import { WrappedTraderType } from "./types";
import { MAX_WRAPPED_GUESSES, WrappedSlideKind } from "./wrappedStory";

export type WrappedShareScore = { known: number; total: number };

/** What a shared link tells the friend's page; anything unknown or malformed is left out */
export type WrappedSharedLink = {
  card?: WrappedSlideKind;
  score?: WrappedShareScore;
  traderType?: WrappedTraderType;
};

const SLIDE_KINDS: readonly string[] = Object.values(WrappedSlideKind);
const TRADER_TYPES: readonly string[] = Object.values(WrappedTraderType);
const SCORE_PATTERN = /^(\d{1,2})-(\d{1,2})$/;

export function formatWrappedShareScore(score: WrappedShareScore) {
  return `${score.known}-${score.total}`;
}

export function parseWrappedShareScore(value: string | null): WrappedShareScore | undefined {
  const match = value ? SCORE_PATTERN.exec(value) : null;

  if (!match) return undefined;

  const known = Number(match[1]);
  const total = Number(match[2]);

  if (total < 1 || total > MAX_WRAPPED_GUESSES || known > total) return undefined;

  return { known, total };
}

/** The params a shared card puts on its link; only the closing card dares a friend with the score */
export function getWrappedShareLinkParams(
  card: WrappedSlideKind,
  traderType: WrappedTraderType | undefined,
  score: WrappedShareScore | undefined
): WrappedShareLinkParams {
  return {
    card,
    score: card === WrappedSlideKind.Closing && score ? formatWrappedShareScore(score) : undefined,
    type: traderType,
  };
}

const GMX_X_HANDLE = "@GMX_IO";
const WRAPPED_HASHTAG = "#GMXWrapped";

/** The X and Telegram post: text, link, hashtag. The handle, the hashtag and "Wrapped {year}" are never translated */
export function getWrappedSharePost(link: string, year: number) {
  const handle = GMX_X_HANDLE;
  const wrapped = `Wrapped ${year}`;

  return `${t`Here's my ${handle} ${wrapped}. Check out yours 👇`}\n\n${link}\n\n${WRAPPED_HASHTAG}`;
}

// checked against the enum values, so a key like "constructor" never matches
export function parseWrappedSharedLink(search: string): WrappedSharedLink {
  const params = new URLSearchParams(search);
  const card = params.get("card");
  const type = params.get("type");

  return {
    card: card !== null && SLIDE_KINDS.includes(card) ? (card as WrappedSlideKind) : undefined,
    score: parseWrappedShareScore(params.get("score")),
    traderType: type !== null && TRADER_TYPES.includes(type) ? (type as WrappedTraderType) : undefined,
  };
}

/** The friend's page shows only for a link that says who shared it or carries a dare */
export function getIsWrappedSharedLink(link: WrappedSharedLink) {
  return link.score !== undefined || link.traderType !== undefined;
}

/**
 * "Create your code" suggestion: the trader type and the wallet's last 4 characters (NIGHTOWL_0272), the same in every
 * language. The type alone was one code for every trader of that type, so it was taken for all after the first
 */
export function getWrappedSuggestedCode(type: WrappedTraderType, account: string) {
  return `${type.toUpperCase()}_${account.slice(-4).toUpperCase()}`;
}
