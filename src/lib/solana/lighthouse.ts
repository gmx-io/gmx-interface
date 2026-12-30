import { address, type Instruction } from "@solana/kit";

import { SOLANA_LIGHTHOUSE_PROGRAM_ID } from "config/gmsol/program";
import { copySolanaBytes } from "lib/solana/bytes";
import { InstructionReader } from "lib/solana/instructionReader";

export const LIGHTHOUSE_PROGRAM = address(SOLANA_LIGHTHOUSE_PROGRAM_ID);

function requireLighthouse(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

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

function readCompactU64(reader: InstructionReader) {
  let value = 0n;
  for (let i = 0; i < 10; i++) {
    const byte = reader.uint(1);
    requireLighthouse(i < 9 || byte <= 1n, "Invalid Lighthouse compact integer");
    value |= (byte & 127n) << BigInt(i * 7);
    if (byte < 128n) {
      requireLighthouse(i === 0 || byte !== 0n, "Noncanonical Lighthouse compact integer");
      return value;
    }
  }
  throw new Error("Invalid Lighthouse compact integer");
}

function readEnumOrdinal(reader: InstructionReader, count: bigint) {
  const value = reader.uint(1);
  requireLighthouse(value < count, "Unsupported Lighthouse assertion encoding");
  return value;
}

/** Accept only additive, read-only Lighthouse assertions over accounts the transaction already uses. */
export function validateSolanaLighthouseInstruction(ix: Instruction, originalAccounts: ReadonlySet<string>) {
  requireLighthouse(
    ix.accounts?.length === 1 && originalAccounts.has(ix.accounts[0].address),
    "Unexpected Lighthouse assertion account"
  );
  const reader = new InstructionReader(ix.data ? copySolanaBytes(ix.data) : new Uint8Array());
  const instruction = reader.uint(1);
  requireLighthouse(
    instruction === LIGHTHOUSE_INSTRUCTION.assertAccountInfoMulti ||
      instruction === LIGHTHOUSE_INSTRUCTION.assertTokenAccountMulti,
    "Unsupported Lighthouse instruction"
  );
  readEnumOrdinal(reader, LIGHTHOUSE_LOG_LEVEL_COUNT); // Borsh LogLevel ordinal, not its Rust repr(u8) value.
  const count = readCompactU64(reader);
  requireLighthouse(count > 0n && count <= BigInt(reader.bytes.length), "Invalid Lighthouse assertion count");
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
