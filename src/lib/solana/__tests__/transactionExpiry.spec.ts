import { getBase58Decoder } from "@solana/kit";
import { expect, it, vi } from "vitest";

import { fetchSolanaTransactionExpiry, isSolanaTransactionExpired } from "../transactionExpiry";

const rpc = vi.hoisted(() => ({ getEpochInfo: vi.fn(), getSignatureStatuses: vi.fn() }));
vi.mock("lib/solana/rpc", () => ({ getSolanaRpc: () => rpc }));

const signature = getBase58Decoder().decode(new Uint8Array(64).fill(7));
const seen = { err: null, confirmationStatus: "processed", slot: 15n };

it.each([
  ["not expired inside its lifetime", 11n, null, 20n, false, undefined],
  ["expired when missing after its lifetime ended at a finalized block", 10n, null, 20n, true, undefined],
  ["not expired when seen after its lifetime ended", 10n, seen, 20n, false, undefined],
  ["not expired when missing on a node behind the finalized slot", 10n, null, 19n, false, undefined],
  ["not expired when missing with no recorded lifetime", undefined, null, 20n, false, undefined],
  ["not expired when seen with no recorded lifetime", undefined, seen, 20n, false, undefined],
  ["expired within the recent status cache", 10n, null, 299n, true, 0n],
  ["unknown at the recent status cache boundary", 10n, null, 300n, false, 0n],
  ["unknown beyond the recent status cache", 10n, null, 301n, false, 0n],
  ["unknown when the status node is behind the broadcast slot", 10n, null, 20n, false, 21n],
] as const)("%s", async (_, lastValidBlockHeight, status, contextSlot, expired, broadcastSlot) => {
  rpc.getEpochInfo.mockReturnValue({ send: async () => ({ blockHeight: 11n, absoluteSlot: 20n }) });
  rpc.getSignatureStatuses.mockReturnValue({ send: async () => ({ context: { slot: contextSlot }, value: [status] }) });
  expect(await isSolanaTransactionExpired({ signature, lastValidBlockHeight, broadcastSlot })).toBe(expired);
});

it("never reads an RPC failure as expiry", async () => {
  rpc.getEpochInfo.mockReturnValue({ send: async () => ({ blockHeight: 11n, absoluteSlot: 20n }) });
  rpc.getSignatureStatuses.mockReturnValue({
    send: async () => {
      throw new Error("429 Too Many Requests");
    },
  });
  await expect(isSolanaTransactionExpired({ signature, lastValidBlockHeight: 10n })).rejects.toThrow("429");
});

it("does not establish expiry from a check aborted before or during its RPC reads TRD-116", async () => {
  for (const abortAt of ["before", "epoch", "status"] as const) {
    const lifetime = new AbortController();
    if (abortAt === "before") lifetime.abort();
    rpc.getEpochInfo.mockReturnValue({
      send: async () => {
        if (abortAt === "epoch") lifetime.abort();
        return { blockHeight: 11n, absoluteSlot: 20n };
      },
    });
    rpc.getSignatureStatuses.mockReturnValue({
      send: async () => {
        if (abortAt === "status") lifetime.abort();
        return { context: { slot: 20n }, value: [null] };
      },
    });
    expect(
      await fetchSolanaTransactionExpiry({
        signature,
        lastValidBlockHeight: 10n,
        abortSignal: lifetime.signal,
      }),
      abortAt
    ).toEqual({ status: "pending" });
  }
});
