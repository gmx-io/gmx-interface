import type { UiFlags } from "domain/synthetics/uiFlags/uiFlags";
import { peekUiFlagsPrefetch } from "lib/oracleKeeperFetcher/uiFlagsPrefetch";
import { Storage } from "lib/storage/Storage";

import { isDevelopment } from "./env";
import {
  GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY,
  SELECTED_SOLANA_NETWORK_LOCAL_STORAGE_KEY,
  SOLANA_WALLET_LOCAL_STORAGE_KEY,
  SOLANA_RETURNING_USER_KEY,
} from "./localStorage";

// Public discovery is decided once, before wallet setup. A later change must never stop
// an existing session, signature check or order watcher. solanaTrading remains independent.
// Undefined delegates to the existing QA switch. Production always starts closed.
let available = isDevelopment() ? undefined : false;

export function getSolanaLaunchAvailability() {
  return available;
}

function hasPreviousSession() {
  return (
    localStorage.getItem(SELECTED_SOLANA_NETWORK_LOCAL_STORAGE_KEY) === "true" ||
    localStorage.getItem(SOLANA_RETURNING_USER_KEY) === "true" ||
    Boolean(new Storage<{ walletId: string }>(SOLANA_WALLET_LOCAL_STORAGE_KEY).getState()?.walletId) ||
    Object.values(
      new Storage<Record<string, unknown>>(GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY).getState() ?? {}
    ).some(Boolean)
  );
}

export async function initializeSolanaLaunch() {
  if (available !== false) return;

  if (hasPreviousSession()) {
    available = true;
    return;
  }

  // Leave the shared request available for the EVM fetcher.
  const flags = (await peekUiFlagsPrefetch("arbitrum", 1500)) as UiFlags | null | undefined;
  available = flags?.isSolanaNetworkEnabled?.enabled === true;
}
