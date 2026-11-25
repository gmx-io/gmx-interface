import { AccountRole, address, getU32Encoder, getU64Encoder, getU8Encoder, type Instruction } from "@solana/kit";

import { SOLANA_SYSTEM_PROGRAM_ID } from "config/gmsol/program";

import { copySolanaBytes } from "./bytes";

export const ASSOCIATED_TOKEN_PROGRAM_ID = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
// Same price as gmsol orders (the pinned WASM default): 50,000 micro-lamports per compute unit.
export const SOLANA_TRANSFER_COMPUTE_UNIT_PRICE = 50_000n;

// Solana instruction discriminators: SystemInstruction::Transfer, AssociatedTokenInstruction::CreateIdempotent and
// TokenInstruction::TransferChecked. The application build stubs @solana-program/system, so these are encoded here.
const SYSTEM_TRANSFER_INSTRUCTION = 2;
const ASSOCIATED_TOKEN_CREATE_IDEMPOTENT_INSTRUCTION = 1;
const TOKEN_TRANSFER_CHECKED_INSTRUCTION = 12;
const COMPUTE_BUDGET_SET_UNIT_LIMIT_INSTRUCTION = 2;
const COMPUTE_BUDGET_SET_UNIT_PRICE_INSTRUCTION = 3;

function joinBytes(...parts: ArrayLike<number>[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

export function systemTransferInstruction({
  owner,
  recipient,
  lamports,
}: {
  owner: string;
  recipient: string;
  lamports: bigint;
}): Instruction {
  return {
    programAddress: address(SOLANA_SYSTEM_PROGRAM_ID),
    accounts: [
      { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      { address: address(recipient), role: AccountRole.WRITABLE },
    ],
    data: joinBytes(
      Uint8Array.of(SYSTEM_TRANSFER_INSTRUCTION, 0, 0, 0),
      copySolanaBytes(getU64Encoder().encode(lamports))
    ),
  };
}

export function createAssociatedTokenAccountInstruction({
  payer,
  tokenAccount,
  recipient,
  mint,
  tokenProgram,
}: {
  payer: string;
  tokenAccount: string;
  recipient: string;
  mint: string;
  tokenProgram: string;
}): Instruction {
  return {
    programAddress: address(ASSOCIATED_TOKEN_PROGRAM_ID),
    accounts: [
      { address: address(payer), role: AccountRole.WRITABLE_SIGNER },
      { address: address(tokenAccount), role: AccountRole.WRITABLE },
      { address: address(recipient), role: AccountRole.READONLY },
      { address: address(mint), role: AccountRole.READONLY },
      { address: address(SOLANA_SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
      { address: address(tokenProgram), role: AccountRole.READONLY },
    ],
    data: Uint8Array.of(ASSOCIATED_TOKEN_CREATE_IDEMPOTENT_INSTRUCTION),
  };
}

export function tokenTransferCheckedInstruction({
  source,
  mint,
  destination,
  owner,
  amount,
  decimals,
  tokenProgram,
}: {
  source: string;
  mint: string;
  destination: string;
  owner: string;
  amount: bigint;
  decimals: number;
  tokenProgram: string;
}): Instruction {
  return {
    programAddress: address(tokenProgram),
    accounts: [
      { address: address(source), role: AccountRole.WRITABLE },
      { address: address(mint), role: AccountRole.READONLY },
      { address: address(destination), role: AccountRole.WRITABLE },
      { address: address(owner), role: AccountRole.READONLY_SIGNER },
    ],
    data: joinBytes(
      Uint8Array.of(TOKEN_TRANSFER_CHECKED_INSTRUCTION),
      copySolanaBytes(getU64Encoder().encode(amount)),
      copySolanaBytes(getU8Encoder().encode(decimals))
    ),
  };
}

/**
 * Wallets add their own compute budget instructions to a transaction that has none, which changes the message
 * the user reviewed. Setting both here keeps the wallet from rewriting the transfer.
 */
export function computeBudgetInstructions({
  units,
  microLamportsPerUnit,
}: {
  units: number;
  microLamportsPerUnit: bigint;
}) {
  return [
    {
      programAddress: address(COMPUTE_BUDGET_PROGRAM_ID),
      data: joinBytes(
        Uint8Array.of(COMPUTE_BUDGET_SET_UNIT_LIMIT_INSTRUCTION),
        copySolanaBytes(getU32Encoder().encode(units))
      ),
    },
    {
      programAddress: address(COMPUTE_BUDGET_PROGRAM_ID),
      data: joinBytes(
        Uint8Array.of(COMPUTE_BUDGET_SET_UNIT_PRICE_INSTRUCTION),
        copySolanaBytes(getU64Encoder().encode(microLamportsPerUnit))
      ),
    },
  ] satisfies Instruction[];
}
