import { getAddressDecoder } from "@solana/kit";

// The address lookup table program's account layout: a fixed header, then the table's addresses.
const LOOKUP_TABLE_META_BYTES = 56;
const LOOKUP_TABLE_MAX_ADDRESSES = 256;
const ADDRESS_BYTES = 32;
const LOOKUP_TABLE_STATE_TAG = 1;
const DEACTIVATION_SLOT_OFFSET = 4;
const AUTHORITY_TAG_OFFSET = 21;
const AUTHORITY_OFFSET = 22;
const U64_MAX = (1n << 64n) - 1n;

export const isFrozenSolanaLookupTable = (data: Uint8Array) => data[AUTHORITY_TAG_OFFSET] === 0;

export function decodeReviewedSolanaLookupTable(data: Uint8Array, expectedAuthority: string | undefined): string[] {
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
  const frozen = isFrozenSolanaLookupTable(data);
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
