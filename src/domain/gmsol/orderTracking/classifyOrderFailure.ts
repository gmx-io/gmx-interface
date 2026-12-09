import {
  GmsolInsufficientSolError,
  GmsolPendingSubmissionError,
  GmsolSignatureExpiredError,
  GmsolSubmissionExpiredError,
  GmsolTransactionError,
  hasOnlyPreparationConfirmed,
} from "domain/gmsol/transactions/errors";
import { parseError, type ErrorLike } from "lib/errors";
import { SolanaWalletPromptTimeoutError } from "lib/solana/sendSignedTransaction";

import type { SolanaOrderNotificationState } from "./types";

type OrderFailureState = Pick<
  SolanaOrderNotificationState,
  "submission" | "signatures" | "failure" | "insufficientSol" | "debug"
>;

export function classifyOrderFailure(error: unknown, isPaySetToWsol: boolean): OrderFailureState {
  const sendError = error instanceof GmsolTransactionError ? error : undefined;
  const cause = sendError ? sendError.parentError : error;
  const signatures = sendError?.submittedSignatures ?? [];
  const pending = error instanceof GmsolPendingSubmissionError ? error.pendingSignature : sendError?.pendingSignature;
  const failed = sendError?.failedSignature;
  const confirmed = sendError?.confirmedSignatures ?? [];
  const ambiguous =
    failed === undefined && (pending !== undefined || signatures.some((value) => !confirmed.includes(value)));
  const parsed = parseError(cause as ErrorLike);
  return {
    submission: ambiguous ? "unknown" : "failed",
    signatures: [...new Set([...confirmed, ...signatures, ...(failed ? [failed] : pending ? [pending] : [])])],
    failure: ambiguous ? undefined : getFailure(sendError, cause, parsed?.isUserRejectedError, isPaySetToWsol),
    insufficientSol: !ambiguous && cause instanceof GmsolInsufficientSolError,
    debug:
      cause instanceof GmsolInsufficientSolError && cause.data
        ? `${parsed?.errorMessage}\n${cause.data.solana}`
        : parsed?.errorMessage,
  };
}

export function getPreparedWrappedLamports(error: unknown) {
  return error instanceof GmsolTransactionError && classifyOrderFailure(error, false).failure === "prepared"
    ? error.wrappedLamports
    : 0n;
}

function getFailure(
  sendError: GmsolTransactionError | undefined,
  cause: unknown,
  isUserRejected: boolean | undefined,
  isPaySetToWsol: boolean
): OrderFailureState["failure"] {
  if (sendError && hasOnlyPreparationConfirmed(sendError)) {
    return isPaySetToWsol && sendError.wrappedLamports > 0n ? "paySetToWsol" : "prepared";
  }
  if (cause instanceof GmsolSignatureExpiredError) return "signatureExpired";
  if (cause instanceof GmsolSubmissionExpiredError) return "expired";
  if (cause instanceof SolanaWalletPromptTimeoutError) return "walletTimeout";
  if (isUserRejected) return "rejected";
  return undefined;
}
