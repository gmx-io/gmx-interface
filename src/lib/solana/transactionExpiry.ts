import { signature as toSignature, type Commitment, type Signature } from "@solana/kit";

import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import { getSolanaRpc, type SolanaRpc } from "./rpc";

export function fetchSolanaSignatureStatus({
  rpc,
  signature,
  abortSignal = AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS),
}: {
  rpc: SolanaRpc;
  signature: Signature;
  abortSignal?: AbortSignal;
}) {
  return rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send({ abortSignal });
}

export function isSolanaStatusConfirmed(status: { confirmationStatus: Commitment | null }) {
  return status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized";
}

export async function isSolanaTransactionExpired(
  signature: string,
  lastValidBlockHeight: bigint | undefined,
  abortSignal?: AbortSignal
) {
  return (await recheckSolanaTransactionExpiry(signature, lastValidBlockHeight, abortSignal)).expired;
}

export async function recheckSolanaTransactionExpiry(
  signature: string,
  lastValidBlockHeight: bigint | undefined,
  abortSignal?: AbortSignal
) {
  // An RPC tip observed after signing need not be ahead of the node that supplied the blockhash.
  if (lastValidBlockHeight === undefined) return { expired: false, status: undefined };
  const rpc = getSolanaRpc();
  const finalized = await rpc
    .getEpochInfo({ commitment: "finalized" })
    .send({ abortSignal: abortSignal ?? AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
  if (finalized.blockHeight <= lastValidBlockHeight || abortSignal?.aborted)
    return { expired: false, status: undefined };
  const {
    context,
    value: [status],
  } = await fetchSolanaSignatureStatus({ rpc, signature: toSignature(signature), abortSignal });
  return { expired: status === null && context.slot >= finalized.absoluteSlot, status };
}
