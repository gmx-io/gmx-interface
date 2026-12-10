import { address, getCompiledTransactionMessageEncoder, type Instruction, type ReadonlyUint8Array } from "@solana/kit";

import { SOLANA_COMPUTE_BUDGET_PROGRAM_ID, SOLANA_LIGHTHOUSE_PROGRAM_ID } from "config/gmsol/program";
import { copySolanaBytes, isSameSolanaBytes } from "lib/solana/bytes";

import { GmsolInstructionReader } from "./decodeInstruction";
import type { GmsolTransactionPlan } from "./types";
import { assertComputeBudgetInstruction, decodeGmsolTransaction, requireGmsol } from "./validateTransaction";

type CompiledMessage = ReturnType<typeof decodeGmsolTransaction>["compiled"];

const LIGHTHOUSE_PROGRAM = address(SOLANA_LIGHTHOUSE_PROGRAM_ID);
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

// Lighthouse ABI at Jac0xb/lighthouse 4c579479: Borsh enums and unsigned LEB128 vectors/CompactU64.
const LIGHTHOUSE_INSTRUCTION = { assertAccountInfoMulti: 6n, assertTokenAccountMulti: 10n } as const;
const LIGHTHOUSE_LOG_LEVEL_COUNT = 7n;
const LIGHTHOUSE_ASSERTION_FIELD_COUNT = 9n;
const LIGHTHOUSE_ACCOUNT_INFO_FIELD = {
  lamports: 0n,
  dataLength: 1n,
  owner: 2n,
  knownOwner: 3n,
  rentEpoch: 4n,
  isSigner: 5n,
  isWritable: 6n,
  executable: 7n,
  verifyDatahash: 8n,
} as const;
const LIGHTHOUSE_TOKEN_ACCOUNT_FIELD = {
  mint: 0n,
  owner: 1n,
  amount: 2n,
  delegate: 3n,
  state: 4n,
  isNative: 5n,
  delegatedAmount: 6n,
  closeAuthority: 7n,
  tokenAccountOwnerIsDerived: 8n,
} as const;
const LIGHTHOUSE_KNOWN_PROGRAM_COUNT = 9n;
const LIGHTHOUSE_INTEGER_OPERATOR_COUNT = 8n;
const LIGHTHOUSE_EQUATABLE_OPERATOR_COUNT = 2n;

function readCompactU64(reader: GmsolInstructionReader) {
  let value = 0n;
  for (let i = 0; i < 10; i++) {
    const byte = reader.uint(1);
    requireGmsol(i < 9 || byte <= 1n, "Invalid Lighthouse compact integer");
    value |= (byte & 127n) << BigInt(i * 7);
    if (byte < 128n) {
      requireGmsol(i === 0 || byte !== 0n, "Noncanonical Lighthouse compact integer");
      return value;
    }
  }
  throw new Error("Invalid Lighthouse compact integer");
}

function readEnumOrdinal(reader: GmsolInstructionReader, count: bigint) {
  const value = reader.uint(1);
  requireGmsol(value < count, "Unsupported Lighthouse assertion encoding");
  return value;
}

function validateLighthouseAssertion(ix: Instruction, originalAccounts: Set<string>) {
  requireGmsol(
    ix.accounts?.length === 1 && originalAccounts.has(ix.accounts[0].address),
    "Unexpected Lighthouse assertion account"
  );
  const reader = new GmsolInstructionReader(getInstructionData(ix));
  const instruction = reader.uint(1);
  requireGmsol(
    instruction === LIGHTHOUSE_INSTRUCTION.assertAccountInfoMulti ||
      instruction === LIGHTHOUSE_INSTRUCTION.assertTokenAccountMulti,
    "Unsupported Lighthouse instruction"
  );
  readEnumOrdinal(reader, LIGHTHOUSE_LOG_LEVEL_COUNT); // Borsh LogLevel ordinal, not its Rust repr(u8) value.
  const count = readCompactU64(reader);
  requireGmsol(count > 0n && count <= BigInt(reader.bytes.length), "Invalid Lighthouse assertion count");
  for (let i = 0n; i < count; i++) {
    const field = readEnumOrdinal(reader, LIGHTHOUSE_ASSERTION_FIELD_COUNT);
    if (instruction === LIGHTHOUSE_INSTRUCTION.assertAccountInfoMulti) {
      if (field === LIGHTHOUSE_ACCOUNT_INFO_FIELD.verifyDatahash) {
        reader.read(32); // VerifyDatahash: expected hash, start and length.
        readCompactU64(reader);
        readCompactU64(reader);
        continue;
      }
      if (field === LIGHTHOUSE_ACCOUNT_INFO_FIELD.owner) reader.read(32);
      else if (field === LIGHTHOUSE_ACCOUNT_INFO_FIELD.knownOwner)
        readEnumOrdinal(reader, LIGHTHOUSE_KNOWN_PROGRAM_COUNT);
      else if (field >= LIGHTHOUSE_ACCOUNT_INFO_FIELD.isSigner) reader.boolean();
      else reader.read(8);
      readEnumOrdinal(
        reader,
        field === LIGHTHOUSE_ACCOUNT_INFO_FIELD.lamports ||
          field === LIGHTHOUSE_ACCOUNT_INFO_FIELD.dataLength ||
          field === LIGHTHOUSE_ACCOUNT_INFO_FIELD.rentEpoch
          ? LIGHTHOUSE_INTEGER_OPERATOR_COUNT
          : LIGHTHOUSE_EQUATABLE_OPERATOR_COUNT
      );
    } else {
      // TokenAccountOwnerIsDerived has no payload.
      if (field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.tokenAccountOwnerIsDerived) continue;
      if (field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.mint || field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.owner)
        reader.read(32);
      else if (
        field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.delegate ||
        field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.closeAuthority
      )
        reader.option(() => reader.read(32));
      else if (field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.isNative) reader.option(() => reader.read(8));
      else reader.read(field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.state ? 1 : 8);
      readEnumOrdinal(
        reader,
        field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.amount ||
          field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.state ||
          field === LIGHTHOUSE_TOKEN_ACCOUNT_FIELD.delegatedAmount
          ? LIGHTHOUSE_INTEGER_OPERATOR_COUNT
          : LIGHTHOUSE_EQUATABLE_OPERATOR_COUNT
      );
    }
  }
  reader.end();
}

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
  plan: Pick<GmsolTransactionPlan, "owner" | "lookupTables" | "recentBlockhash" | "lastValidBlockHeight">;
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
      validateLighthouseAssertion(ix, originalAccounts);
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
