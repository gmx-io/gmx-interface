import { describe, expect, it } from "vitest";

import { isSolanaInsufficientFunds } from "../transactionFailure";

const system = "11111111111111111111111111111111";
const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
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
