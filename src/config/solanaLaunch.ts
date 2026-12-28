import type { UiFlags } from "domain/synthetics/uiFlags/uiFlags";
import { getUrlWithoutLegacyHashRoute } from "lib/legacyHashUrl";
import { Storage } from "lib/storage/Storage";

import { isDevelopment } from "./env";
import {
  GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY,
  SELECTED_SOLANA_NETWORK_LOCAL_STORAGE_KEY,
  SOLANA_WALLET_LOCAL_STORAGE_KEY,
  SOLANA_RETURNING_USER_KEY,
} from "./localStorage";

type LaunchStatus = "qa" | "session" | "pending" | "on" | "off" | "missing" | "timeout" | "late-on" | "late-off";

// Do not touch storage at module scope. Startup errors must reach the entry point's error handler.
let status: LaunchStatus | undefined;
let walletSetupStarted = false;
const listeners = new Set<() => void>();

export function subscribeSolanaLaunch(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSolanaLaunchStatus() {
  return status;
}

function publish(next: LaunchStatus) {
  status = next;
  listeners.forEach((notify) => notify());
}

export function getSolanaLaunchAvailability() {
  if (!status || status === "qa") return undefined;
  return status === "session" || status === "on";
}

// Privy connectors are fixed at mount. Late answers may offer a new tab, never switch a running session.
export function beginWalletSetup() {
  walletSetupStarted = true;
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
  if (isDevelopment()) return publish("qa");
  if (hasPreviousSession()) return publish("session");

  // Observe the shared request before the EVM fetcher consumes its aliases.
  const request = window.__uiFlagsPrefetch?.arbitrum as Promise<UiFlags | null> | undefined;
  if (!request) return publish("missing");

  publish("pending");
  const href = getUrlWithoutLegacyHashRoute(location.href) ?? location.href;
  const isSolanaLink = new URL(href).searchParams.get("chainId") === "solana";

  // Only an explicit Solana link waits for discovery. Keep observing after the deadline.
  const decision = new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      publish("timeout");
      resolve();
    }, 5000);
    const finish = (flags: UiFlags | null) => {
      window.clearTimeout(timer);
      const enabled = flags?.isSolanaNetworkEnabled?.enabled;
      const late = walletSetupStarted || status === "timeout";
      if (typeof enabled !== "boolean") publish("missing");
      else if (enabled) publish(late ? "late-on" : "on");
      else publish(late ? "late-off" : "off");
      resolve();
    };
    request.then(finish, () => finish(null));
  });
  if (isSolanaLink) await decision;
}
