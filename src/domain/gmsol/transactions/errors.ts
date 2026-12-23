import type { ErrorLike, OrderErrorContext } from "lib/errors";
import { isSolanaInsufficientFunds, type SolanaTransactionFailure } from "lib/solana/transactionFailure";

import type { GmsolOrderTrackingRequest } from "./sendOrderTransactions";

const MAX_SOLANA_DIAGNOSTIC_LENGTH = 8192;

export class GmsolInsufficientSolError extends Error {
  readonly errorContext = "simulation";
  readonly parentError: ErrorLike | undefined;
  readonly data: { solana: string } | undefined;

  constructor({
    parentError,
    transactionFailure,
    budget,
  }: {
    parentError?: ErrorLike;
    transactionFailure?: SolanaTransactionFailure;
    budget?: { simulatedWalletBalance: bigint; requiredReserve: bigint };
  } = {}) {
    super("Insufficient SOL for network and keeper fees, rent and wrapping");
    this.name = "GmsolInsufficientSolError";
    this.parentError = parentError;
    if (parentError || transactionFailure || budget) {
      // The shared parser consumes data at this depth. Keep diagnostics bounded and bigint/cycle safe.
      const seen = new WeakSet<object>();
      this.data = {
        solana: JSON.stringify(
          { message: parentError?.message, code: parentError?.code, ...transactionFailure, ...budget },
          (_, value) => {
            if (typeof value === "bigint") return value.toString();
            if (value && typeof value === "object") {
              if (seen.has(value)) return "[Circular]";
              seen.add(value);
            }
            if (value instanceof Error)
              return { ...value, name: value.name, message: value.message, cause: value.cause };
            return value;
          }
        ).slice(0, MAX_SOLANA_DIAGNOSTIC_LENGTH),
      };
    }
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

export class GmsolSignatureExpiredError extends Error {
  constructor() {
    super("The transaction expired and was not sent. Please try again.");
    this.name = "GmsolSignatureExpiredError";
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
  readonly preparedSignatures;
  readonly trackingRequests;
  readonly wrappedLamports;

  constructor(params: {
    parentError: ErrorLike;
    errorContext: OrderErrorContext;
    submittedSignatures: readonly string[];
    pendingSignature: string | undefined;
    failedSignature: string | undefined;
    confirmedSignatures: readonly string[];
    preparedSignatures?: readonly string[];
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
    this.preparedSignatures = params.preparedSignatures ?? [];
    this.trackingRequests = params.trackingRequests;
    this.wrappedLamports = params.wrappedLamports;
  }
}

// An earlier confirmed transaction without order creation prepared the accounts.
export function hasOnlyPreparationConfirmed({
  confirmedSignatures,
  preparedSignatures,
}: Pick<GmsolTransactionError, "confirmedSignatures" | "preparedSignatures">) {
  return confirmedSignatures.length > 0 && preparedSignatures.length === confirmedSignatures.length;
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
    preparedSignatures: confirmedSignatures,
    trackingRequests: [],
    wrappedLamports,
  });
}

export function getGmsolTransactionFailure(failure: SolanaTransactionFailure, fallback: Error) {
  return isSolanaInsufficientFunds(failure)
    ? new GmsolInsufficientSolError({ parentError: fallback, transactionFailure: failure })
    : fallback;
}
