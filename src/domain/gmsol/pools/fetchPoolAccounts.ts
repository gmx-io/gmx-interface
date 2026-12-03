import { address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { decodeSolanaMint } from "lib/solana/mints";
import { fetchSolanaAccounts, type SolanaAccountReadOptions } from "lib/solana/rpc";

// The formal GMX API deliberately omits raw Market bytes. Read the protocol accounts
// through the configured RPC for SDK LP pricing and simulation; no keeper/SQD fallback.
export async function fetchGmsolPoolAccounts(mints: readonly string[], options?: SolanaAccountReadOptions) {
  const encoder = getAddressEncoder();
  const markets = await Promise.all(
    mints.map(async (mint) => {
      const [market] = await getProgramDerivedAddress({
        programAddress: address(GMSOL_STORE_PROGRAM_ID),
        seeds: [
          new TextEncoder().encode("market"),
          encoder.encode(address(GMSOL_STORE_ADDRESS)),
          encoder.encode(address(mint)),
        ],
      });
      return market;
    })
  );
  const accounts = await fetchSolanaAccounts([...mints.map((mint) => address(mint)), ...markets], options);
  const mintData: Record<string, ReturnType<typeof decodeSolanaMint>> = {};
  const marketAccounts: Record<string, string> = {};
  mints.forEach((mint, index) => {
    mintData[mint] = decodeSolanaMint(accounts[index]);
    const account = accounts[mints.length + index];
    if (!account || account.executable || account.owner !== GMSOL_STORE_PROGRAM_ID) {
      throw new Error(`Invalid Solana pool account: ${markets[index]}`);
    }
    const bytes = Uint8Array.from(atob(account.data[0]), (character) => character.charCodeAt(0));
    // Store is at body offset 208 in the pinned Market layout, after the discriminator.
    if (bytes.length < 248 || getAddressDecoder().decode(bytes.subarray(216, 248)) !== GMSOL_STORE_ADDRESS) {
      throw new Error("Solana pool belongs to a different store");
    }
    marketAccounts[mint] = account.data[0];
  });
  return { mints: mintData, marketAccounts };
}
