import { address, getBase64Encoder } from "@solana/kit";

import { GMSOL_LOOKUP_TABLE_ADDRESSES, GMSOL_LOOKUP_TABLE_AUTHORITIES } from "config/gmsol/lookupTables";
import { SOLANA_ADDRESS_LOOKUP_TABLE_PROGRAM_ID } from "config/gmsol/program";
import { copySolanaBytes } from "lib/solana/bytes";
import { decodeReviewedSolanaLookupTable, isFrozenSolanaLookupTable } from "lib/solana/lookupTables";
import { fetchSolanaAccounts } from "lib/solana/rpc";

export class GmsolLookupTables {
  // Freezing drops the authority for good, so a frozen table can never be extended or deactivated.
  frozenTables = new Map<string, string[]>();

  async fetchTables(): Promise<Record<string, string[]>> {
    const unread = GMSOL_LOOKUP_TABLE_ADDRESSES.filter((key) => !this.frozenTables.has(key));
    const tables = await fetchSolanaAccounts(unread.map((key) => address(key)));
    const read: Record<string, string[]> = {};
    tables.forEach((table, index) => {
      if (!table || table.owner !== SOLANA_ADDRESS_LOOKUP_TABLE_PROGRAM_ID || table.executable)
        throw new Error("Invalid lookup table account");
      const key = unread[index];
      const data = copySolanaBytes(getBase64Encoder().encode(table.data[0]));
      read[key] = decodeReviewedSolanaLookupTable(data, GMSOL_LOOKUP_TABLE_AUTHORITIES[key]);
      if (isFrozenSolanaLookupTable(data)) this.frozenTables.set(key, read[key]);
    });
    return Object.fromEntries(
      GMSOL_LOOKUP_TABLE_ADDRESSES.map((key) => [key, [...(this.frozenTables.get(key) ?? read[key])]])
    );
  }
}

const gmsolLookupTables = new GmsolLookupTables();

export function fetchGmsolLookupTables() {
  return gmsolLookupTables.fetchTables();
}
