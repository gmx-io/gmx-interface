import type { UiFlags } from "domain/synthetics/uiFlags/uiFlags";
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
const useQaSettings = isDevelopment();
let available = false;

export function getSolanaLaunchAvailability() {
  return useQaSettings ? undefined : available;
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
  if (useQaSettings || available) return;

  if (hasPreviousSession()) {
    available = true;
    return;
  }

  // Share the HTML Arbitrum request without consuming the EVM fetcher's copy or using persisted flags.
  const request = window.__uiFlagsPrefetch?.["https://arbitrum-api.gmxinfra.io/ui-flags/v2"];
  if (!request) return;

  let timer: number | undefined;
  try {
    const flags = (await Promise.race([
      request,
      new Promise<undefined>((resolve) => {
        timer = window.setTimeout(() => resolve(undefined), 1500);
      }),
    ])) as UiFlags | undefined;
    available = flags?.isSolanaNetworkEnabled?.enabled === true;
  } catch {
    // A keeper outage must not prevent EVM startup.
  } finally {
    window.clearTimeout(timer);
  }
}
