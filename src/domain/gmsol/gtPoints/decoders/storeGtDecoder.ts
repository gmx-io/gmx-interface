import { getAddressDecoder, getBase58Decoder, getBase64Encoder } from "@solana/kit";

import { GMSOL_STORE_PROGRAM_ID, SOLANA_SYSTEM_PROGRAM_ID } from "config/gmsol/program";
import { copySolanaBytes } from "lib/solana/bytes";

const DISCRIMINATOR_BYTES = 8;
const PUBKEY_BYTES = 32;
const U64_BYTES = 8;
const U128_BYTES = 16;
const MAX_RANK = 15;

export const STORE_DISCRIMINATOR = [130, 48, 247, 244, 182, 191, 30, 26] as const;
export const USER_HEADER_DISCRIMINATOR = [12, 78, 211, 244, 225, 77, 209, 249] as const;
export const REFERRAL_CODE_V2_DISCRIMINATOR = [46, 159, 206, 18, 84, 48, 60, 0] as const;
export const GLV_DISCRIMINATOR = [136, 174, 157, 179, 203, 155, 156, 243] as const;

// Store layout offsets (including 8-byte Anchor discriminator), verified against programs/store/src/states/store.rs & gt.rs.
const STORE_MIN_SIZE = 9_208;
const STORE_REFERRED_DISCOUNT_OFFSET = 8 + 6_064 + 16; // 6_088
const STORE_GT_OFFSET = 8 + 8_112; // 8_120

const GT_LAYOUT = {
  decimals: STORE_GT_OFFSET + 0,
  lastMintedAt: STORE_GT_OFFSET + 8,
  totalMinted: STORE_GT_OFFSET + 16,
  growStepAmount: STORE_GT_OFFSET + 24,
  growSteps: STORE_GT_OFFSET + 32,
  supply: STORE_GT_OFFSET + 40,
  lastCumulativeInvCostFactorTs: STORE_GT_OFFSET + 48,
  gtVault: STORE_GT_OFFSET + 56,
  cumulativeInvCostFactor: STORE_GT_OFFSET + 64,
  mintingCostGrowFactor: STORE_GT_OFFSET + 80,
  mintingCost: STORE_GT_OFFSET + 96,
  exchangeTimeWindow: STORE_GT_OFFSET + 144,
  maxRank: STORE_GT_OFFSET + 160,
  ranks: STORE_GT_OFFSET + 168,
  orderFeeDiscountFactors: STORE_GT_OFFSET + 288,
  referralRewardFactors: STORE_GT_OFFSET + 544,
} as const;

// UserHeader layout offsets (including 8-byte discriminator), verified against programs/store/src/states/user.rs.
export const USER_HEADER_ACCOUNT_SIZE = 520;
const USER_INITIALIZED_BIT = 1;
const USER_LAYOUT = {
  flags: 8 + 2,
  owner: 8 + 16,
  store: 8 + 48,
  referrer: 8 + 80,
  referralCodePda: 8 + 80 + 32,
  gtRank: 8 + 224,
  gtLastMintedAt: 8 + 224 + 8,
  gtTotalMinted: 8 + 224 + 16,
  gtAmount: 8 + 224 + 24,
  gtPaidFeeValue: 8 + 224 + 64,
  gtMintedFeeValue: 8 + 224 + 80,
} as const;

// ReferralCodeV2 layout offsets (including 8-byte discriminator), verified against programs/store/src/states/user.rs.
export const REFERRAL_CODE_V2_ACCOUNT_SIZE = 178;
const REFERRAL_CODE_LAYOUT = {
  code: 8 + 2,
  codeBytes: 8,
  store: 8 + 10,
  owner: 8 + 42,
} as const;

// Glv layout offsets (including 8-byte discriminator), verified against programs/store/src/states/glv.rs.
export const GLV_ACCOUNT_SIZE = 8_152;
const GLV_LAYOUT = {
  store: 8 + 8,
  glvToken: 8 + 40,
  longToken: 8 + 72,
  shortToken: 8 + 104,
  marketsData: 8 + 448,
  marketsCount: 8 + 448 + 7_692,
  marketEntrySize: 80,
  marketBalanceRelOffset: 64,
} as const;

export type EncodedSolanaAccount = {
  owner: string;
  executable: boolean;
  lamports?: bigint;
  space?: bigint;
  rentEpoch?: bigint;
  data: readonly [string, "base64"] | Uint8Array;
};

export type GmsolStoreGtState = {
  decimals: number;
  lastMintedAt: number;
  totalMinted: bigint;
  growStepAmount: bigint;
  growSteps: bigint;
  supply: bigint;
  lastCumulativeInvCostFactorTs: number;
  gtVault: bigint;
  cumulativeInvCostFactor: bigint;
  mintingCostGrowFactor: bigint;
  mintingCost: bigint;
  exchangeTimeWindow: number;
  maxRank: number;
  /** Thresholds for tiers 1..maxRank (length = maxRank) */
  ranks: bigint[];
  /** 1e20-scaled VIP order fee discount factors for tiers 0..maxRank (length = maxRank + 1) */
  orderFeeDiscountFactors: bigint[];
  /** 1e20-scaled referral reward factors for tiers 0..maxRank (length = maxRank + 1) */
  referralRewardFactors: bigint[];
  /** 1e20-scaled referred trader extra fee discount factor from `Store.factor` */
  orderFeeDiscountForReferredUser: bigint;
};

