import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";

import { GMSOL_GLVS } from "config/gmsol/glvs";
import { GMSOL_STORE_PROGRAM_ID, SOLANA_TOKEN_2022_PROGRAM_ID } from "config/gmsol/program";
import { decodeSolanaMint } from "lib/solana/mints";
import { fetchSolanaAccounts, type SolanaAccountReadOptions } from "lib/solana/rpc";

import { decodeGmsolGlv } from "./decodeGlv";
import { GMSOL_POOL_TOKEN_DECIMALS } from "./marketTokenPricing";

export type GmsolGlvAccount = ReturnType<typeof decodeGmsolGlv> & {
  name: string;
  supply: bigint;
  decimals: number;
};

export async function fetchGmsolGlvAccounts(options?: SolanaAccountReadOptions): Promise<GmsolGlvAccount[]> {
  const pdas = await Promise.all(
    GMSOL_GLVS.map(async ({ address: mint }) => {
      const [key] = await getProgramDerivedAddress({
        programAddress: address(GMSOL_STORE_PROGRAM_ID),
        seeds: [new TextEncoder().encode("glv"), getAddressEncoder().encode(address(mint))],
      });
      return key;
    })
  );
  const accounts = await fetchSolanaAccounts(
    [...GMSOL_GLVS.map(({ address: mint }) => address(mint)), ...pdas],
    options
  );
  return GMSOL_GLVS.map(({ address: mint, name }, index) => {
    const token = decodeSolanaMint(accounts[index], SOLANA_TOKEN_2022_PROGRAM_ID);
    if (token.decimals !== GMSOL_POOL_TOKEN_DECIMALS) throw new Error("Unsupported Solana GLV token decimals");
    const account = accounts[GMSOL_GLVS.length + index];
    if (!account || account.executable || account.owner !== GMSOL_STORE_PROGRAM_ID) {
      throw new Error(`Invalid Solana GLV account: ${pdas[index]}`);
    }
    return { ...decodeGmsolGlv(account.data[0], mint), ...token, name };
  });
}
