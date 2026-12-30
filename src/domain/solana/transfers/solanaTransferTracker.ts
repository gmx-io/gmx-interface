import { mutate } from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";

import { solanaTransferStore } from "./solanaTransferStore";
import type { SolanaTransferFailure, SolanaTransferRecord } from "./types";

// A submitted transfer is watched outside the modal, so closing it never drops confirmation tracking.
const POLL_INTERVAL_MS = 2_000;
const DELAYED_POLL_INTERVAL_MS = 10_000;
const DELAYED_AFTER_MS = 90_000;

type SolanaTransferNotificationListener = (record: SolanaTransferRecord) => void;

const timers = new Map<string, number>();
const inFlight = new Set<string>();
const notificationListeners = new Set<SolanaTransferNotificationListener>();

function notify(record: SolanaTransferRecord) {
  for (const listener of notificationListeners) listener(record);
}

export function subscribeSolanaTransferNotifications(listener: SolanaTransferNotificationListener) {
  notificationListeners.add(listener);
  return () => {
    notificationListeners.delete(listener);
  };
}

function refreshSolanaBalances() {
  // The Solana balance hooks key on ["solanaBalances", networkId, owner]; refresh every owner's view.
  void mutate((key) => Array.isArray(key) && key[0] === "solanaBalances").catch(() => undefined);
}

function schedule(record: SolanaTransferRecord, delay: number) {
  const signature = record.signature;
  if (typeof window === "undefined" || !signature || timers.has(signature) || inFlight.has(signature)) return;
  const timer = window.setTimeout(() => {
    timers.delete(signature);
    void poll(record);
  }, delay);
  timers.set(signature, timer);
}

/**
 * A status read can return after the wallet already started the next transfer. It settles only the record
 * it polled: listeners receive the polled signature's settled record so its UI notification still updates.
 */
function settle(
  owner: string,
  record: SolanaTransferRecord,
  update: { status: "confirmed" | "failed" | "expired"; failure?: SolanaTransferFailure }
) {
  solanaTransferStore.resolveSubmitted(owner, record.signature!, update);
  // The transfer landed or expired whoever owns the store's current record, so the balances changed either way.
  refreshSolanaBalances();
  notify({ ...record, status: update.status, failure: update.failure, isDelayed: false });
}

async function poll(record: SolanaTransferRecord) {
  if (!getIsSolanaNetworkEnabled() || !record.signature) return;
  const { owner, signature } = record;
  const current = solanaTransferStore.getBySignature(owner, signature);
  if (!current || current.status !== "submitted") return;

  inFlight.add(signature);
  let settled = false;
  try {
    const { fetchSolanaTransferStatus } = await import("lib/solana/transfer");
    const result = await fetchSolanaTransferStatus({
      signature,
      lastValidBlockHeight: record.lastValidBlockHeight,
    });
    if (result.status === "confirmed") {
      settle(owner, record, { status: "confirmed" });
      settled = true;
      return;
    }
    if (result.status === "failed" || result.status === "dropped") {
      settle(
        owner,
        record,
        result.status === "failed"
          ? { status: "failed", failure: result.failure }
          : { status: "expired" }
      );
      settled = true;
      return;
    }
  } catch {
    // An RPC failure cannot prove the transfer failed; keep tracking it.
  } finally {
    inFlight.delete(signature);
  }

  if (settled) return;
  const latest = solanaTransferStore.getBySignature(owner, signature);
  if (!latest || latest.status !== "submitted") return;

  const elapsed = Date.now() - latest.submittedAt;
  if (elapsed > DELAYED_AFTER_MS && !latest.isDelayed) {
    solanaTransferStore.markDelayed(owner, signature);
    const delayed = solanaTransferStore.getBySignature(owner, signature);
    if (delayed) notify(delayed);
  }
  schedule(
    solanaTransferStore.getBySignature(owner, signature) ?? latest,
    elapsed > DELAYED_AFTER_MS ? DELAYED_POLL_INTERVAL_MS : POLL_INTERVAL_MS
  );
}

export function trackSolanaTransfer(record: SolanaTransferRecord) {
  if (record.status !== "submitted" || !record.signature) return;
  notify(record);
  schedule(record, 0);
}
