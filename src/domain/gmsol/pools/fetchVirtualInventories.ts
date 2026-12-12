import { address, getAddressDecoder } from "@solana/kit";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID, SOLANA_SYSTEM_PROGRAM_ID } from "config/gmsol/program";
import { fetchSolanaAccounts, type SolanaAccountReadOptions } from "lib/solana/rpc";

// Market and VirtualInventory v0.11.0 at 7fe4008292ff, including discriminators.
const VERSION_OFFSET = 8;
const MARKET_SWAP_INVENTORY_OFFSET = 8920;
const INVENTORY_ACCOUNT_SIZE = 344;
const INVENTORY_STORE_OFFSET = 40;
const PUBKEY_BYTES = 32;
const MARKET_ACCOUNT_SIZE = 9176;
const INVENTORY_DISCRIMINATOR = [115, 193, 34, 238, 66, 28, 198, 164];
const MARKET_DISCRIMINATOR = [219, 190, 213, 55, 0, 227, 198, 154];

export function getGmsolSwapInventoryAddresses(markets: Record<string, string>) {
  const inventories = new Set<string>();
  for (const data of Object.values(markets)) {
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    if (
      bytes.length !== MARKET_ACCOUNT_SIZE ||
      MARKET_DISCRIMINATOR.some((byte, index) => bytes[index] !== byte) ||
      bytes[VERSION_OFFSET] !== 0
    ) {
      throw new Error("Unsupported Solana pool account layout");
    }
    // Market v0.11.0: swaps and positions VI pubkeys precede the final 192 reserved bytes.
    const inventory = getAddressDecoder().decode(
      bytes.subarray(MARKET_SWAP_INVENTORY_OFFSET, MARKET_SWAP_INVENTORY_OFFSET + PUBKEY_BYTES)
    );
    if (inventory !== SOLANA_SYSTEM_PROGRAM_ID) inventories.add(inventory);
  }
  return [...inventories].sort();
}

export async function fetchGmsolVirtualInventories(addresses: string[], options?: SolanaAccountReadOptions) {
  const accounts = await fetchSolanaAccounts(
    addresses.map((key) => address(key)),
    options
  );
  return Object.fromEntries(
    addresses.map((key, index) => {
      const account = accounts[index];
      if (!account || account.executable || account.owner !== GMSOL_STORE_PROGRAM_ID) {
        throw new Error(`Invalid Solana virtual inventory account: ${key}`);
      }
      const bytes = Uint8Array.from(atob(account.data[0]), (character) => character.charCodeAt(0));
      if (
        bytes.length !== INVENTORY_ACCOUNT_SIZE ||
        INVENTORY_DISCRIMINATOR.some((byte, index) => bytes[index] !== byte) ||
        bytes[VERSION_OFFSET] !== 0
      ) {
        throw new Error("Unsupported Solana virtual inventory account layout");
      }
      if (
        getAddressDecoder().decode(bytes.subarray(INVENTORY_STORE_OFFSET, INVENTORY_STORE_OFFSET + PUBKEY_BYTES)) !==
        GMSOL_STORE_ADDRESS
      ) {
        throw new Error("Solana virtual inventory belongs to a different store");
      }
      return [key, account.data[0]];
    })
  );
}
