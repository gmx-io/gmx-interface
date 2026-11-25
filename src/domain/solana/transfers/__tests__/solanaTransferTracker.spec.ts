import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SolanaTransferRecord } from "../types";

const state = vi.hoisted(() => ({
  statuses: new Map<string, () => Promise<unknown>>(),
  notifications: [] as Array<{ signature: string | undefined; status: string }>,
}));

vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => true }));
vi.mock("swr", () => ({ mutate: async () => undefined }));
vi.mock("lib/solana/transfer", () => ({
  fetchSolanaTransferStatus: ({ signature }: { signature: string }) => state.statuses.get(signature)!(),
}));

const wallet = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const signatureA = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
const signatureB = "4hXTCkRzt9WyecNzV1XPgCDfGAZzQKNxLXgynz5QDuWWPSAZBZSHptvWRL3BjCvzUXRdKvHL2b7yGrRQcWyaqsaBCncVG7BFggS8wuuQpbPAwvDP6UsbU1wzbZegCqHoaMf";

function submittedRecord(signature: string): SolanaTransferRecord {
  return {
    owner: wallet,
    status: "submitted",
    signature,
    recipient: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    tokenAddress: "So11111111111111111111111111111111111111112",
    tokenSymbol: "SOL",
    tokenDecimals: 9,
    amount: 1_000_000_000n,
    lastValidBlockHeight: 100n,
    submittedAt: 1,
    isDelayed: false,
  };
}

describe("solanaTransferTracker TRD-213", () => {
  beforeEach(() => {
    localStorage.clear();
    state.statuses.clear();
    state.notifications = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("settles only the transfer whose status it read and notifies listeners by signature", async () => {
    vi.resetModules();
    const { subscribeSolanaTransferNotifications, trackSolanaTransfer } = await import("../solanaTransferTracker");
    const { solanaTransferStore } = await import("../solanaTransferStore");

    const unsubscribe = subscribeSolanaTransferNotifications((record) => {
      state.notifications.push({ signature: record.signature, status: record.status });
    });

    // A status read for the first transfer that is still in flight when the wallet starts the next one.
    let resolveStatus: (value: unknown) => void = () => undefined;
    state.statuses.set(signatureA, () => new Promise((resolve) => (resolveStatus = resolve)));
    solanaTransferStore.submitted(wallet, submittedRecord(signatureA));
    trackSolanaTransfer(solanaTransferStore.get(wallet)!);

    // Let the poll read transfer A and wait on its status.
    await vi.advanceTimersByTimeAsync(1);
    solanaTransferStore.submitted(wallet, submittedRecord(signatureB));

    resolveStatus({ status: "confirmed", slot: 1n });
    await vi.advanceTimersByTimeAsync(1);
    unsubscribe();

    // The late answer belongs to A: B stays pending and listeners still receive A's confirmation.
    expect(solanaTransferStore.get(wallet)).toMatchObject({ signature: signatureB, status: "submitted" });
    expect(state.notifications).toEqual([
      { signature: signatureA, status: "submitted" },
      { signature: signatureA, status: "confirmed" },
    ]);
  });

  it("keeps polling an earlier transfer after a second transfer is submitted for the same wallet", async () => {
    vi.resetModules();
    const { subscribeSolanaTransferNotifications, trackSolanaTransfer } = await import("../solanaTransferTracker");
    const { solanaTransferStore } = await import("../solanaTransferStore");

    const unsubscribe = subscribeSolanaTransferNotifications((record) => {
      state.notifications.push({ signature: record.signature, status: record.status });
    });

    let pollCountA = 0;
    state.statuses.set(signatureA, async () => {
      pollCountA++;
      return pollCountA === 1 ? { status: "pending" } : { status: "confirmed", slot: 1n };
    });
    state.statuses.set(signatureB, async () => ({ status: "confirmed", slot: 2n }));

    solanaTransferStore.submitted(wallet, { ...submittedRecord(signatureA), submittedAt: Date.now() });
    trackSolanaTransfer(solanaTransferStore.getBySignature(wallet, signatureA)!);

    // First poll for A returns pending while B is submitted concurrently.
    await vi.advanceTimersByTimeAsync(1);
    solanaTransferStore.submitted(wallet, { ...submittedRecord(signatureB), submittedAt: Date.now() });
    trackSolanaTransfer(solanaTransferStore.getBySignature(wallet, signatureB)!);

    // B confirms immediately; A must still be polled on the next interval and confirm too.
    await vi.advanceTimersByTimeAsync(1);
    expect(solanaTransferStore.getPendingList(wallet).map((record) => record.signature)).toEqual([signatureA]);

    await vi.advanceTimersByTimeAsync(2_000);
    unsubscribe();

    expect(solanaTransferStore.getPending(wallet)).toBeUndefined();
    expect(state.notifications).toEqual([
      { signature: signatureA, status: "submitted" },
      { signature: signatureB, status: "submitted" },
      { signature: signatureB, status: "confirmed" },
      { signature: signatureA, status: "confirmed" },
    ]);
  });
});
