import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";

import { SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID } from "config/gmsol/program";

import {
  createAssociatedTokenAccountInstruction,
  systemTransferInstruction,
  tokenTransferCheckedInstruction,
} from "../transferInstructions";

const owner = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const recipient = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const tokenAccount = "B1LzYk4xL8hP7q8fvbYHTQAFddF8eRzKQF3AMiKQb2wL";

describe("solana transfer instructions", () => {
  it("encodes a system transfer and a checked SPL transfer the wallet signs", () => {
    const sol = systemTransferInstruction({ owner, recipient, lamports: 1_500_000_000n });
    expect(sol.programAddress).toBe(address("11111111111111111111111111111111"));
    expect(sol.accounts?.map((account) => [account.address, account.role])).toEqual([
      [owner, 3],
      [recipient, 1],
    ]);
    // u32 Instruction::Transfer (2) + u64 lamports, little endian.
    expect(Array.from((sol.data ?? []) as ArrayLike<number>)).toEqual([2, 0, 0, 0, 0, 47, 104, 89, 0, 0, 0, 0]);

    const spl = tokenTransferCheckedInstruction({
      source: tokenAccount,
      mint,
      destination: recipient,
      owner,
      amount: 25_000_000n,
      decimals: 6,
      tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    });
    expect(spl.programAddress).toBe(address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"));
    expect(Array.from((spl.data ?? []) as ArrayLike<number>)).toEqual([12, 64, 120, 125, 1, 0, 0, 0, 0, 6]);
  });

  it("creates a missing recipient token account idempotently", () => {
    const create = createAssociatedTokenAccountInstruction({
      payer: owner,
      tokenAccount,
      recipient,
      mint,
      tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    });
    expect(create.programAddress).toBe(address(SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID));
    expect(Array.from((create.data ?? []) as ArrayLike<number>)).toEqual([1]);
    expect(create.accounts?.map((account) => account.role)).toEqual([3, 1, 0, 0, 0, 0]);
  });
});
