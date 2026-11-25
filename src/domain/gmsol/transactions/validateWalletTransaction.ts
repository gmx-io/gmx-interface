import { getCompiledTransactionMessageEncoder, type Instruction, type ReadonlyUint8Array } from "@solana/kit";

import { SOLANA_COMPUTE_BUDGET_PROGRAM_ID } from "config/gmsol/program";
import { copySolanaBytes, isSameSolanaBytes } from "lib/solana/bytes";
import { InstructionReader as GmsolInstructionReader } from "lib/solana/instructionReader";
import { LIGHTHOUSE_PROGRAM, validateSolanaLighthouseInstruction } from "lib/solana/lighthouse";

import type { GmsolTransactionPlan } from "./types";
import { assertComputeBudgetInstruction, decodeGmsolTransaction, requireGmsol } from "./validateTransaction";

type CompiledMessage = ReturnType<typeof decodeGmsolTransaction>["compiled"];

const MESSAGE_ERROR = "Wallet returned a different transaction message";
// Solana charges and runs a higher limit as SOLANA_MAX_COMPUTE_UNITS, so a wallet can add to a plan already at that cap.
const MAX_WALLET_COMPUTE_UNITS = 2n ** 32n - 1n;

const getInstructionData = (ix: Instruction) => (ix.data ? copySolanaBytes(ix.data) : new Uint8Array());

const getSortedTableLookups = (message: CompiledMessage) =>
  (message.addressTableLookups ?? [])
    .map((lookup) => ({
      table: lookup.lookupTableAddress,
      writable: [...lookup.writableIndexes].sort((a, b) => a - b),
      readonly: [...lookup.readonlyIndexes].sort((a, b) => a - b),
    }))
    .sort((a, b) => a.table.localeCompare(b.table));

function readComputeBudget(ix: Instruction) {
  const reader = new GmsolInstructionReader(getInstructionData(ix));
  const accounts = (ix.accounts ?? []).map((account) => account.address);
  const budget = assertComputeBudgetInstruction(
    reader,
    accounts,
    { limit: false, price: false },
    MAX_WALLET_COMPUTE_UNITS
  );
  reader.end();
  return budget;
}

// A lower price only lands later. A lower limit can run out on chain after the simulation passed, and that costs a fee.
function isAllowedComputeBudget(signed: Instruction, expected: Instruction) {
  const { kind, units } = readComputeBudget(signed);
  const planned = readComputeBudget(expected);
  return kind === planned.kind && (units ?? 0n) >= (planned.units ?? 0n);
}

const hasLighthouse = (message: CompiledMessage) => message.staticAccounts.includes(LIGHTHOUSE_PROGRAM);

function addsOnlyLighthouse(before: CompiledMessage, after: CompiledMessage) {
  return (
    !hasLighthouse(before) &&
    after.staticAccounts.length === before.staticAccounts.length + Number(hasLighthouse(after)) &&
    new Set(after.staticAccounts).size === after.staticAccounts.length
  );
}

function keepsAccountPermissions(before: CompiledMessage, after: CompiledMessage) {
  return before.staticAccounts.every((key, i) => {
    const j = after.staticAccounts.indexOf(key);
    return (
      j >= 0 &&
      i < before.staticAccounts.length - before.header.numReadonlyNonSignerAccounts ===
        j < after.staticAccounts.length - after.header.numReadonlyNonSignerAccounts
    );
  });
}

function keepsLighthouseReadonly(before: CompiledMessage, after: CompiledMessage) {
  return (
    after.header.numReadonlyNonSignerAccounts ===
      before.header.numReadonlyNonSignerAccounts + Number(hasLighthouse(after)) &&
    (!hasLighthouse(after) ||
      after.staticAccounts.indexOf(LIGHTHOUSE_PROGRAM) >=
        after.staticAccounts.length - after.header.numReadonlyNonSignerAccounts)
  );
}

function keepsLookupTables(before: CompiledMessage, after: CompiledMessage) {
  return JSON.stringify(getSortedTableLookups(before)) === JSON.stringify(getSortedTableLookups(after));
}

function isCanonicalMessage(message: CompiledMessage, messageBytes: ReadonlyUint8Array) {
  return isSameSolanaBytes(
    copySolanaBytes(getCompiledTransactionMessageEncoder().encode(message)),
    copySolanaBytes(messageBytes)
  );
}

/** Accept only added read-only Lighthouse assertions and a changed compute budget in an otherwise identical transaction. */
export function validateGmsolWalletTransaction({
  originalBytes,
  signedBytes,
  plan,
}: {
  originalBytes: Uint8Array;
  signedBytes: Uint8Array;
  plan: GmsolTransactionPlan;
}) {
  const original = decodeGmsolTransaction(originalBytes, plan);
  const signed = decodeGmsolTransaction(signedBytes, plan);
  if (isSameSolanaBytes(copySolanaBytes(original.tx.messageBytes), copySolanaBytes(signed.tx.messageBytes)))
    return { transaction: signed.tx, isChangedByWallet: false };

  const before = original.compiled;
  const after = signed.compiled;
  requireGmsol(
    addsOnlyLighthouse(before, after) &&
      keepsAccountPermissions(before, after) &&
      keepsLighthouseReadonly(before, after) &&
      keepsLookupTables(before, after) &&
      isCanonicalMessage(after, signed.tx.messageBytes),
    MESSAGE_ERROR
  );
  const originalAccounts = new Set<string>([
    ...before.staticAccounts,
    ...[...original.message.instructions].flatMap((ix) => (ix.accounts ?? []).map((account) => account.address)),
  ]);
  let index = 0;
  let assertions = 0;
  for (const ix of signed.message.instructions) {
    if (ix.programAddress === LIGHTHOUSE_PROGRAM) {
      validateSolanaLighthouseInstruction(ix, originalAccounts);
      assertions++;
      continue;
    }
    const expected = original.message.instructions[index++];
    requireGmsol(
      expected &&
        ix.programAddress === expected.programAddress &&
        JSON.stringify(ix.accounts ?? []) === JSON.stringify(expected.accounts ?? []) &&
        (ix.programAddress === SOLANA_COMPUTE_BUDGET_PROGRAM_ID
          ? isAllowedComputeBudget(ix, expected)
          : isSameSolanaBytes(getInstructionData(ix), getInstructionData(expected))),
      MESSAGE_ERROR
    );
  }
  requireGmsol(
    assertions > 0 === hasLighthouse(after) && index === original.message.instructions.length,
    MESSAGE_ERROR
  );
  return { transaction: signed.tx, isChangedByWallet: true };
}
