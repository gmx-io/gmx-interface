import { getCompiledTransactionMessageEncoder, type ReadonlyUint8Array } from "@solana/kit";

import { copySolanaBytes, isSameSolanaBytes } from "lib/solana/bytes";
import { LIGHTHOUSE_PROGRAM, validateSolanaLighthouseInstruction } from "lib/solana/lighthouse";

import type { GmsolTransactionPlan } from "./types";
import { decodeGmsolTransaction, requireGmsol } from "./validateTransaction";

type CompiledMessage = ReturnType<typeof decodeGmsolTransaction>["compiled"];

const MESSAGE_ERROR = "Wallet returned a different transaction message";

const getSortedTableLookups = (message: CompiledMessage) =>
  (message.addressTableLookups ?? [])
    .map((lookup) => ({
      table: lookup.lookupTableAddress,
      writable: [...lookup.writableIndexes].sort((a, b) => a - b),
      readonly: [...lookup.readonlyIndexes].sort((a, b) => a - b),
    }))
    .sort((a, b) => a.table.localeCompare(b.table));

function addsOneStaticAccount(before: CompiledMessage, after: CompiledMessage) {
  return (
    !before.staticAccounts.includes(LIGHTHOUSE_PROGRAM) &&
    after.staticAccounts.length === before.staticAccounts.length + 1 &&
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

function addsLighthouseAsReadonly(before: CompiledMessage, after: CompiledMessage) {
  return (
    after.header.numReadonlyNonSignerAccounts === before.header.numReadonlyNonSignerAccounts + 1 &&
    after.staticAccounts.indexOf(LIGHTHOUSE_PROGRAM) >=
      after.staticAccounts.length - after.header.numReadonlyNonSignerAccounts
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

/** Accept only additive, read-only Lighthouse assertions around an otherwise identical transaction. */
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
    return { transaction: signed.tx, hasAssertions: false };

  const before = original.compiled;
  const after = signed.compiled;
  requireGmsol(
    addsOneStaticAccount(before, after) &&
      keepsAccountPermissions(before, after) &&
      addsLighthouseAsReadonly(before, after) &&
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
        isSameSolanaBytes(
          ix.data ? copySolanaBytes(ix.data) : new Uint8Array(),
          expected.data ? copySolanaBytes(expected.data) : new Uint8Array()
        ),
      MESSAGE_ERROR
    );
  }
  requireGmsol(assertions > 0 && index === original.message.instructions.length, MESSAGE_ERROR);
  return { transaction: signed.tx, hasAssertions: true };
}
