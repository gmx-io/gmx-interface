import { getAddressDecoder } from "@solana/kit";

import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";

const DISCRIMINATOR = [136, 174, 157, 179, 203, 155, 156, 243];
const CAPACITY = 96;
const ENTRY_SIZE = 80;
const MARKETS_OFFSET = 456;
const ACCOUNT_SIZE = 8152;

const GLV_OFFSET = {
  version: 8,
  store: 16,
  mint: 48,
  longToken: 80,
  shortToken: 112,
  shiftLastExecutedAt: 144,
  minTokensForFirstDeposit: 152,
  shiftMinInterval: 160,
  marketCount: 8148,
} as const;
const MEMBER_OFFSET = { address: 0, maxAmount: 32, flags: 40, maxValueLow: 48, maxValueHigh: 56, balance: 64 } as const;
const PUBKEY_BYTES = 32;
const U64_BITS = 64n;

// gmsol_store IDL v0.11.0 at the vendor SDK's 7fe4008292ff revision.
// The map stores its populated entries first, followed by 12 padding bytes and count.
export function decodeGmsolGlv(data: string, expectedMint: string) {
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  if (
    bytes.length !== ACCOUNT_SIZE ||
    DISCRIMINATOR.some((byte, index) => bytes[index] !== byte) ||
    bytes[GLV_OFFSET.version] !== 0
  ) {
    throw new Error("Unsupported Solana GLV account layout");
  }
  const view = new DataView(bytes.buffer);
  const pubkey = (offset: number) => getAddressDecoder().decode(bytes.subarray(offset, offset + PUBKEY_BYTES));
  if (pubkey(GLV_OFFSET.store) !== GMSOL_STORE_ADDRESS || pubkey(GLV_OFFSET.mint) !== expectedMint) {
    throw new Error("Solana GLV store or mint does not match");
  }
  const count = view.getUint32(GLV_OFFSET.marketCount, true);
  if (count > CAPACITY) throw new Error("Invalid Solana GLV market count");
  const seen = new Set<string>();
  const markets = Array.from({ length: count }, (_, index) => {
    const offset = MARKETS_OFFSET + index * ENTRY_SIZE;
    const address = pubkey(offset + MEMBER_OFFSET.address);
    const flags = bytes[offset + MEMBER_OFFSET.flags];
    if (seen.has(address) || bytes.subarray(offset, offset + PUBKEY_BYTES).every((byte) => byte === 0) || flags > 1) {
      throw new Error("Invalid Solana GLV constituent");
    }
    seen.add(address);
    return {
      address,
      isDepositAllowed: (flags & 1) !== 0,
      maxAmount: view.getBigUint64(offset + MEMBER_OFFSET.maxAmount, true),
      maxValue:
        view.getBigUint64(offset + MEMBER_OFFSET.maxValueLow, true) +
        (view.getBigUint64(offset + MEMBER_OFFSET.maxValueHigh, true) << U64_BITS),
      balance: view.getBigUint64(offset + MEMBER_OFFSET.balance, true),
    };
  });
  return {
    address: expectedMint,
    longTokenAddress: pubkey(GLV_OFFSET.longToken),
    shortTokenAddress: pubkey(GLV_OFFSET.shortToken),
    shiftLastExecutedAt: view.getBigInt64(GLV_OFFSET.shiftLastExecutedAt, true),
    shiftMinInterval: BigInt(view.getUint32(GLV_OFFSET.shiftMinInterval, true)),
    minTokensForFirstDeposit: view.getBigUint64(GLV_OFFSET.minTokensForFirstDeposit, true),
    markets,
    data,
  };
}

// Build an isolated valuation view for the SDK after simulating the deposit.
// Only balances change; membership, identity and configuration remain validated.
export function getGmsolGlvConstituentValuationData(data: string, mint: string, market: string, balance: bigint) {
  const glv = decodeGmsolGlv(data, mint);
  if (!glv.markets.some((entry) => entry.address === market)) throw new Error("Unknown Solana GLV constituent");
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  glv.markets.forEach((entry, index) =>
    view.setBigUint64(
      MARKETS_OFFSET + index * ENTRY_SIZE + MEMBER_OFFSET.balance,
      entry.address === market ? balance : 0n,
      true
    )
  );
  return btoa(String.fromCharCode(...bytes));
}
