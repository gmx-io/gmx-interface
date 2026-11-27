import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";

import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { getSolanaAssociatedTokenAddress } from "lib/solana/balances";

export const ASSOCIATED_TOKEN_PROGRAM = SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID;
export const COMPUTE_BUDGET_PROGRAM = SOLANA_COMPUTE_BUDGET_PROGRAM_ID;
export const WRAPPED_SOL_MINT = GMSOL_NATIVE_TOKEN.wrappedAddress;
// The position seed's side byte, which is not the SDK's GMSOL_LONG and GMSOL_SHORT side index.
const GMSOL_POSITION_SEED_SIDE = { long: 1, short: 2 } as const;

const encode = (key: string) => getAddressEncoder().encode(address(key));

export async function getGmsolPda(seed: string, keys: string[], extra: Uint8Array[] = []) {
  const [key] = await getProgramDerivedAddress({
    programAddress: address(GMSOL_STORE_PROGRAM_ID),
    seeds: [new TextEncoder().encode(seed), ...keys.map(encode), ...extra],
  });
  return key;
}

export function getGmsolPositionAddress(p: {
  owner: string;
  marketToken: string;
  collateralToken: string;
  isLong: boolean;
}) {
  return getGmsolPda(
    "position",
    [GMSOL_STORE_ADDRESS, p.owner, p.marketToken, p.collateralToken],
    [Uint8Array.of(p.isLong ? GMSOL_POSITION_SEED_SIDE.long : GMSOL_POSITION_SEED_SIDE.short)]
  );
}

// Classic Token only: the validator rejects Token-2022 account setup.
export function getGmsolAta(owner: string, mint: string) {
  return getSolanaAssociatedTokenAddress({ owner, mint, tokenProgram: SOLANA_TOKEN_PROGRAM_ID });
}
