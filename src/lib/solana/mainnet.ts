import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import type { SolanaRpc } from "./rpc";

export const SOLANA_MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

export function assertSolanaMainnet(genesisHash: string) {
  if (genesisHash !== SOLANA_MAINNET_GENESIS_HASH) throw new Error("Solana RPC is not on Mainnet");
}

// Transaction preparation and submission actively verify the configured RPC.
export async function verifySolanaMainnet(rpc: SolanaRpc) {
  assertSolanaMainnet(await rpc.getGenesisHash().send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) }));
}
