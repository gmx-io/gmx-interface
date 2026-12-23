import { signature as solanaSignature } from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY } from "config/localStorage";
import { getSolanaRpc } from "lib/solana/rpc";
import {
  fetchSolanaSignatureStatus,
  isSolanaStatusConfirmed,
  recheckSolanaTransactionExpiry,
} from "lib/solana/transactionExpiry";
import { fetchSolanaTransactionLogs } from "lib/solana/transactionFailure";
import { Storage } from "lib/storage/Storage";

import { GmsolPendingSubmissionError } from "./errors";
import type { GmsolCreateOrder, GmsolPositionOrderKind } from "./types";

// The order flow that sent a submission: a status check closes a modal only for a submission of its own origin.
export type GmsolSubmissionOrigin = "tradebox" | "close" | "editCollateral" | "triggers" | "update" | "cancel";

export type GmsolSubmissionTarget = { positionKey: string | undefined; orderKey: string | undefined };

export type PendingGmsolBatchRemainder = {
  unsentCount: number;
  // Of unsentCount, the cancellations: their orders stay open.
  unsentCancelCount?: number;
  unsentOrderKinds?: GmsolCreateOrder["kind"][];
  // Kinds this transaction creates or updates. Batch entry indexes would point into a form that may have changed.
  confirmedOrderKinds?: GmsolPositionOrderKind[];
};

// Older records have neither key; keep their original wire shape and origin.
export type PendingGmsolSubmission = Partial<GmsolSubmissionTarget> & {
  signature: string;
  orderAddresses: string[];
  trackExecution?: boolean;
  operation: "create" | "swap" | "update" | "cancel" | "wrap" | "unwrapAll" | "prepare";
  // A value written by another build counts as another flow, never as a malformed record.
  origin?: GmsolSubmissionOrigin;
  // A decimal string, because the record is JSON; records written before it was stored lack it.
  lastValidBlockHeight?: string;
  confirmedSignatures?: string[];
  wrappedLamports?: string;
  // Only a "prepare" record has it: what its own transaction wraps, while wrappedLamports counts earlier ones.
  ownWrapLamports?: string;
  // Present when a batch stopped on an ambiguous transaction with remaining signed orders never sent.
  batchRemainder?: PendingGmsolBatchRemainder;
};

// A fresh Storage re-reads localStorage, so reads see other tabs and the read-back before broadcast proves the write.
const createPendingSubmissionsStorage = () =>
  new Storage<Record<string, PendingGmsolSubmission | undefined>>(GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY);
const getPendingSubmissionKey = (owner: string) => `${SOLANA_NETWORK_ID}:${owner}`;

export function getPendingGmsolSubmission(owner: string) {
  return createPendingSubmissionsStorage().get(getPendingSubmissionKey(owner));
}

// With undefined, removes the owner's record whichever flow wrote it.
export function setPendingGmsolSubmission(
  owner: string,
  pending: (PendingGmsolSubmission & { origin: GmsolSubmissionOrigin | undefined }) | undefined
) {
  createPendingSubmissionsStorage().set(getPendingSubmissionKey(owner), pending);
}

// Removes the record only while it still holds this signature, so it never removes a record another flow wrote.
export function clearPendingGmsolSubmission(owner: string, signature: string) {
  if (getPendingGmsolSubmission(owner)?.signature === signature) setPendingGmsolSubmission(owner, undefined);
}

function parsePreparation({ confirmedSignatures, wrappedLamports }: PendingGmsolSubmission) {
  if (confirmedSignatures === undefined && wrappedLamports === undefined) return undefined;
  if (!Array.isArray(confirmedSignatures) || !confirmedSignatures.length || typeof wrappedLamports !== "string") {
    throw new Error("Malformed pending submission");
  }
  return {
    signatures: confirmedSignatures.map((value) => solanaSignature(value)),
    wrappedLamports: BigInt(wrappedLamports),
  };
}

function parseOwnWrapLamports({ ownWrapLamports }: PendingGmsolSubmission) {
  if (ownWrapLamports === undefined) return undefined;
  if (typeof ownWrapLamports !== "string") throw new Error("Malformed pending submission");
  return BigInt(ownWrapLamports);
}

/**
 * A missing status proves nothing until the blockhash has expired at a finalized block;
 * an RPC failure never proves anything.
 */
export async function reconcileGmsolSubmission(
  owner: string,
  observer?: {
    shouldCheck?: (signature: string) => boolean;
    onChecking?: (record: PendingGmsolSubmission) => void;
    refreshErrors: unknown[];
  }
) {
  const pending = getPendingGmsolSubmission(owner);
  if (!pending || observer?.shouldCheck?.(pending.signature) === false) return undefined;
  if (observer?.onChecking) {
    try {
      // Observe this read, not the caller's earlier snapshot; keep the observer out of the RPC's input.
      observer.onChecking(structuredClone(pending));
    } catch (error) {
      observer.refreshErrors.push(error);
    }
  }
  if (!getIsSolanaNetworkEnabled()) throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature });
  let status;
  let preparation;
  let ownWrapLamports;
  try {
    const { value } = await fetchSolanaSignatureStatus({
      rpc: getSolanaRpc(),
      signature: solanaSignature(pending.signature),
    });
    status = value[0];
    const lastValidBlockHeight =
      pending.lastValidBlockHeight === undefined ? undefined : BigInt(pending.lastValidBlockHeight);
    preparation = parsePreparation(pending);
    ownWrapLamports = parseOwnWrapLamports(pending);
    if (!status) {
      const recheck = await recheckSolanaTransactionExpiry(pending.signature, lastValidBlockHeight);
      if (recheck.expired) return { ...pending, preparation, ownWrapLamports, expired: true as const };
      status = recheck.status ?? status;
    }
  } catch (parentError) {
    throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature, parentError });
  }
  if (!status || !isSolanaStatusConfirmed(status)) {
    throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature });
  }
  return {
    ...pending,
    preparation,
    ownWrapLamports,
    expired: false as const,
    failure:
      status.err === null
        ? undefined
        : {
            error: status.err,
            logs: await fetchSolanaTransactionLogs({
              rpc: getSolanaRpc(),
              signature: solanaSignature(pending.signature),
              error: status.err,
            }),
          },
    slot: status.slot,
  };
}
