import { address, getAddressDecoder, getBase64Encoder } from "@solana/kit";

import { GMSOL_LOOKUP_TABLE_ADDRESSES, GMSOL_LOOKUP_TABLE_AUTHORITIES } from "config/gmsol/lookupTables";
import { SOLANA_ADDRESS_LOOKUP_TABLE_PROGRAM_ID } from "config/gmsol/program";

import { copySolanaBytes } from "./bytes";
import { fetchSolanaAccounts } from "./rpc";

// The address lookup table program's account layout: a fixed header, then the table's addresses.
const LOOKUP_TABLE_META_BYTES = 56;
const LOOKUP_TABLE_MAX_ADDRESSES = 256;
const ADDRESS_BYTES = 32;
const LOOKUP_TABLE_STATE_TAG = 1;
const DEACTIVATION_SLOT_OFFSET = 4;
const AUTHORITY_TAG_OFFSET = 21;
const AUTHORITY_OFFSET = 22;
const U64_MAX = (1n << 64n) - 1n;
// Freezing drops the authority for good, so a frozen table can never be extended or deactivated.
const frozenLookupTables = new Map<string, string[]>();

const isFrozenLookupTable = (data: Uint8Array) => data[AUTHORITY_TAG_OFFSET] === 0;

export function decodeReviewedSolanaLookupTable(data: Uint8Array, expectedAuthority?: string): string[] {
  if (
    data.length < LOOKUP_TABLE_META_BYTES ||
    data.length > LOOKUP_TABLE_META_BYTES + LOOKUP_TABLE_MAX_ADDRESSES * ADDRESS_BYTES ||
    (data.length - LOOKUP_TABLE_META_BYTES) % ADDRESS_BYTES !== 0
  )
    throw new Error("Invalid lookup table length");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (
    view.getUint32(0, true) !== LOOKUP_TABLE_STATE_TAG ||
    view.getBigUint64(DEACTIVATION_SLOT_OFFSET, true) !== U64_MAX
  ) {
    throw new Error("Lookup table is invalid or deactivated");
  }
  const frozen = isFrozenLookupTable(data);
  const reviewedGmxAuthority =
    data[AUTHORITY_TAG_OFFSET] === 1 &&
    expectedAuthority !== undefined &&
    getAddressDecoder().decode(data.subarray(AUTHORITY_OFFSET, AUTHORITY_OFFSET + ADDRESS_BYTES)) === expectedAuthority;
  if (!frozen && !reviewedGmxAuthority) throw new Error("Trading requires frozen or reviewed GMX-owned lookup tables");
  return Array.from({ length: (data.length - LOOKUP_TABLE_META_BYTES) / ADDRESS_BYTES }, (_, index) =>
    getAddressDecoder().decode(
      data.subarray(
        LOOKUP_TABLE_META_BYTES + index * ADDRESS_BYTES,
        LOOKUP_TABLE_META_BYTES + (index + 1) * ADDRESS_BYTES
      )
    )
  );
}

export async function fetchGmsolLookupTables(): Promise<Record<string, string[]>> {
  const unread = GMSOL_LOOKUP_TABLE_ADDRESSES.filter((key) => !frozenLookupTables.has(key));
  const tables = await fetchSolanaAccounts(unread.map((key) => address(key)));
  const read: Record<string, string[]> = {};
  tables.forEach((table, index) => {
    if (!table || table.owner !== SOLANA_ADDRESS_LOOKUP_TABLE_PROGRAM_ID || table.executable)
      throw new Error("Invalid lookup table account");
    const key = unread[index];
    const data = copySolanaBytes(getBase64Encoder().encode(table.data[0]));
    read[key] = decodeReviewedSolanaLookupTable(data, GMSOL_LOOKUP_TABLE_AUTHORITIES[key]);
    if (isFrozenLookupTable(data)) frozenLookupTables.set(key, read[key]);
  });
  return Object.fromEntries(
    GMSOL_LOOKUP_TABLE_ADDRESSES.map((key) => [key, [...(frozenLookupTables.get(key) ?? read[key])]])
  );
}
