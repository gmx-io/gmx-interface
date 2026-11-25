import {
  address,
  isSolanaError,
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  type Signature,
  type TransactionError as SolanaTransactionError,
} from "@solana/kit";

import { SOLANA_SYSTEM_PROGRAM_ID } from "config/gmsol/program";

import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import { retryUntilSolanaSlotReached } from "./minContextSlot";
import { fetchSolanaTransaction, type SolanaRpc } from "./rpc";

export type SolanaTransactionFailure = { error: unknown; logs: readonly string[] | null };

export function isSolanaInsufficientFunds({ error, logs }: SolanaTransactionFailure) {
  if (
    error === "InsufficientFundsForFee" ||
    (typeof error === "object" && error !== null && "InsufficientFundsForRent" in error) ||
    isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE) ||
    isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT)
  )
    return true;
  // Custom(1) alone is also used by token and application programs. Require a System transfer log.
  const stack: string[] = [];
  let insufficientTransfer = false;
  for (const line of logs ?? []) {
    const invoked = /^Program (\w+) invoke \[\d+\]$/.exec(line);
    if (invoked) {
      if (!stack.length) insufficientTransfer = false;
      stack.push(invoked[1]);
    }
    if (stack[stack.length - 1] === SOLANA_SYSTEM_PROGRAM_ID && /^Transfer: insufficient lamports/.test(line)) {
      insufficientTransfer = true;
    }
    const completed = /^Program (\w+) (success|failed:)/.exec(line);
    if (completed && completed[1] === stack[stack.length - 1]) {
      stack.pop();
      // A program can catch a failed CPI. Only the failed top-level instruction owns the verdict.
      if (!stack.length && completed[2] === "failed:" && insufficientTransfer) return true;
    }
  }
  return false;
}

/** A simulation error can carry BigInt values, which JSON.stringify refuses to serialize. */
export function formatSolanaSimulationError(err: SolanaTransactionError) {
  return JSON.stringify(err, (_key, value) => (typeof value === "bigint" ? value.toString() : value));
}

/** The runtime reports a payer it cannot charge as a missing or invalid fee account. */
export function isSolanaPayerAccountError(error: unknown) {
  return (
    error === "AccountNotFound" ||
    error === "InvalidAccountForFee" ||
    isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND) ||
    isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE)
  );
}

/**
 * A missing payer account is a SOL failure only when the message carries a fee and a fresh read shows the wallet
 * is unfunded: a node behind the blockhash would otherwise report a funded wallet as missing.
 */
export async function readIsSolanaPayerUnfunded({
  failure,
  rpc,
  owner,
  minContextSlot,
  fee,
}: {
  failure: SolanaTransactionFailure;
  rpc: SolanaRpc;
  owner: string;
  minContextSlot: bigint | undefined;
  fee: bigint | null | undefined;
}) {
  if (!isSolanaPayerAccountError(failure.error)) return false;
  if (fee === null || fee === undefined || fee === 0n) return false;
  try {
    const { value } = await retryUntilSolanaSlotReached(() =>
      rpc
        .getMultipleAccounts([address(owner)], {
          encoding: "base64",
          commitment: "confirmed",
          minContextSlot,
        })
        .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) })
    );
    const payer = value[0];
    return (
      value.length === 1 &&
      (payer === null ||
        (payer?.owner === SOLANA_SYSTEM_PROGRAM_ID &&
          payer.executable === false &&
          payer.space === 0n &&
          payer.data[0] === "" &&
          payer.lamports === 0n))
    );
  } catch {
    // Diagnostic reads cannot replace the original failure when the payer cannot be verified.
    return false;
  }
}

/** Status owns the failed verdict; unavailable diagnostics must never turn it back into unknown. */
export async function fetchSolanaTransactionLogs({
  rpc,
  signature,
  error,
}: {
  rpc: SolanaRpc;
  signature: Signature;
  error: unknown;
}) {
  if (isSolanaInsufficientFunds({ error, logs: null })) return null;
  try {
    const transaction = await fetchSolanaTransaction({
      rpc,
      signature,
      signal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS),
    });
    return transaction?.meta?.logMessages ?? null;
  } catch {
    // Confirmation remains authoritative even when transaction history is unavailable.
    return null;
  }
}
