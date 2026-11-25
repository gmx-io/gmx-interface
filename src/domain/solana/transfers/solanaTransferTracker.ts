import { mutate } from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";

import { solanaTransferStore } from "./solanaTransferStore";
import { showSolanaTransferToast, updateSolanaTransferToast } from "./solanaTransferToast";
import type { SolanaTransferRecord } from "./types";

// A submitted transfer is watched outside the modal, so closing it never drops confirmation tracking.
const POLL_INTERVAL_MS = 2_000;
const DELAYED_POLL_INTERVAL_MS = 10_000;
const DELAYED_AFTER_MS = 90_000;

const timers = new Map<string, number>();

function refreshSolanaBalances() {
  // The Solana balance hooks key on ["solanaBalances", networkId, owner]; refresh every owner's view.
  void mutate((key) => Array.isArray(key) && key[0] === "solanaBalances").catch(() => undefined);
}

function schedule(owner: string, delay: number) {
  if (typeof window === "undefined" || timers.has(owner)) return;
  const timer = window.setTimeout(() => {
    timers.delete(owner);
    void poll(owner);
  }, delay);
  timers.set(owner, timer);
}

async function poll(owner: string) {
  if (!getIsSolanaNetworkEnabled()) return;
  const record = solanaTransferStore.get(owner);
  if (!record || record.status !== "submitted" || !record.signature) return;

  try {
    const { fetchSolanaTransferStatus } = await import("lib/solana/transfer");
    const result = await fetchSolanaTransferStatus({
      signature: record.signature,
      lastValidBlockHeight: record.lastValidBlockHeight,
    });
    if (result.status === "confirmed") {
      solanaTransferStore.resolve(owner, { status: "confirmed" });
      refreshSolanaBalances();
      const resolved = solanaTransferStore.get(owner);
      if (resolved) updateSolanaTransferToast(resolved);
      return;
    }
    if (result.status === "failed" || result.status === "dropped") {
      solanaTransferStore.resolve(owner, { status: result.status === "failed" ? "failed" : "expired" });
      refreshSolanaBalances();
      const resolved = solanaTransferStore.get(owner);
      if (resolved) updateSolanaTransferToast(resolved);
      return;
    }
  } catch {
    // An RPC failure cannot prove the transfer failed; keep tracking it.
  }

  const elapsed = Date.now() - record.submittedAt;
  if (elapsed > DELAYED_AFTER_MS && !record.isDelayed) {
    solanaTransferStore.markDelayed(owner);
    const delayed = solanaTransferStore.get(owner);
    if (delayed) updateSolanaTransferToast(delayed);
  }
  schedule(owner, elapsed > DELAYED_AFTER_MS ? DELAYED_POLL_INTERVAL_MS : POLL_INTERVAL_MS);
}

export function trackSolanaTransfer(record: SolanaTransferRecord) {
  if (record.status !== "submitted" || !record.signature) return;
  showSolanaTransferToast(record);
  schedule(record.owner, 0);
}
