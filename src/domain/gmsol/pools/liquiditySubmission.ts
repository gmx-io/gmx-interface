import { t } from "@lingui/macro";
import { address, signature } from "@solana/kit";

import { SOLANA_NETWORK_ID } from "config/chains";
import { getSolanaRpc } from "lib/solana/rpc";
import {
  fetchSolanaTransactionExpiry,
  isSolanaStatusConfirmed,
  fetchSolanaSignatureStatus,
} from "lib/solana/transactionExpiry";

import type { GmsolLiquidityRequestIdentity } from "./trackLiquidityRequest";

export type GmsolLiquiditySubmission = {
  // Slot before broadcast bounds the period in which missing recent status can establish expiry.
  broadcastSlot?: string;
  // Observed confirmation, without claiming finality or keeper execution.
  confirmedRequestSlot?: string;
  identity?: GmsolLiquidityRequestIdentity;
  owner: string;
  request: string;
  kind: "prepare" | "request";
  signature?: string;
  lastValidBlockHeight?: string;
  // Legacy multi-transaction preparation. New requests only persist their own signature.
  confirmedSignatures?: string[];
  wrappedLamports?: string;
  ownWrapLamports?: string;
};
/** Recover legacy preparation when its later request definitely failed or expired. */
export function toPreparedLiquiditySubmission(record: GmsolLiquiditySubmission) {
  const { identity, owner, request, confirmedSignatures, wrappedLamports } = record;
  if (!confirmedSignatures || wrappedLamports === undefined) throw new Error("Missing legacy pool preparation");
  return {
    identity,
    owner,
    request,
    kind: "prepare" as const,
    confirmedSignatures: [...confirmedSignatures],
    wrappedLamports,
  };
}

export function confirmLiquidityPreparation(record: GmsolLiquiditySubmission): GmsolLiquiditySubmission {
  if (!record.signature) throw new Error("Missing confirmed pool preparation signature");
  const prepared = toPreparedLiquiditySubmission(record);
  return {
    ...prepared,
    confirmedSignatures: [...prepared.confirmedSignatures, record.signature],
    wrappedLamports: (BigInt(prepared.wrappedLamports) + BigInt(record.ownWrapLamports ?? "0")).toString(),
  };
}

export function confirmLiquidityRequest(record: GmsolLiquiditySubmission, slot: bigint): GmsolLiquiditySubmission {
  if (record.kind !== "request" || !record.signature) throw new Error("Missing confirmed pool request signature");
  return { ...record, confirmedRequestSlot: slot.toString() };
}

const key = (owner: string) => `gmsol-pool-submission:${SOLANA_NETWORK_ID}:${owner}`;

// A failed storage read/write must block sending, rather than lose duplicate-submission protection.
export function getGmsolLiquiditySubmission(owner: string): GmsolLiquiditySubmission | undefined {
  const value = localStorage.getItem(key(owner));
  if (!value) return undefined;
  const record = JSON.parse(value) as GmsolLiquiditySubmission;
  if (
    record.owner !== owner ||
    typeof record.request !== "string" ||
    !["prepare", "request"].includes(record.kind) ||
    ((record.kind === "prepare" || record.confirmedSignatures !== undefined || record.wrappedLamports !== undefined) &&
      (!Array.isArray(record.confirmedSignatures) || typeof record.wrappedLamports !== "string"))
  )
    throw new Error("Invalid pending pool transaction record");
  address(record.owner);
  address(record.request);
  for (const confirmed of record.confirmedSignatures ?? []) signature(confirmed);
  if (record.signature !== undefined) signature(record.signature);
  for (const value of [
    record.wrappedLamports,
    record.ownWrapLamports,
    record.lastValidBlockHeight,
    record.confirmedRequestSlot,
    record.broadcastSlot,
  ]) {
    if (value !== undefined && (typeof value !== "string" || !/^\d+$/.test(value)))
      throw new Error("Invalid pending pool transaction amount");
  }
  if (record.confirmedRequestSlot !== undefined && (record.kind !== "request" || !record.signature))
    throw new Error("Invalid confirmed pool request record");
  if (record.kind === "request" && (!record.identity || !record.signature))
    throw new Error("Missing pending pool request identity or signature");
  if (record.identity) {
    const identity = record.identity;
    if (
      identity.owner !== owner ||
      identity.request !== record.request ||
      !["deposit", "withdrawal", "glvDeposit", "glvWithdrawal", "shift"].includes(identity.kind)
    )
      throw new Error("Invalid pending pool request identity");
    address(identity.market);
    if ((identity.kind === "shift") !== (identity.toMarket !== undefined))
      throw new Error("Invalid pending pool shift identity");
    if (identity.toMarket !== undefined) address(identity.toMarket);
    const isGlv = identity.kind === "glvDeposit" || identity.kind === "glvWithdrawal";
    if (isGlv !== (identity.glv !== undefined)) throw new Error("Invalid pending pool GLV identity");
    if (identity.glv !== undefined) address(identity.glv);
  }
  return record;
}

