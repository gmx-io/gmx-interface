import { getAddressDecoder, getBase64Encoder } from "@solana/kit";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID, SOLANA_SYSTEM_PROGRAM_ID } from "config/gmsol/program";
import { getGmsolPda } from "domain/gmsol/transactions/addresses";
import {
  decodeSolanaReferralCodeBytes,
  SOLANA_REFERRAL_CODE_BYTE_LENGTH,
} from "domain/referrals/solana/solanaReferralCode";
import { copySolanaBytes } from "lib/solana/bytes";

const DISCRIMINATOR_BYTES = 8;
const PUBKEY_BYTES = 32;
const U64_BYTES = 8;
const U128_BYTES = 16;
const MAX_RANK = 15;

export const STORE_DISCRIMINATOR = [130, 48, 247, 244, 182, 191, 30, 26] as const;
export const USER_HEADER_DISCRIMINATOR = [12, 78, 211, 244, 225, 77, 209, 249] as const;
export const REFERRAL_CODE_V2_DISCRIMINATOR = [46, 159, 206, 18, 84, 48, 60, 0] as const;

// Store zero-copy offsets (including 8-byte Anchor discriminator), verified against programs/store/src/states/store.rs & gt.rs.
const STORE_MIN_SIZE = 9_208;
const STORE_REFERRED_DISCOUNT_OFFSET = 8 + 6_064 + 16; // 6_088
const STORE_GT_OFFSET = 8 + 8_112; // 8_120

const GT_LAYOUT = {
  decimals: STORE_GT_OFFSET + 0,
  maxRank: STORE_GT_OFFSET + 160,
  ranks: STORE_GT_OFFSET + 168,
  orderFeeDiscountFactors: STORE_GT_OFFSET + 288,
  referralRewardFactors: STORE_GT_OFFSET + 544,
} as const;

// UserHeader zero-copy offsets (including 8-byte discriminator), verified against programs/store/src/states/user.rs.
export const USER_HEADER_ACCOUNT_SIZE = 520;
const USER_INITIALIZED_BIT = 1;
const USER_LAYOUT = {
  flags: 8 + 2,
  owner: 8 + 16,
  store: 8 + 48,
  referrer: 8 + 80,
  referralCodePda: 8 + 80 + 32,
  gtRank: 8 + 224,
} as const;

// ReferralCodeV2 zero-copy offsets (including 8-byte discriminator), verified against programs/store/src/states/user.rs.
export const REFERRAL_CODE_V2_ACCOUNT_SIZE = 178;
const REFERRAL_CODE_LAYOUT = {
  code: 8 + 2,
  codeBytes: SOLANA_REFERRAL_CODE_BYTE_LENGTH,
  store: 8 + 10,
  owner: 8 + 42,
} as const;

export type EncodedSolanaAccount = {
  owner: string;
  executable: boolean;
  lamports?: bigint;
  space?: bigint;
  rentEpoch?: bigint;
  data: readonly [string, "base64"] | Uint8Array;
};

export type GmsolStoreReferralState = {
  decimals: number;
  maxRank: number;
  /** Thresholds for tiers 1..maxRank (length = maxRank) */
  ranks: bigint[];
  /** 1e20-scaled VIP order fee discount factors for tiers 0..maxRank (length = maxRank + 1) */
  orderFeeDiscountFactors: bigint[];
  /** 1e20-scaled referral reward factors for tiers 0..maxRank (length = maxRank + 1) */
  referralRewardFactors: bigint[];
  /** 1e20-scaled referred trader fee discount factor from `Store.factor` (10% = 1e19) */
  orderFeeDiscountForReferredUser: bigint;
};

export type GmsolUserReferralHeader = {
  owner: string;
  store: string;
  /** Referrer's wallet owner address (`undefined` when unset / System Program pubkey) */
  referrer: string | undefined;
  /** Own `ReferralCodeV2` PDA (`undefined` when unset / System Program pubkey) */
  referralCodeAddress: string | undefined;
  gtRank: number;
};

export type GmsolDecodedReferralCodeV2 = {
  code: string;
  store: string;
  owner: string;
};

export function decodeBase64AccountBytes(data: readonly [string, "base64"] | Uint8Array): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  const encoded = getBase64Encoder().encode(data[0]);
  return copySolanaBytes(encoded);
}

function readU128LE(view: DataView, offset: number): bigint {
  const lo = view.getBigUint64(offset, true);
  const hi = view.getBigUint64(offset + U64_BYTES, true);
  return (hi << 64n) | lo;
}

function readPubkey(bytes: Uint8Array, offset: number): string {
  return getAddressDecoder().decode(bytes.subarray(offset, offset + PUBKEY_BYTES));
}

function hasDiscriminator(bytes: Uint8Array, discriminator: readonly number[]): boolean {
  if (bytes.length < DISCRIMINATOR_BYTES) return false;
  return discriminator.every((value, index) => bytes[index] === value);
}

function optionalPubkey(pubkey: string): string | undefined {
  return pubkey === SOLANA_SYSTEM_PROGRAM_ID ? undefined : pubkey;
}

