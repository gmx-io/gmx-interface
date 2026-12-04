import { address } from "@solana/kit";

import { GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { fetchSolanaAccounts } from "lib/solana/rpc";

import { getGmsolUserAddress } from "./addresses";
import { GMSOL_RENT_ACCOUNT_SIZES } from "./solReserve";

export function getGmsolUserAccountKey(owner: string) {
  return ["gmsolUserAccount", owner] as const;
}

export async function fetchGmsolUserExists(owner: string) {
  const [account] = await fetchSolanaAccounts([address(await getGmsolUserAddress(owner))]);
  return (
    account !== null &&
    account.owner === GMSOL_STORE_PROGRAM_ID &&
    account.space === BigInt(GMSOL_RENT_ACCOUNT_SIZES.user)
  );
}
