import { signature as toSignature, type Commitment, type Signature } from "@solana/kit";

import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import { getSolanaRpc, type SolanaRpc } from "./rpc";

export function fetchSolanaSignatureStatus({ rpc, signature }: { rpc: SolanaRpc; signature: Signature }) {
  return rpc
    .getSignatureStatuses([signature], { searchTransactionHistory: true })
    .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
}

export function isSolanaStatusConfirmed(status: { confirmationStatus: Commitment | null }) {
  return status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized";
}

// A landed transaction is visible at any slot after it; an expired blockhash at a finalized block means it never will.
export async function isSolanaTransactionExpired(signature: string, lastValidBlockHeight: bigint | undefined) {
  const rpc = getSolanaRpc();
  const finalized = await rpc
    .getEpochInfo({ commitment: "finalized" })
    .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
  if (lastValidBlockHeight !== undefined && finalized.blockHeight <= lastValidBlockHeight) return false;
  const {
    context,
    value: [status],
  } = await fetchSolanaSignatureStatus({ rpc, signature: toSignature(signature) });
  return status === null && context.slot >= finalized.absoluteSlot;
}