export function saveGmsolLiquiditySubmission(record: GmsolLiquiditySubmission) {
  // Reconciliation adds a bigint slot; persist only the durable submission contract.
  const {
    broadcastSlot,
    confirmedRequestSlot,
    identity,
    owner,
    request,
    kind,
    signature,
    lastValidBlockHeight,
    confirmedSignatures,
    wrappedLamports,
    ownWrapLamports,
  } = record;
  const encoded = JSON.stringify({
    broadcastSlot,
    confirmedRequestSlot,
    identity,
    owner,
    request,
    kind,
    signature,
    lastValidBlockHeight,
    confirmedSignatures,
    wrappedLamports,
    ownWrapLamports,
  });
  localStorage.setItem(key(record.owner), encoded);
  if (localStorage.getItem(key(record.owner)) !== encoded) throw new Error("Unable to retain pool transaction");
}

export function clearGmsolLiquiditySubmission(owner: string, request: string) {
  if (getGmsolLiquiditySubmission(owner)?.request === request) {
    localStorage.removeItem(key(owner));
    if (localStorage.getItem(key(owner)) !== null) throw new Error("Unable to clear pending pool transaction");
  }
}

export class GmsolLiquidityPendingError extends Error {
  constructor(readonly submission: GmsolLiquiditySubmission) {
    super(
      submission.signature
        ? t`Check the pending pool transaction before retrying`
        : t`Previous pool account setup completed; review the prepared funds before retrying`
    );
    this.name = "GmsolLiquidityPendingError";
  }
}

/** Missing history cannot erase an observed creation or establish what happened to a legacy record. */
export async function reconcileGmsolLiquiditySubmission(owner: string) {
  let pending = getGmsolLiquiditySubmission(owner);
  if (!pending) return undefined;
  if (!pending.signature) return { ...pending, status: "prepared" as const };
  const rpc = getSolanaRpc();
  let status = (await fetchSolanaSignatureStatus({ rpc, signature: signature(pending.signature) })).value[0];
  let unresolved: "pending" | "unknown" | "expired" = "pending";
  if (!status && pending.confirmedRequestSlot === undefined) {
    if (pending.kind === "request" && pending.lastValidBlockHeight === undefined) unresolved = "unknown";
    else if (pending.lastValidBlockHeight !== undefined) {
      const expiry = await fetchSolanaTransactionExpiry({
        signature: pending.signature,
        lastValidBlockHeight: BigInt(pending.lastValidBlockHeight),
        broadcastSlot:
          pending.kind === "request" && pending.broadcastSlot !== undefined ? BigInt(pending.broadcastSlot) : undefined,
      });
      if (expiry.status === "observed") status = expiry.signatureStatus;
      else unresolved = expiry.status;
      // A legacy request has no recent-cache boundary to prove non-inclusion.
      if (pending.kind === "request" && pending.broadcastSlot === undefined && unresolved === "expired")
        unresolved = "unknown";
    }
  }
  const current = getGmsolLiquiditySubmission(owner);
  if (current?.request !== pending.request || current.signature !== pending.signature) return undefined;
  if (status && isSolanaStatusConfirmed(status)) {
    if (status.err === null && pending.kind === "request" && pending.confirmedRequestSlot !== status.slot.toString()) {
      pending = confirmLiquidityRequest(pending, status.slot);
      saveGmsolLiquiditySubmission(pending);
    }
    return {
      ...pending,
      status: status.err === null ? ("confirmed" as const) : ("failed" as const),
      slot: status.slot,
    };
  }
  if (unresolved === "expired") return { ...pending, status: "expired" as const };
  if (pending.kind === "request")
    return {
      ...pending,
      status: unresolved === "unknown" ? ("unknown" as const) : ("pending" as const),
      slot: pending.confirmedRequestSlot === undefined ? undefined : BigInt(pending.confirmedRequestSlot),
    };
  throw new GmsolLiquidityPendingError(pending);
}
