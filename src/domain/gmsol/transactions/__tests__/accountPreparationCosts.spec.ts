import { beforeEach, describe, expect, it, vi } from "vitest";

import { GMSOL_STORE_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";

import { getGmsolRemainingSolCosts } from "../accountPreparationCosts";
import { getGmsolSolReserve, type GmsolAccountPreparation } from "../solReserve";

const rpc = vi.hoisted(() => ({ getMultipleAccounts: vi.fn() }));
vi.mock("lib/solana/rpc", () => ({ getSolanaRpc: () => rpc }));
const token = { address: "So11111111111111111111111111111111111111112", kind: "tokenAccount" } as const;
const user = { address: "11111111111111111111111111111111", kind: "user" } as const;
const position = { address: GMSOL_STORE_PROGRAM_ID, kind: "position", isPureMarket: true } as const;
const rent = { wallet: 890880n, tokenAccount: 2039280n, user: 4510080n, position: 5623680n, order: 18100000n };
const cost = (preparations: GmsolAccountPreparation[]) => ({
  keeperLamports: 600000n,
  wrapLamports: 100n,
  createdAccounts: { tokenAccount: 3, user: 1, position: 1, order: 2 },
  preparations,
});
const quote = async (costs: ReturnType<typeof cost>[], index: number) =>
  getGmsolSolReserve(
    (await getGmsolRemainingSolCosts(costs, index, 42n)).map((item) => ({ ...item, networkFee: 5000n })),
    rent
  );
beforeEach(() => rpc.getMultipleAccounts.mockReset());

describe("remaining SOL preparation reserve", () => {
  it("does not charge existing token/user/position preparation, including the position-cut escrow and keeper", async () => {
    rpc.getMultipleAccounts.mockReturnValue({
      send: async () => ({
        value: [
          { owner: SOLANA_TOKEN_PROGRAM_ID, space: 165n },
          { owner: GMSOL_STORE_PROGRAM_ID, space: 520n },
          { owner: GMSOL_STORE_PROGRAM_ID, space: 680n },
        ],
      }),
    });
    // One actual order, one escrow, one keeper, the remaining wrap and real message fee, plus wallet floor.
    expect(await quote([cost([]), cost([token, user, position])], 0)).toBe(21_335_260n);
    expect(rpc.getMultipleAccounts.mock.calls[0][1]).toMatchObject({ minContextSlot: 42n, commitment: "confirmed" });
  });

  it("counts each missing ATA once even when later transactions repeat preparation", async () => {
    rpc.getMultipleAccounts.mockReturnValue({ send: async () => ({ value: [null] }) });
    // Two transaction costs each contain three token accounts; the repeated idempotent ATA costs rent only once.
    expect(await quote([cost([]), cost([token]), cost([token])], 0)).toBe(104_965_000n);
  });

  it("does not reserve an ATA again after the current successful simulation prepared it", async () => {
    rpc.getMultipleAccounts.mockReturnValue({ send: async () => ({ value: [null] }) });
    expect(await quote([cost([token]), cost([token])], 0)).toBe(51_908_300n);
  });

  it("keeps a full reserve for uninitialized or unrelated accounts", async () => {
    rpc.getMultipleAccounts.mockReturnValue({
      send: async () => ({
        value: [
          { owner: "11111111111111111111111111111111", space: 0n },
          { owner: GMSOL_STORE_PROGRAM_ID, space: 1n },
        ],
      }),
    });
    expect(await quote([cost([]), cost([token, user])], 0)).toBe(53_947_580n);
  });

  it("does not turn an unavailable account read into zero rent", async () => {
    rpc.getMultipleAccounts.mockReturnValue({
      send: async () => {
        throw new Error("RPC unavailable");
      },
    });
    await expect(quote([cost([]), cost([token])], 0)).rejects.toThrow("RPC unavailable");
    rpc.getMultipleAccounts.mockReturnValue({ send: async () => ({ value: [] }) });
    await expect(quote([cost([]), cost([token])], 0)).rejects.toThrow("Incomplete preparation account read");
  });
});
