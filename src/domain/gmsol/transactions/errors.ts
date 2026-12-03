import type { ErrorLike, OrderErrorContext } from "lib/errors";
import { isSolanaInsufficientFunds, type SolanaTransactionFailure } from "lib/solana/transactionFailure";

import type { GmsolOrderTrackingRequest } from "./sendOrderTransactions";

export class GmsolInsufficientSolError extends Error {
  readonly errorContext = "simulation";

  constructor(
    readonly parentError?: ErrorLike,
    readonly transactionFailure?: SolanaTransactionFailure
  ) {
    super("Insufficient SOL for network and keeper fees, rent and wrapping");
    this.name = "GmsolInsufficientSolError";
  }
}

export class GmsolPendingSubmissionError extends Error {
  readonly errorContext = "pending";
  readonly pendingSignature: string;
  readonly parentError: ErrorLike | undefined;

  constructor({ pendingSignature, parentError }: { pendingSignature: string; parentError?: ErrorLike }) {
    super("The previous transaction is not yet confirmed. Check its status before submitting another order.");
    this.name = "GmsolPendingSubmissionError";
    this.pendingSignature = pendingSignature;
    this.parentError = parentError;
  }
}

export class GmsolSubmissionExpiredError extends Error {
  readonly errorContext = "pending";

  constructor(readonly expiredSignature: string) {
    super("The transaction expired before it landed. Nothing was executed.");
    this.name = "GmsolSubmissionExpiredError";
  }
}

/** A broadcast timeout is ambiguous. Reconcile these signatures before constructing a new order. */
export class GmsolTransactionError extends Error implements ErrorLike {
  readonly parentError;
  readonly errorContext;
  readonly submittedSignatures;
  readonly pendingSignature;
  readonly failedSignature;
  readonly confirmedSignatures;
  readonly trackingRequests;
  readonly wrappedLamports;

  constructor(params: {
    parentError: ErrorLike;
    errorContext: OrderErrorContext;
    submittedSignatures: readonly string[];
    pendingSignature: string | undefined;
    failedSignature: string | undefined;
    confirmedSignatures: readonly string[];
    trackingRequests: readonly GmsolOrderTrackingRequest[];
    wrappedLamports: bigint;
  }) {
    const { parentError, pendingSignature } = params;
    const detail = parentError instanceof Error ? parentError.message : String(parentError);
    super(pendingSignature ? `${detail}; check signature ${pendingSignature} before retrying` : detail);
    this.name = "GmsolTransactionError";
    this.parentError = parentError;
    this.errorContext = params.errorContext;
    this.submittedSignatures = params.submittedSignatures;
    this.pendingSignature = pendingSignature;
    this.failedSignature = params.failedSignature;
    this.confirmedSignatures = params.confirmedSignatures;
    this.trackingRequests = params.trackingRequests;
    this.wrappedLamports = params.wrappedLamports;
  }
}

// Only the last transaction of a plan places orders, so an earlier confirmed one prepared the accounts.
export function hasOnlyPreparationConfirmed({
  confirmedSignatures,
  trackingRequests,
}: Pick<GmsolTransactionError, "confirmedSignatures" | "trackingRequests">) {
  return confirmedSignatures.length > 0 && trackingRequests.length === 0;
}

// A reconciled preparation carries the same evidence as one that confirmed during this send.
export function createPreparedSubmissionError({
  parentError,
  confirmedSignatures,
  failedSignature,
  wrappedLamports,
}: {
  parentError: ErrorLike;
  confirmedSignatures: readonly string[];
  failedSignature?: string;
  wrappedLamports: bigint;
}) {
  return new GmsolTransactionError({
    parentError,
    errorContext: failedSignature ? "minting" : "pending",
    submittedSignatures: failedSignature ? [...confirmedSignatures, failedSignature] : confirmedSignatures,
    pendingSignature: undefined,
    failedSignature,
    confirmedSignatures,
    trackingRequests: [],
    wrappedLamports,
  });
}

export function getGmsolTransactionFailure(failure: SolanaTransactionFailure, fallback: Error) {
  return isSolanaInsufficientFunds(failure) ? new GmsolInsufficientSolError(fallback, failure) : fallback;
}
