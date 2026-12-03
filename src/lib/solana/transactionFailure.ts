import {
  isSolanaError,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
  type Signature,
} from "@solana/kit";

import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import type { SolanaRpc } from "./rpc";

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
    if (
      stack[stack.length - 1] === "11111111111111111111111111111111" &&
      /^Transfer: insufficient lamports/.test(line)
    ) {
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

/** Status owns the failed verdict; unavailable diagnostics must never turn it back into unknown. */
export async function fetchSolanaTransactionFailure(rpc: SolanaRpc, signature: Signature, error: unknown) {
  let logs: readonly string[] | null = null;
  if (!isSolanaInsufficientFunds({ error, logs })) {
    try {
      logs = await rpc
        .getTransaction(signature, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
          encoding: "json",
        })
        .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) })
        .then((transaction) => transaction?.meta?.logMessages ?? null);
    } catch {
      // Confirmation remains authoritative even when transaction history is unavailable.
    }
  }
  return { error, logs };
}
