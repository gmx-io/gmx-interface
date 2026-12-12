import { getAddressDecoder, getStructDecoder, getU8Decoder, getU32Decoder, getU64Decoder } from "@solana/kit";

import { SOLANA_TOKEN_PROGRAM_ID, SOLANA_TOKEN_2022_PROGRAM_ID } from "config/gmsol/program";

type MintAccount = { owner: string; executable: boolean; data: readonly [string, "base64"] };

const mintDecoder = getStructDecoder([
  ["mintAuthorityOption", getU32Decoder()],
  ["mintAuthority", getAddressDecoder()],
  ["supply", getU64Decoder()],
  ["decimals", getU8Decoder()],
  ["isInitialized", getU8Decoder()],
  ["freezeAuthorityOption", getU32Decoder()],
  ["freezeAuthority", getAddressDecoder()],
]);

// Standard SPL mint layout, also used by Token-2022 mints without extensions.
// Reject extension-bearing mints until their semantics are supported.
export function decodeSolanaMint(
  account: MintAccount | null,
  tokenProgram: typeof SOLANA_TOKEN_PROGRAM_ID | typeof SOLANA_TOKEN_2022_PROGRAM_ID = SOLANA_TOKEN_PROGRAM_ID
) {
  if (!account || account.executable || account.owner !== tokenProgram) {
    throw new Error("Invalid Solana mint account");
  }
  const bytes = Uint8Array.from(atob(account.data[0]), (character) => character.charCodeAt(0));
  if (bytes.length !== mintDecoder.fixedSize) {
    throw new Error("Invalid Solana mint size");
  }
  const mint = mintDecoder.decode(bytes);
  if (mint.mintAuthorityOption > 1 || mint.freezeAuthorityOption > 1 || mint.isInitialized !== 1) {
    throw new Error("Invalid Solana mint data");
  }
  return { supply: mint.supply, decimals: mint.decimals };
}
