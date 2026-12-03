import { getAddressDecoder } from "@solana/kit";

import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";

const DISCRIMINATOR = [136, 174, 157, 179, 203, 155, 156, 243];
const CAPACITY = 96;
const ENTRY_SIZE = 80;
const MARKETS_OFFSET = 456;
const ACCOUNT_SIZE = 8152;

// gmsol_store IDL v0.11.0 at the vendor SDK's 7fe4008292ff revision.
// The map stores its populated entries first, followed by 12 padding bytes and count.
export function decodeGmsolGlv(data: string, expectedMint: string) {
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  if (bytes.length !== ACCOUNT_SIZE || DISCRIMINATOR.some((byte, index) => bytes[index] !== byte) || bytes[8] !== 0) {
    throw new Error("Unsupported Solana GLV account layout");
  }
  const view = new DataView(bytes.buffer);
  const pubkey = (offset: number) => getAddressDecoder().decode(bytes.subarray(offset, offset + 32));
  if (pubkey(16) !== GMSOL_STORE_ADDRESS || pubkey(48) !== expectedMint) {
    throw new Error("Solana GLV store or mint does not match");
  }
  const count = view.getUint32(8148, true);
  if (count > CAPACITY) throw new Error("Invalid Solana GLV market count");
  const seen = new Set<string>();
  const markets = Array.from({ length: count }, (_, index) => {
    const offset = MARKETS_OFFSET + index * ENTRY_SIZE;
    const address = pubkey(offset);
    const flags = bytes[offset + 40];
    if (seen.has(address) || bytes.subarray(offset, offset + 32).every((byte) => byte === 0) || flags > 1) {
      throw new Error("Invalid Solana GLV constituent");
    }
    seen.add(address);
    return {
      address,
      isDepositAllowed: (flags & 1) !== 0,
      maxAmount: view.getBigUint64(offset + 32, true),
      maxValue: view.getBigUint64(offset + 48, true) + (view.getBigUint64(offset + 56, true) << 64n),
      balance: view.getBigUint64(offset + 64, true),
    };
  });
  return {
    address: expectedMint,
    longTokenAddress: pubkey(80),
    shortTokenAddress: pubkey(112),
    shiftLastExecutedAt: view.getBigInt64(144, true),
    shiftMinInterval: BigInt(view.getUint32(160, true)),
    minTokensForFirstDeposit: view.getBigUint64(152, true),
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
  const BALANCE_OFFSET = 64;
  glv.markets.forEach((entry, index) =>
    view.setBigUint64(
      MARKETS_OFFSET + index * ENTRY_SIZE + BALANCE_OFFSET,
      entry.address === market ? balance : 0n,
      true
    )
  );
  return btoa(String.fromCharCode(...bytes));
}
