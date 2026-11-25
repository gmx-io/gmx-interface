import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchSolanaTransferStatus } from "../transfer";

type SignatureStatus = {
  slot: bigint;
  err: unknown;
  confirmationStatus: "processed" | "confirmed" | "finalized";
} | null;

const rpcState = vi.hoisted(() => ({
  statuses: [] as unknown[],
  finalizedHeight: 0n,
  heightCommitments: [] as string[],
}));

vi.mock("../rpc", () => ({
  fetchSolanaAccounts: vi.fn(),
  getSolanaRpc: () => ({
    getSignatureStatuses: () => ({
      send: async () => ({ value: [rpcState.statuses.length > 1 ? rpcState.statuses.shift() : rpcState.statuses[0]] }),
    }),
    getBlockHeight: ({ commitment }: { commitment: string }) => ({
      send: async () => {
        rpcState.heightCommitments.push(commitment);
        return rpcState.finalizedHeight;
      },
    }),
  }),
}));

const signature = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
const lastValidBlockHeight = 100n;

function setStatuses(...statuses: SignatureStatus[]) {
  rpcState.statuses = statuses;
}

describe("fetchSolanaTransferStatus TRD-213", () => {
  beforeEach(() => {
    rpcState.finalizedHeight = 0n;
    rpcState.heightCommitments = [];
  });

  it("keeps a processed transfer pending even after its blockhash expired", async () => {
    setStatuses({ slot: 1n, err: null, confirmationStatus: "processed" });
    rpcState.finalizedHeight = 200n;

    await expect(fetchSolanaTransferStatus({ signature, lastValidBlockHeight })).resolves.toEqual({
      status: "pending",
    });
  });

  it("re-reads the status after expiry, so a lagging first read never drops a landed transfer", async () => {
    setStatuses(null, { slot: 7n, err: null, confirmationStatus: "confirmed" });
    rpcState.finalizedHeight = 200n;

    await expect(fetchSolanaTransferStatus({ signature, lastValidBlockHeight })).resolves.toEqual({
      status: "confirmed",
      slot: 7n,
    });
  });

  it("drops a transfer only once a finalized height passes its last valid height", async () => {
    setStatuses(null);
    rpcState.finalizedHeight = lastValidBlockHeight;
    await expect(fetchSolanaTransferStatus({ signature, lastValidBlockHeight })).resolves.toEqual({
      status: "pending",
    });

    rpcState.finalizedHeight = lastValidBlockHeight + 1n;
    await expect(fetchSolanaTransferStatus({ signature, lastValidBlockHeight })).resolves.toEqual({
      status: "dropped",
    });
    expect(rpcState.heightCommitments.every((commitment) => commitment === "finalized")).toBe(true);
  });

  it("reports a confirmed transfer that failed on chain", async () => {
    setStatuses({ slot: 3n, err: { InstructionError: [0, "InsufficientFunds"] }, confirmationStatus: "confirmed" });

    await expect(fetchSolanaTransferStatus({ signature, lastValidBlockHeight })).resolves.toEqual({
      status: "failed",
      slot: 3n,
    });
  });
});
