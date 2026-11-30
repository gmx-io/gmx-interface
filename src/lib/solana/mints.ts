import { SOLANA_TOKEN_PROGRAM_ID, SOLANA_TOKEN_2022_PROGRAM_ID } from "config/gmsol/program";

type MintAccount = { owner: string; executable: boolean; data: readonly [string, "base64"] };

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
  if (bytes.length !== 82) {
    throw new Error("Invalid Solana mint size");
  }
  const view = new DataView(bytes.buffer);
  if (view.getUint32(0, true) > 1 || view.getUint32(46, true) > 1 || bytes[45] !== 1) {
    throw new Error("Invalid Solana mint data");
  }
  return { supply: view.getBigUint64(36, true), decimals: bytes[44] };
}
