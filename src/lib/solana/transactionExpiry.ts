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

// Agave status_cache retains MAX_RECENT_BLOCKHASHES=300 rooted slots (solana-clock).
const RECENT_SIGNATURE_STATUS_SLOTS = 300n;

// Beyond the recent cache, missing archival history cannot establish non-inclusion.
export async function fetchSolanaTransactionExpiry({
  signature,
  lastValidBlockHeight,
  broadcastSlot,
  abortSignal,
}: {
  signature: string;
  lastValidBlockHeight: bigint | undefined;
  broadcastSlot?: bigint;
  abortSignal?: AbortSignal;
}) {
  // A tip observed after signing cannot establish the original blockhash's lifetime.
  if (lastValidBlockHeight === undefined) return { status: "unknown" as const };
  if (abortSignal?.aborted) return { status: "pending" as const };
  const rpc = getSolanaRpc();
  const finalized = await rpc
    .getEpochInfo({ commitment: "finalized" })
    .send({ abortSignal: abortSignal ?? AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
  if (finalized.blockHeight <= lastValidBlockHeight || abortSignal?.aborted) return { status: "pending" as const };
  const {
    context,
    value: [status],
  } = await fetchSolanaSignatureStatus({ rpc, signature: toSignature(signature), abortSignal });
  if (abortSignal?.aborted) return { status: "pending" as const };
  if (status !== null) return { status: "observed" as const, signatureStatus: status };
  if (context.slot < finalized.absoluteSlot || (broadcastSlot !== undefined && context.slot < broadcastSlot))
    return { status: "pending" as const };
  if (broadcastSlot !== undefined && context.slot - broadcastSlot >= RECENT_SIGNATURE_STATUS_SLOTS)
    return { status: "unknown" as const };
  return { status: "expired" as const };
}

export async function isSolanaTransactionExpired(options: Parameters<typeof fetchSolanaTransactionExpiry>[0]) {
  return (await fetchSolanaTransactionExpiry(options)).status === "expired";
}
