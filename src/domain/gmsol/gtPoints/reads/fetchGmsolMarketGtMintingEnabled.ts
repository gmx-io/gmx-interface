import { address } from "@solana/kit";

import { GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { getGmsolMarketAddress } from "domain/gmsol/transactions/addresses";
import { fetchSolanaAccounts } from "lib/solana/rpc";

import { decodeBase64AccountBytes } from "../decoders/storeGtDecoder";

// Market account: 8-byte discriminator + version (u8) + bump (u8), then the flags byte.
export const GMSOL_MARKET_FLAGS_OFFSET = 10;
// `MarketFlag` order in gmx-solana: Enabled, Pure, ADL long, ADL short, GTEnabled, Closed.
export const GMSOL_MARKET_GT_ENABLED_FLAG_BIT = 1 << 4;
export const GMSOL_MARKET_CLOSED_FLAG_BIT = 1 << 5;

export function getIsGmsolMarketFlagSet(bytes: Uint8Array, bit: number) {
  if (bytes.length <= GMSOL_MARKET_FLAGS_OFFSET) {
    throw new Error("Malformed gmsol market account");
  }
  return (bytes[GMSOL_MARKET_FLAGS_OFFSET]! & bit) !== 0;
}

/** Orders in a market without GT minting mint no GT on execution (`is_gt_minting_enabled`). */
export async function fetchGmsolMarketGtMintingEnabled(marketToken: string): Promise<boolean> {
  const marketAddress = await getGmsolMarketAddress(marketToken);
  const [account] = await fetchSolanaAccounts([address(marketAddress)]);
  if (!account || account.owner !== GMSOL_STORE_PROGRAM_ID) {
    throw new Error(`gmsol market account ${marketAddress} is unavailable`);
  }
  return getIsGmsolMarketFlagSet(decodeBase64AccountBytes(account.data), GMSOL_MARKET_GT_ENABLED_FLAG_BIT);
}