export type GmsolUserHeaderState = {
  owner: string;
  store: string;
  referrer: string | undefined;
  referralCodeAddress: string | undefined;
  gt: {
    rank: number;
    lastMintedAt: number;
    totalMinted: bigint;
    amount: bigint;
    paidFeeValue: bigint;
    mintedFeeValue: bigint;
  };
};

export type GmsolDecodedGlv = {
  store: string;
  glvToken: string;
  longToken: string;
  shortToken: string;
  markets: { marketToken: string; gmBalance: bigint }[];
};

export function decodeBase64AccountBytes(data: readonly [string, "base64"] | Uint8Array): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  const encoded = getBase64Encoder().encode(data[0]);
  return copySolanaBytes(encoded);
}

export function readU128LE(view: DataView, offset: number): bigint {
  const lo = view.getBigUint64(offset, true);
  const hi = view.getBigUint64(offset + U64_BYTES, true);
  return (hi << 64n) | lo;
}

export function readPubkey(bytes: Uint8Array, offset: number): string {
  return getAddressDecoder().decode(bytes.subarray(offset, offset + PUBKEY_BYTES));
}

export function hasDiscriminator(bytes: Uint8Array, discriminator: readonly number[]): boolean {
  if (bytes.length < DISCRIMINATOR_BYTES) return false;
  return discriminator.every((value, index) => bytes[index] === value);
}

function optionalPubkey(pubkey: string): string | undefined {
  return pubkey === SOLANA_SYSTEM_PROGRAM_ID ? undefined : pubkey;
}

export function decodeGmsolStoreGt(account: EncodedSolanaAccount): GmsolStoreGtState {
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
    lastMintedAt: Number(view.getBigInt64(GT_LAYOUT.lastMintedAt, true)),
    totalMinted: view.getBigUint64(GT_LAYOUT.totalMinted, true),
    growStepAmount: view.getBigUint64(GT_LAYOUT.growStepAmount, true),
    growSteps: view.getBigUint64(GT_LAYOUT.growSteps, true),
    supply: view.getBigUint64(GT_LAYOUT.supply, true),
    lastCumulativeInvCostFactorTs: Number(view.getBigInt64(GT_LAYOUT.lastCumulativeInvCostFactorTs, true)),
    gtVault: view.getBigUint64(GT_LAYOUT.gtVault, true),
    cumulativeInvCostFactor: readU128LE(view, GT_LAYOUT.cumulativeInvCostFactor),
    mintingCostGrowFactor: readU128LE(view, GT_LAYOUT.mintingCostGrowFactor),
    mintingCost: readU128LE(view, GT_LAYOUT.mintingCost),
    exchangeTimeWindow: view.getUint32(GT_LAYOUT.exchangeTimeWindow, true),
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
): GmsolUserHeaderState | undefined {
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
    gt: {
      rank: view.getUint8(USER_LAYOUT.gtRank),
      lastMintedAt: Number(view.getBigInt64(USER_LAYOUT.gtLastMintedAt, true)),
      totalMinted: view.getBigUint64(USER_LAYOUT.gtTotalMinted, true),
      amount: view.getBigUint64(USER_LAYOUT.gtAmount, true),
      paidFeeValue: readU128LE(view, USER_LAYOUT.gtPaidFeeValue),
      mintedFeeValue: readU128LE(view, USER_LAYOUT.gtMintedFeeValue),
    },
  };
}

export function decodeGmsolReferralCode(
  account: EncodedSolanaAccount,
  expected?: { store: string; owner?: string }
): string | undefined {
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
    return undefined;
  }

  const rawCode = bytes.subarray(
    REFERRAL_CODE_LAYOUT.code,
    REFERRAL_CODE_LAYOUT.code + REFERRAL_CODE_LAYOUT.codeBytes
  );
  let start = 0;
  while (start < rawCode.length && rawCode[start] === 0) {
    start++;
  }
  const trimmed = rawCode.subarray(start);
  if (trimmed.length === 0) {
    return undefined;
  }
  return getBase58Decoder().decode(trimmed);
}

export function decodeGmsolGlvAccount(account: EncodedSolanaAccount, expectedMint?: string): GmsolDecodedGlv {
  const bytes = decodeBase64AccountBytes(account.data);
  if (
    account.owner !== GMSOL_STORE_PROGRAM_ID ||
    account.executable ||
    bytes.length < GLV_ACCOUNT_SIZE ||
    !hasDiscriminator(bytes, GLV_DISCRIMINATOR)
  ) {
    throw new Error("Invalid Solana Glv account");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const store = readPubkey(bytes, GLV_LAYOUT.store);
  const glvToken = readPubkey(bytes, GLV_LAYOUT.glvToken);
  if (expectedMint && glvToken !== expectedMint) {
    throw new Error("Solana Glv mint mismatch");
  }
  const longToken = readPubkey(bytes, GLV_LAYOUT.longToken);
  const shortToken = readPubkey(bytes, GLV_LAYOUT.shortToken);
  const count = view.getUint32(GLV_LAYOUT.marketsCount, true);
  if (count > 96) {
    throw new Error("Invalid Solana Glv markets count");
  }

  const markets: { marketToken: string; gmBalance: bigint }[] = [];
  for (let i = 0; i < count; i++) {
    const entryOffset = GLV_LAYOUT.marketsData + i * GLV_LAYOUT.marketEntrySize;
    markets.push({
      marketToken: readPubkey(bytes, entryOffset),
      gmBalance: view.getBigUint64(entryOffset + GLV_LAYOUT.marketBalanceRelOffset, true),
    });
  }

  return { store, glvToken, longToken, shortToken, markets };
}
