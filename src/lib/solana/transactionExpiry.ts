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

// Agave status_cache retains MAX_RECENT_BLOCKHASHES=300 rooted slots (solana-clock).
const RECENT_SIGNATURE_STATUS_SLOTS = 300n;

// Beyond the recent cache, missing archival history cannot establish non-inclusion.
export async function fetchSolanaTransactionExpiry({
  signature,
  lastValidBlockHeight,
  broadcastSlot,
}: {
  signature: string;
  lastValidBlockHeight: bigint | undefined;
  broadcastSlot?: bigint;
}) {
  const rpc = getSolanaRpc();
  const finalized = await rpc
    .getEpochInfo({ commitment: "finalized" })
    .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
  if (lastValidBlockHeight !== undefined && finalized.blockHeight <= lastValidBlockHeight)
    return { status: "pending" as const };
  const {
    context,
    value: [status],
  } = await fetchSolanaSignatureStatus({ rpc, signature: toSignature(signature) });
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
