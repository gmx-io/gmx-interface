import { address } from "@solana/kit";

import { GMSOL_STORE_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";
import { GMSOL_TOKENS } from "config/gmsol/tokens";
import { fetchSolanaAccounts } from "lib/solana/rpc";

import { getGmsolAta, getGmsolUserAddress } from "./addresses";
import { GMSOL_RENT_ACCOUNT_SIZES } from "./solReserve";

export type GmsolPreparedWalletAccounts = { hasUser: boolean; tokenMints: readonly string[] };

export async function fetchGmsolPreparedWalletAccounts(owner: string): Promise<GmsolPreparedWalletAccounts> {
  const mints = [
    ...new Set(
      GMSOL_TOKENS.filter((token) => token.tokenProgram === SOLANA_TOKEN_PROGRAM_ID).map((token) => token.address)
    ),
  ];
  const keys = await Promise.all([getGmsolUserAddress(owner), ...mints.map((mint) => getGmsolAta(owner, mint))]);
  const accounts = await fetchSolanaAccounts(keys.map(address));
  if (accounts.length !== keys.length) throw new Error("Incomplete wallet preparation read");
  const initialized = (index: number, program: string, size: number) => {
    const account = accounts[index];
    return account !== null && account.owner === program && account.space === BigInt(size);
  };
  return {
    hasUser: initialized(0, GMSOL_STORE_PROGRAM_ID, GMSOL_RENT_ACCOUNT_SIZES.user),
    tokenMints: mints.filter((_, index) =>
      initialized(index + 1, SOLANA_TOKEN_PROGRAM_ID, GMSOL_RENT_ACCOUNT_SIZES.tokenAccount)
    ),
  };
}
