import {
  isSolanaError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__TRANSACTION_ERROR__ALREADY_PROCESSED,
  type Base64EncodedWireTransaction,
  type Signature,
} from "@solana/kit";

import { createAnySignal } from "lib/abortSignalHelpers";
import { sleepWithSignal } from "lib/sleep";
import { walletRequestTracker } from "lib/wallets/walletRequestTracker";

import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import type { SolanaRpc } from "./rpc";
import { fetchSolanaSignatureStatus, isSolanaStatusConfirmed, isSolanaTransactionExpired } from "./transactionExpiry";
import { fetchSolanaTransactionLogs, type SolanaTransactionFailure } from "./transactionFailure";

// Bound the wallet prompt separately; block height, not elapsed time, determines blockhash expiry.
const WALLET_PROMPT_TIMEOUT_MS = 120_000;
const CONFIRM_TIMEOUT_MS = 90_000;
const CONFIRM_POLL_INTERVAL_MS = 1_000;
const RESEND_INTERVAL_MS = 2_000;

export class SolanaWalletPromptTimeoutError extends Error {
  constructor() {
    super("Wallet signature request timed out");
    this.name = "SolanaWalletPromptTimeoutError";
  }
}

export function withSolanaWalletPromptTimeout<T>(prompt: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const signature = Promise.race([
    prompt,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new SolanaWalletPromptTimeoutError()), WALLET_PROMPT_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));

  return walletRequestTracker.track(() => signature);
}

export function broadcastSolanaTransaction({
  rpc,
  wire,
  minContextSlot,
  abortSignal,
}: {
  rpc: SolanaRpc;
  wire: Base64EncodedWireTransaction;
  minContextSlot: bigint;
  abortSignal: AbortSignal;
}) {
  return rpc
    .sendTransaction(wire, {
      encoding: "base64",
      skipPreflight: false,
      preflightCommitment: "confirmed",
      minContextSlot,
      maxRetries: 0n,
    })
    .send({ abortSignal });
}

export function getIsSolanaPreflightFailure(error: unknown) {
  return isSolanaError(error, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE);
}

export function getIsSolanaAlreadyProcessed(error: unknown) {
  if (isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__ALREADY_PROCESSED)) return true;
  if (!isSolanaError(error, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE)) return false;
  return (
    isSolanaError(error.cause, SOLANA_ERROR__TRANSACTION_ERROR__ALREADY_PROCESSED) ||
    /already been processed/i.test(error.message)
  );
}

function confirmationRpcSignal(signal: AbortSignal) {
  return createAnySignal([signal, AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS)]);
}

// Same bytes keep one signature, so at most one copy lands; a rejected copy says nothing about an earlier one.
async function resendSolanaTransaction({
  rpc,
  wire,
  shouldResend,
  fetchTradingEnabled,
  signal,
}: {
  rpc: SolanaRpc;
  wire: Base64EncodedWireTransaction;
  shouldResend: () => boolean;
  fetchTradingEnabled: () => Promise<boolean>;
  signal: AbortSignal;
}) {
  const resend = async () =>
    rpc
      .sendTransaction(wire, { encoding: "base64", skipPreflight: true, maxRetries: 0n })
      .send({ abortSignal: confirmationRpcSignal(signal) });
  while (!signal.aborted) {
    await sleepWithSignal(RESEND_INTERVAL_MS, signal).catch(() => undefined);
    if (!shouldResend()) return;
    // Fail closed on an unavailable flag. The independent status poll still owns the original signature.
    if (!(await fetchTradingEnabled().catch(() => false)) || !shouldResend()) return;
    await resend().catch(() => undefined);
  }
}

export type SolanaConfirmation =
  | { status: "confirmed"; slot: bigint }
  | ({ status: "failed" } & SolanaTransactionFailure)
  | { status: "expired" }
  | { status: "timedOut" };

export async function waitForSolanaConfirmation({
  rpc,
  wire,
  signature,
  lastValidBlockHeight,
  shouldResend,
  fetchTradingEnabled,
}: {
  rpc: SolanaRpc;
  wire: Base64EncodedWireTransaction;
  signature: Signature;
  lastValidBlockHeight: bigint;
  shouldResend: () => boolean;
  fetchTradingEnabled: () => Promise<boolean>;
}): Promise<SolanaConfirmation> {
  const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
  const lifetime = new AbortController();
  const isWaiting = () => !lifetime.signal.aborted && Date.now() < deadline;
  void resendSolanaTransaction({
    rpc,
    wire,
    shouldResend: () => isWaiting() && shouldResend(),
    signal: lifetime.signal,
    fetchTradingEnabled,
  });

  async function poll(): Promise<SolanaConfirmation | { status: "failed"; error: unknown }> {
    while (isWaiting()) {
      // A failed poll proves nothing about the transaction.
      const status = await fetchSolanaSignatureStatus({
        rpc,
        signature,
        abortSignal: confirmationRpcSignal(lifetime.signal),
      }).then(
        ({ value }) => value[0],
        () => null
      );
      if (!isWaiting()) break;
      if (status && isSolanaStatusConfirmed(status)) {
        return status.err === null
          ? { status: "confirmed", slot: status.slot }
          : { status: "failed", error: status.err };
      }
      if (!status) {
        const expired = await isSolanaTransactionExpired(
          signature,
          lastValidBlockHeight,
          confirmationRpcSignal(lifetime.signal)
        ).catch(() => false);
        if (!isWaiting()) break;
        if (expired) return { status: "expired" };
      }
      await sleepWithSignal(CONFIRM_POLL_INTERVAL_MS, lifetime.signal);
    }
    return { status: "timedOut" };
  }

  let confirmation;
  try {
    confirmation = await Promise.race([
      sleepWithSignal(CONFIRM_TIMEOUT_MS, lifetime.signal).then(() => ({ status: "timedOut" }) as const),
      poll(),
    ]);
  } finally {
    lifetime.abort();
  }
  return confirmation.status === "failed"
    ? { ...confirmation, logs: await fetchSolanaTransactionLogs({ rpc, signature, error: confirmation.error }) }
    : confirmation;
}
