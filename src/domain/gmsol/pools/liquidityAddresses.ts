import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";

import {
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { getSolanaAssociatedTokenAddress } from "lib/solana/balances";

export const ASSOCIATED_TOKEN_PROGRAM = SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID;
export const COMPUTE_BUDGET_PROGRAM = SOLANA_COMPUTE_BUDGET_PROGRAM_ID;
export const WRAPPED_SOL_MINT = GMSOL_NATIVE_TOKEN.wrappedAddress;
const encode = (key: string) => getAddressEncoder().encode(address(key));

export async function gmsolLiquidityPda(seed: string, keys: string[], nonce?: Uint8Array) {
  const [key] = await getProgramDerivedAddress({
    programAddress: address(GMSOL_STORE_PROGRAM_ID),
    seeds: [new TextEncoder().encode(seed), ...keys.map(encode), ...(nonce ? [nonce] : [])],
  });
  return key;
}

export async function gmsolLiquidityAta(owner: string, mint: string, program: string = SOLANA_TOKEN_PROGRAM_ID) {
  return getSolanaAssociatedTokenAddress({ owner, mint, tokenProgram: program });
}
