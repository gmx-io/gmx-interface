import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";

import { resendSolanaTransfer, SOLANA_TRANSFER_RESEND_INTERVAL_MS } from "../transfer";

const rpcState = vi.hoisted(() => ({ sends: [] as unknown[][], fail: false }));

vi.mock("../rpc", () => ({
  fetchSolanaAccounts: vi.fn(),
  getSolanaRpc: () => ({
    sendTransaction: (...args: unknown[]) => ({
      send: async () => {
        rpcState.sends.push(args);
        if (rpcState.fail) throw new Error("RPC unavailable");
        return "signature";
      },
    }),
  }),
}));

const wire = "AQID" as Parameters<typeof resendSolanaTransfer>[0]["wire"];

describe("resendSolanaTransfer TRD-210", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setAbFlagEnabled("solanaNetwork", true);
    rpcState.sends = [];
    rpcState.fail = false;
  });

  afterEach(() => {
    setAbFlagEnabled("solanaNetwork", false);
    vi.useRealTimers();
  });

  it("rebroadcasts the same signed bytes while the transfer is pending and stops once it resolves", async () => {
    let pending = true;
    const done = resendSolanaTransfer({ wire, isPending: () => pending, deadline: Date.now() + 60_000 });

    await vi.advanceTimersByTimeAsync(SOLANA_TRANSFER_RESEND_INTERVAL_MS * 3);
    expect(rpcState.sends).toHaveLength(3);
    expect(rpcState.sends.every(([bytes]) => bytes === wire)).toBe(true);

    pending = false;
    await vi.advanceTimersByTimeAsync(SOLANA_TRANSFER_RESEND_INTERVAL_MS * 3);
    await done;
    expect(rpcState.sends).toHaveLength(3);
  });

  it("keeps resending after an RPC failure and stops at the deadline", async () => {
    rpcState.fail = true;
    const done = resendSolanaTransfer({
      wire,
      isPending: () => true,
      deadline: Date.now() + SOLANA_TRANSFER_RESEND_INTERVAL_MS * 2,
    });

    await vi.advanceTimersByTimeAsync(SOLANA_TRANSFER_RESEND_INTERVAL_MS * 10);
    await done;
    expect(rpcState.sends).toHaveLength(2);
  });
});
