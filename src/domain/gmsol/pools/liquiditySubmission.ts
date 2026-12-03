import { t } from "@lingui/macro";
import { address, signature } from "@solana/kit";

import { SOLANA_NETWORK_ID } from "config/chains";
import { getSolanaRpc } from "lib/solana/rpc";
import {
  isSolanaTransactionExpired,
  isSolanaStatusConfirmed,
  fetchSolanaSignatureStatus,
} from "lib/solana/transactionExpiry";

import type { GmsolLiquidityRequestIdentity } from "./trackLiquidityRequest";

export type GmsolLiquiditySubmission = {
  identity?: GmsolLiquidityRequestIdentity;
  owner: string;
  request: string;
  kind: "prepare" | "request";
  signature?: string;
  lastValidBlockHeight?: string;
  confirmedSignatures: string[];
  wrappedLamports: string;
  ownWrapLamports?: string;
};
/** Keep confirmed preparation when the next transaction definitely failed or expired. */
export function toPreparedLiquiditySubmission(record: GmsolLiquiditySubmission): GmsolLiquiditySubmission {
  const { identity, owner, request, confirmedSignatures, wrappedLamports } = record;
  return { identity, owner, request, kind: "prepare", confirmedSignatures: [...confirmedSignatures], wrappedLamports };
}

export function confirmLiquidityPreparation(record: GmsolLiquiditySubmission): GmsolLiquiditySubmission {
  if (!record.signature) throw new Error("Missing confirmed pool preparation signature");
  return {
    ...toPreparedLiquiditySubmission(record),
    confirmedSignatures: [...record.confirmedSignatures, record.signature],
    wrappedLamports: (BigInt(record.wrappedLamports) + BigInt(record.ownWrapLamports ?? "0")).toString(),
  };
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
    !Array.isArray(record.confirmedSignatures) ||
    typeof record.wrappedLamports !== "string" ||
    BigInt(record.wrappedLamports) < 0n
  )
    throw new Error("Invalid pending pool transaction record");
  address(record.owner);
  address(record.request);
  for (const confirmed of record.confirmedSignatures) signature(confirmed);
  if (record.signature !== undefined) signature(record.signature);
  for (const value of [record.wrappedLamports, record.ownWrapLamports, record.lastValidBlockHeight]) {
    if (value !== undefined && (typeof value !== "string" || !/^\d+$/.test(value)))
      throw new Error("Invalid pending pool transaction amount");
  }
  if (record.kind === "request" && !record.identity) throw new Error("Missing pending pool request identity");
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
  if (getGmsolLiquiditySubmission(owner)?.request === request) localStorage.removeItem(key(owner));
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

/** No status is not proof of expiry until a finalized height and a second history read agree. */
export async function reconcileGmsolLiquiditySubmission(owner: string) {
  const pending = getGmsolLiquiditySubmission(owner);
  if (!pending) return undefined;
  if (!pending.signature) return { ...pending, status: "prepared" as const };
  const rpc = getSolanaRpc();
  const status = (await fetchSolanaSignatureStatus({ rpc, signature: signature(pending.signature) })).value[0];
  if (
    !status &&
    pending.lastValidBlockHeight !== undefined &&
    (await isSolanaTransactionExpired(pending.signature, BigInt(pending.lastValidBlockHeight)))
  ) {
    return { ...pending, status: "expired" as const };
  }
  if (!status || !isSolanaStatusConfirmed(status)) throw new GmsolLiquidityPendingError(pending);
  return { ...pending, status: status.err === null ? ("confirmed" as const) : ("failed" as const), slot: status.slot };
}
