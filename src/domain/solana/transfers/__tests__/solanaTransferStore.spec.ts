import { beforeEach, describe, expect, it } from "vitest";

import { SolanaTransferStore } from "../solanaTransferStore";
import type { SolanaTransferRecord } from "../types";

const walletA = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const walletB = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const signatureA = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
const signatureB = "4hXTCkRzt9WyecNzV1XPgCDfGAZzQKNxLXgynz5QDuWWPSAZBZSHptvWRL3BjCvzUXRdKvHL2b7yGrRQcWyaqsaBCncVG7BFggS8wuuQpbPAwvDP6UsbU1wzbZegCqHoaMf";

function submittedRecord(owner: string, signature: string): SolanaTransferRecord {
  return {
    owner,
    status: "submitted",
    signature,
    recipient: walletB,
    tokenAddress: "So11111111111111111111111111111111111111112",
    tokenSymbol: "SOL",
    tokenDecimals: 9,
    amount: 1_000_000_000n,
    lastValidBlockHeight: 100n,
    submittedAt: 1,
    isDelayed: false,
  };
}

describe("solanaTransferStore checkpoints TRD-213", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps each wallet's pending transfer under its own key, so a second tab cannot erase the first", () => {
    // Tab B reads its checkpoint before tab A saves, as an already-open tab would.
    const tabB = new SolanaTransferStore();
    tabB.get(walletB);

    const tabA = new SolanaTransferStore();
    tabA.submitted(walletA, submittedRecord(walletA, signatureA));
    tabB.submitted(walletB, submittedRecord(walletB, signatureB));

    const reloaded = new SolanaTransferStore();
    expect(reloaded.get(walletA)?.signature).toBe(signatureA);
    expect(reloaded.get(walletB)?.signature).toBe(signatureB);
  });

  it("reads the current checkpoint before allowing another send", () => {
    const tabB = new SolanaTransferStore();
    // The tab loaded before the transfer was saved anywhere, so it has no live record yet.
    expect(tabB.getPending(walletA)).toBeUndefined();

    const tabA = new SolanaTransferStore();
    tabA.submitted(walletA, submittedRecord(walletA, signatureA));

    expect(tabB.getPending(walletA)?.signature).toBe(signatureA);
    expect(tabB.get(walletA)?.status).toBe("submitted");
  });

  it("settles only the transfer it polled, never the one that replaced it", () => {
    const store = new SolanaTransferStore();
    store.submitted(walletA, submittedRecord(walletA, signatureA));
    store.submitted(walletA, submittedRecord(walletA, signatureB));

    // A late status read for the first transfer leaves the second one pending.
    expect(store.resolveSubmitted(walletA, signatureA, { status: "confirmed" })).toBeUndefined();
    expect(store.get(walletA)).toMatchObject({ signature: signatureB, status: "submitted" });

    expect(store.resolveSubmitted(walletA, signatureB, { status: "failed", failure: "insufficient-sol" })).toMatchObject(
      { signature: signatureB, status: "failed", failure: "insufficient-sol" }
    );
    // A settled transfer stops blocking the next send, here and in any other tab.
    expect(store.getPending(walletA)).toBeUndefined();
    expect(new SolanaTransferStore().get(walletA)).toBeUndefined();
  });
});
