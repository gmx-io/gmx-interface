import { describe, expect, it } from "vitest";

import { SOLANA_SYSTEM_PROGRAM_ID as system, SOLANA_TOKEN_PROGRAM_ID as token } from "config/gmsol/program";

import type { SolanaRpc } from "../rpc";
import { isSolanaInsufficientFunds, readIsSolanaPayerUnfunded } from "../transactionFailure";

const custom = { InstructionError: [1, { Custom: 1 }] };

describe("Solana insufficient-funds attribution", () => {
  it.each([
    ["InsufficientFundsForFee", null, true],
    [{ InsufficientFundsForRent: { account_index: 0 } }, null, true],
    [custom, null, false],
    [
      custom,
      [
        `Program ${system} invoke [1]`,
        "Transfer: insufficient lamports 1, need 2",
        `Program ${system} failed: custom program error: 0x1`,
      ],
      true,
    ],
    [custom, [`Program ${token} invoke [1]`, "Transfer: insufficient lamports 1, need 2"], false],
    [
      custom,
      [
        `Program ${system} invoke [1]`,
        `Program ${system} success`,
        `Program ${token} invoke [1]`,
        "Transfer: insufficient lamports 1, need 2",
      ],
      false,
    ],
    [
      custom,
      [
        `Program ${token} invoke [1]`,
        `Program ${system} invoke [2]`,
        "Transfer: insufficient lamports 1, need 2",
        `Program ${system} failed: custom program error: 0x1`,
        `Program ${token} success`,
        `Program ${token} invoke [1]`,
        `Program ${token} failed: custom program error: 0x1`,
      ],
      false,
    ],
  ] as const)("classifies error %j with logs %j", (error, logs, expected) => {
    expect(isSolanaInsufficientFunds({ error, logs })).toBe(expected);
  });
});

const owner = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
// A system account with no data and no lamports: the shape a wallet leaves once it is swept.
const swept = { owner: system, executable: false, space: 0n, data: [""], lamports: 0n };
const rpcWithPayer = (payer: typeof swept | null): SolanaRpc =>
  ({ getMultipleAccounts: () => ({ send: async () => ({ value: [payer] }) }) }) as unknown as SolanaRpc;
const failingRpc = (): SolanaRpc =>
  ({
    getMultipleAccounts: () => ({
      send: async () => {
        throw new Error("node unavailable");
      },
    }),
  }) as unknown as SolanaRpc;

describe("Solana unfunded payer evidence", () => {
  it.each([
    // A named fee shortfall needs no account read.
    ["InsufficientFundsForFee", 15_000n, rpcWithPayer(swept), false],
    // Without a fee there is no shortfall to attribute.
    ["AccountNotFound", 0n, rpcWithPayer(swept), false],
    ["AccountNotFound", 15_000n, rpcWithPayer(swept), true],
    // The account was already reaped, so it does not exist at all.
    ["AccountNotFound", 15_000n, rpcWithPayer(null), true],
    ["InvalidAccountForFee", 15_000n, rpcWithPayer(swept), true],
    // A funded payer is a node behind the blockhash, not a shortfall.
    ["AccountNotFound", 15_000n, rpcWithPayer({ ...swept, lamports: 1n }), false],
    ["AccountNotFound", 15_000n, rpcWithPayer({ ...swept, owner: token }), false],
    // Diagnostics must never turn an unverifiable payer into a shortfall.
    ["AccountNotFound", 15_000n, failingRpc(), false],
    // Only missing payer shapes are attributed.
    [custom, 15_000n, rpcWithPayer(swept), false],
  ] as const)("reads %s with fee %s as unfunded: %s", async (error, fee, rpc, expected) => {
    const unfunded = await readIsSolanaPayerUnfunded({
      failure: { error, logs: null },
      rpc,
      owner,
      minContextSlot: 1n,
      fee,
    });
    expect(unfunded).toBe(expected);
  });
});
