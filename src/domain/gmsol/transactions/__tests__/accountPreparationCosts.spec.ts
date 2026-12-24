import { beforeEach, describe, expect, it, vi } from "vitest";

import { GMSOL_STORE_PROGRAM_ID, SOLANA_SYSTEM_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";

import { getGmsolRemainingSolCosts } from "../accountPreparationCosts";
import { getGmsolSolReserve, type GmsolAccountPreparation } from "../solReserve";

const rpc = vi.hoisted(() => ({ getMultipleAccounts: vi.fn() }));
vi.mock("lib/solana/rpc", () => ({ getSolanaRpc: () => rpc }));
const token = { address: "So11111111111111111111111111111111111111112", kind: "walletTokenAccount" } as const;
const user = { address: "11111111111111111111111111111111", kind: "user" } as const;
const position = { address: GMSOL_STORE_PROGRAM_ID, kind: "position", isPureMarket: true } as const;
const rent = { wallet: 890880n, tokenAccount: 2039280n, user: 4510080n, position: 5623680n, order: 18100000n };
const cost = (preparations: GmsolAccountPreparation[]) => ({
  keeperLamports: 600000n,
  wrapLamports: 100n,
  createdAccounts: { walletTokenAccount: 2, escrowTokenAccount: 1, user: 1, position: 1, order: 2 },
  preparations,
});
const quote = async (costs: ReturnType<typeof cost>[], index: number) => {
  const remaining = await getGmsolRemainingSolCosts({ costs, currentIndex: index, minContextSlot: 42n, rent });
  return (
    getGmsolSolReserve(
      remaining.costs.map((item) => ({ ...item, networkFee: 5000n })),
      rent
    ) - remaining.rentCredit
  );
};
beforeEach(() => rpc.getMultipleAccounts.mockReset());

describe("remaining SOL preparation reserve", () => {
  it("charges unique missing preparation, preserving order/keeper/wrap costs and the wallet floor", async () => {
    const existing = [
      { owner: SOLANA_TOKEN_PROGRAM_ID, space: 165n },
      { owner: GMSOL_STORE_PROGRAM_ID, space: 520n },
      { owner: GMSOL_STORE_PROGRAM_ID, space: 680n },
    ];
    for (const [costs, accounts, expected] of [
      [[cost([]), cost([token, user, position])], existing, 21_335_260n],
      [[cost([]), cost([token]), cost([token])], [null], 104_965_000n],
      [[cost([token]), cost([token])], [null], 51_908_300n],
      [
        [cost([]), cost([token, user])],
        [
          { owner: SOLANA_SYSTEM_PROGRAM_ID, space: 0n, lamports: 0n, data: ["", "base64"] },
          { owner: GMSOL_STORE_PROGRAM_ID, space: 1n },
        ],
        53_947_580n,
      ],
      [[cost([]), cost([token])], [{ owner: SOLANA_SYSTEM_PROGRAM_ID, space: 1n, lamports: 650240n }], 53_947_580n],
      [[cost([])], [], 890_880n],
    ] as const) {
      rpc.getMultipleAccounts.mockReturnValue({ send: async () => ({ value: accounts }) });
      expect(await quote([...costs], 0)).toBe(expected);
    }
    expect(rpc.getMultipleAccounts.mock.calls[0][1]).toMatchObject({ minContextSlot: 42n, commitment: "confirmed" });
  });

  it("credits prefunded empty ATA rent once, capped at the ATA rent TRD-158", async () => {
    for (const [lamports, executable, space, data, credit] of [
      [650240n, false, 0n, "", 650240n],
      [rent.tokenAccount + 1n, false, 0n, "", rent.tokenAccount],
      [650240n, true, 0n, "", 0n],
      [650240n, false, 1n, "AA==", 0n],
    ] as const) {
      rpc.getMultipleAccounts.mockReturnValue({
        send: async () => ({
          value: [{ owner: SOLANA_SYSTEM_PROGRAM_ID, lamports, executable, space, data: [data, "base64"] }],
        }),
      });
      expect(await quote([cost([]), cost([token]), cost([token])], 0)).toBe(104_965_000n - credit);
      expect(await quote([cost([token]), cost([token])], 0)).toBe(51_908_300n);
    }
  });

  it("does not turn unavailable or incomplete reads into zero rent", async () => {
    for (const read of [
      async () => {
        throw new Error("RPC unavailable");
      },
      async () => ({ value: [] }),
    ]) {
      rpc.getMultipleAccounts.mockReturnValue({ send: read });
      await expect(quote([cost([]), cost([token])], 0)).rejects.toThrow(
        /RPC unavailable|Incomplete preparation account read/
      );
    }
  });
});
