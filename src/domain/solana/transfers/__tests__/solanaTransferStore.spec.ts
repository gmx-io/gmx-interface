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

  it("keeps concurrent pending transfers under separate wallet + signature keys and settles each independently", () => {
    const tabA = new SolanaTransferStore();
    const tabB = new SolanaTransferStore();
    tabA.submitted(walletA, { ...submittedRecord(walletA, signatureA), submittedAt: 1 });
    tabB.submitted(walletA, { ...submittedRecord(walletA, signatureB), submittedAt: 2 });

    // Each transfer lives under its own wallet + signature storage key, so writes never overwrite each other.
    expect(localStorage.length).toBe(2);
    expect(new SolanaTransferStore().getPendingList(walletA).map((record) => record.signature)).toEqual([
      signatureA,
      signatureB,
    ]);

    // Settling the first transfer removes only its own key; a duplicate settlement is ignored.
    expect(tabA.resolveSubmitted(walletA, signatureA, { status: "confirmed" })).toMatchObject({
      signature: signatureA,
      status: "confirmed",
    });
    expect(localStorage.length).toBe(1);
    expect(tabA.resolveSubmitted(walletA, signatureA, { status: "confirmed" })).toBeUndefined();
    expect(tabA.get(walletA)).toMatchObject({ signature: signatureB, status: "submitted" });
    expect(new SolanaTransferStore().getPendingList(walletA).map((record) => record.signature)).toEqual([signatureB]);

    expect(
      tabB.resolveSubmitted(walletA, signatureB, { status: "failed", failure: "insufficient-sol" })
    ).toMatchObject({ signature: signatureB, status: "failed", failure: "insufficient-sol" });
    // Once every pending transfer settles, every key is removed and the wallet is unblocked.
    expect(localStorage.length).toBe(0);
    expect(tabB.getPending(walletA)).toBeUndefined();
    expect(new SolanaTransferStore().get(walletA)).toBeUndefined();
  });

  it("scopes persistent cleanup to the settled signature, so a second tab cannot clear a newer transfer", () => {
    const tab1 = new SolanaTransferStore();
    tab1.submitted(walletA, submittedRecord(walletA, signatureA));

    // Tab 2 loads and caches transfer A while it is still pending.
    const tab2 = new SolanaTransferStore();
    expect(tab2.get(walletA)?.signature).toBe(signatureA);

    // Tab 1 confirms A and submits B for the same wallet.
    expect(tab1.resolveSubmitted(walletA, signatureA, { status: "confirmed" })?.status).toBe("confirmed");
    tab1.submitted(walletA, submittedRecord(walletA, signatureB));

    // Tab 2 receives A's confirmation late; it must not erase B from storage or allow another send.
    expect(tab2.resolveSubmitted(walletA, signatureA, { status: "confirmed" })).toBeUndefined();
    expect(tab2.getPending(walletA)?.signature).toBe(signatureB);
    expect(new SolanaTransferStore().getPending(walletA)?.signature).toBe(signatureB);
  });
});
