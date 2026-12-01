import { SolanaInstructionReader as LiquidityInstructionReader } from "lib/solana/instructionReader";

import abi from "./liquidityAbi.json";

export { LiquidityInstructionReader };

// Pinned store IDL at 7fe4008292ff; only direct liquidity requests are decoded here.
export function decodeGmsolLiquidityInstruction(data: Uint8Array, accounts: string[]) {
  const reader = new LiquidityInstructionReader(data);
  const discriminator = reader.read(8);
  const name = (Object.keys(abi) as (keyof typeof abi)[]).find((key) =>
    abi[key].discriminator.every((byte, index) => byte === discriminator[index])
  );
  if (!name || abi[name].accounts.length !== accounts.length)
    throw new Error("Unexpected Solana liquidity instruction");
  return { name, reader, accounts: Object.fromEntries(abi[name].accounts.map((key, index) => [key, accounts[index]])) };
}