export function getGmsolReferralCodeAddress(codeBytes: Uint8Array, storeAddress = GMSOL_STORE_ADDRESS) {
  if (codeBytes.length !== SOLANA_REFERRAL_CODE_BYTE_LENGTH) {
    throw new Error(`Referral code seed must be ${SOLANA_REFERRAL_CODE_BYTE_LENGTH} bytes`);
  }
  return getGmsolPda("referral_code", [storeAddress], [codeBytes]);
}

export function decodeGmsolStoreReferralState(account: EncodedSolanaAccount): GmsolStoreReferralState {
  const bytes = decodeBase64AccountBytes(account.data);
  if (account.owner !== GMSOL_STORE_PROGRAM_ID || account.executable || bytes.length < STORE_MIN_SIZE) {
    throw new Error("Invalid Solana Store account");
  }
  if (!hasDiscriminator(bytes, STORE_DISCRIMINATOR)) {
    throw new Error("Invalid Solana Store discriminator");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const decimals = view.getUint8(GT_LAYOUT.decimals);
  const maxRankRaw = Number(view.getBigUint64(GT_LAYOUT.maxRank, true));
  if (!Number.isInteger(maxRankRaw) || maxRankRaw < 0 || maxRankRaw > MAX_RANK) {
    throw new Error(`Invalid Solana Store GT max_rank: ${maxRankRaw}`);
  }

  const ranks: bigint[] = [];
  for (let i = 0; i < maxRankRaw; i++) {
    ranks.push(view.getBigUint64(GT_LAYOUT.ranks + i * U64_BYTES, true));
  }

  const orderFeeDiscountFactors: bigint[] = [];
  const referralRewardFactors: bigint[] = [];
  for (let i = 0; i <= maxRankRaw; i++) {
    orderFeeDiscountFactors.push(readU128LE(view, GT_LAYOUT.orderFeeDiscountFactors + i * U128_BYTES));
    referralRewardFactors.push(readU128LE(view, GT_LAYOUT.referralRewardFactors + i * U128_BYTES));
  }

  return {
    decimals,
    maxRank: maxRankRaw,
    ranks,
    orderFeeDiscountFactors,
    referralRewardFactors,
    orderFeeDiscountForReferredUser: readU128LE(view, STORE_REFERRED_DISCOUNT_OFFSET),
  };
}

export function decodeGmsolUserHeader(
  account: EncodedSolanaAccount,
  expected?: { owner: string; store: string }
): GmsolUserReferralHeader | undefined {
  const bytes = decodeBase64AccountBytes(account.data);
  if (
    account.owner !== GMSOL_STORE_PROGRAM_ID ||
    account.executable ||
    bytes.length !== USER_HEADER_ACCOUNT_SIZE ||
    !hasDiscriminator(bytes, USER_HEADER_DISCRIMINATOR)
  ) {
    throw new Error("Invalid Solana UserHeader account");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = view.getUint8(USER_LAYOUT.flags);
  if ((flags & USER_INITIALIZED_BIT) === 0) {
    return undefined;
  }

  const owner = readPubkey(bytes, USER_LAYOUT.owner);
  const store = readPubkey(bytes, USER_LAYOUT.store);
  if (expected && (owner !== expected.owner || store !== expected.store)) {
    throw new Error("Solana UserHeader owner or store mismatch");
  }

  return {
    owner,
    store,
    referrer: optionalPubkey(readPubkey(bytes, USER_LAYOUT.referrer)),
    referralCodeAddress: optionalPubkey(readPubkey(bytes, USER_LAYOUT.referralCodePda)),
    gtRank: view.getUint8(USER_LAYOUT.gtRank),
  };
}

export function decodeGmsolReferralCodeV2(
  account: EncodedSolanaAccount,
  expected?: { store?: string; owner?: string }
): GmsolDecodedReferralCodeV2 {
  const bytes = decodeBase64AccountBytes(account.data);
  if (
    account.owner !== GMSOL_STORE_PROGRAM_ID ||
    account.executable ||
    bytes.length !== REFERRAL_CODE_V2_ACCOUNT_SIZE ||
    !hasDiscriminator(bytes, REFERRAL_CODE_V2_DISCRIMINATOR)
  ) {
    throw new Error("Invalid Solana ReferralCodeV2 account");
  }

  const store = readPubkey(bytes, REFERRAL_CODE_LAYOUT.store);
  const owner = readPubkey(bytes, REFERRAL_CODE_LAYOUT.owner);
  if (expected?.store && store !== expected.store) {
    throw new Error("Solana ReferralCodeV2 store mismatch");
  }
  if (expected?.owner && owner !== expected.owner) {
    throw new Error("Solana ReferralCodeV2 owner mismatch");
  }

  const rawCode = bytes.subarray(
    REFERRAL_CODE_LAYOUT.code,
    REFERRAL_CODE_LAYOUT.code + REFERRAL_CODE_LAYOUT.codeBytes
  );
  const code = decodeSolanaReferralCodeBytes(rawCode);
  if (!code) {
    throw new Error("Invalid Solana ReferralCodeV2 empty code");
  }

  return { code, store, owner };
}
