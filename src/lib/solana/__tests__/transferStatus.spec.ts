import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchSolanaTransferStatus } from "../transfer";

type SignatureStatus = {
  slot: bigint;
  err: unknown;
  confirmationStatus: "processed" | "confirmed" | "finalized";
} | null;

const rpcState = vi.hoisted(() => ({
  statuses: [] as unknown[],
  statusReads: 0,
  finalizedHeight: 0n,
  finalizedSlot: 0n,
  nodeSlot: 0n,
  epochCommitments: [] as string[],
}));

vi.mock("../rpc", () => ({
  fetchSolanaAccounts: vi.fn(),
  getSolanaRpc: () => ({
    getSignatureStatuses: () => ({
      send: async () => {
        const index = Math.min(rpcState.statusReads, rpcState.statuses.length - 1);
        rpcState.statusReads++;
        return { context: { slot: rpcState.nodeSlot }, value: [rpcState.statuses[index]] };
      },
    }),
    getEpochInfo: ({ commitment }: { commitment: string }) => ({
      send: async () => {
        rpcState.epochCommitments.push(commitment);
        return { blockHeight: rpcState.finalizedHeight, absoluteSlot: rpcState.finalizedSlot };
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
    rpcState.statusReads = 0;
    rpcState.finalizedHeight = 0n;
    rpcState.finalizedSlot = 0n;
    rpcState.nodeSlot = 1_000n;
    rpcState.epochCommitments = [];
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
    expect(rpcState.epochCommitments.every((commitment) => commitment === "finalized")).toBe(true);
  });

  it("keeps an expired transfer pending while the node is behind the finalized slot", async () => {
    setStatuses(null);
    rpcState.finalizedHeight = lastValidBlockHeight + 1n;
    rpcState.finalizedSlot = 2_000n;
    rpcState.nodeSlot = 1_000n;

    await expect(fetchSolanaTransferStatus({ signature, lastValidBlockHeight })).resolves.toEqual({
      status: "pending",
    });
  });

  it("reports a confirmed transfer that failed on chain", async () => {
    setStatuses({ slot: 3n, err: { InstructionError: [0, "InsufficientFunds"] }, confirmationStatus: "confirmed" });

    await expect(fetchSolanaTransferStatus({ signature, lastValidBlockHeight })).resolves.toEqual({
      status: "failed",
      slot: 3n,
    });
  });

  it("carries a SOL shortfall from the status, so the toast names it instead of a generic failure", async () => {
    setStatuses({ slot: 4n, err: "InsufficientFundsForFee", confirmationStatus: "confirmed" });

    await expect(fetchSolanaTransferStatus({ signature, lastValidBlockHeight })).resolves.toEqual({
      status: "failed",
      slot: 4n,
      failure: "insufficient-sol",
    });
  });
});
