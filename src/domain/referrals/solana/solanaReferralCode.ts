import { t } from "@lingui/macro";

export const SOLANA_MAX_REFERRAL_CODE_LENGTH = 12;
export const SOLANA_REFERRAL_CODE_BYTE_LENGTH = 8;

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const SOLANA_REFERRAL_CODE_REGEX = /^[1-9A-HJ-NP-Za-km-z]+$/;
const MAX_U64 = (1n << 64n) - 1n;

const BASE58_CHAR_INDEX = new Map<string, bigint>(
  Array.from(BASE58_ALPHABET, (char, index) => [char, BigInt(index)])
);

function decodeCanonicalBase58U64(code: string): bigint | undefined {
  if (!code || code.length > SOLANA_MAX_REFERRAL_CODE_LENGTH || code.startsWith("1")) {
    return undefined;
  }
  if (!SOLANA_REFERRAL_CODE_REGEX.test(code)) {
    return undefined;
  }

  let value = 0n;
  for (const char of code) {
    const digit = BASE58_CHAR_INDEX.get(char);
    if (digit === undefined) {
      return undefined;
    }
    value = value * 58n + digit;
    if (value > MAX_U64) {
      return undefined;
    }
  }

  return value > 0n ? value : undefined;
}

/**
 * Encodes a canonical Base58 Solana referral code into the 8-byte left-zero-padded
 * `[u8; 8]` array expected by `gmsol-store` (`ReferralCodeV2`).
 * Pure TypeScript + BigInt so it is safe outside `src/domain/gmsol` and `src/lib/solana`.
 */
export function encodeSolanaReferralCodeBytes(code: string): Uint8Array | undefined {
  const trimmed = code.trim();
  const value = decodeCanonicalBase58U64(trimmed);
  if (value === undefined) {
    return undefined;
  }

  const out = new Uint8Array(SOLANA_REFERRAL_CODE_BYTE_LENGTH);
  let remaining = value;
  for (let index = SOLANA_REFERRAL_CODE_BYTE_LENGTH - 1; index >= 0 && remaining > 0n; index--) {
    out[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return out;
}

/**
 * Decodes an 8-byte `ReferralCodeV2.code` slice into its canonical Base58 string
 * (stripping leading `0x00` padding bytes, returning `undefined` for an all-zero slice).
 */
export function decodeSolanaReferralCodeBytes(bytes: Uint8Array): string | undefined {
  if (bytes.length !== SOLANA_REFERRAL_CODE_BYTE_LENGTH) {
    return undefined;
  }

  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  if (value === 0n) {
    return undefined;
  }

  const chars: string[] = [];
  let remaining = value;
  while (remaining > 0n) {
    const remainder = Number(remaining % 58n);
    chars.push(BASE58_ALPHABET[remainder]!);
    remaining /= 58n;
  }
  chars.reverse();
  return chars.join("");
}

export function isValidSolanaReferralCode(value: string | null | undefined): value is string {
  if (!value) {
    return false;
  }
  return encodeSolanaReferralCodeBytes(value) !== undefined;
}

export function getSolanaReferralCodeValidationError(value: string): string {
  if (!value) return "";

  const trimmedValue = value.trim();
  if (!trimmedValue) return "";

  // Named like the EVM placeholder so existing translations apply
  const MAX_REFERRAL_CODE_LENGTH = SOLANA_MAX_REFERRAL_CODE_LENGTH;
  if (trimmedValue.length > MAX_REFERRAL_CODE_LENGTH) {
    return t`Max ${MAX_REFERRAL_CODE_LENGTH} characters`;
  }

  if (!SOLANA_REFERRAL_CODE_REGEX.test(trimmedValue)) {
    return t`Only letters and numbers, without 0, O, I and l`;
  }

  if (trimmedValue.startsWith("1")) {
    return t`Referral code cannot start with 1`;
  }

  if (encodeSolanaReferralCodeBytes(trimmedValue) === undefined) {
    return t`Referral code exceeds the 8-byte limit`;
  }

  return "";
}
