import {
  isSolanaError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  type Base64EncodedWireTransaction,
  type Signature,
} from "@solana/kit";

import { sleep } from "lib/sleep";

import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import type { SolanaRpc } from "./rpc";
import { fetchSolanaSignatureStatus, isSolanaStatusConfirmed, isSolanaTransactionExpired } from "./transactionExpiry";

// A blockhash lives 150 blocks, so a signature given after this could no longer land.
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

export function withSolanaWalletPromptTimeout(prompt: Promise<Uint8Array>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    prompt,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new SolanaWalletPromptTimeoutError()), WALLET_PROMPT_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function broadcastSolanaTransaction({
  rpc,
  wire,
  minContextSlot,
}: {
  rpc: SolanaRpc;
  wire: Base64EncodedWireTransaction;
  minContextSlot?: bigint;
}) {
  return rpc
    .sendTransaction(wire, {
      encoding: "base64",
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 0n,
      ...(minContextSlot === undefined ? {} : { minContextSlot }),
    })
    .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
}

export function getIsSolanaPreflightFailure(error: unknown) {
  return isSolanaError(error, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE);
}

// Same bytes keep one signature, so at most one copy lands; a rejected copy says nothing about an earlier one.
async function resendSolanaTransaction({
  rpc,
  wire,
  shouldResend,
}: {
  rpc: SolanaRpc;
  wire: Base64EncodedWireTransaction;
  shouldResend: () => boolean;
}) {
  const resend = async () =>
    rpc
      .sendTransaction(wire, { encoding: "base64", skipPreflight: true, maxRetries: 0n })
      .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
  for (;;) {
    await sleep(RESEND_INTERVAL_MS);
    if (!shouldResend()) return;
    void resend().catch(() => undefined);
  }
}

export type SolanaConfirmation =
  | { status: "confirmed"; slot: bigint }
  | { status: "failed" }
  | { status: "expired" }
  | { status: "timedOut" };

export async function waitForSolanaConfirmation({
  rpc,
  wire,
  signature,
  lastValidBlockHeight,
  shouldResend,
}: {
  rpc: SolanaRpc;
  wire: Base64EncodedWireTransaction;
  signature: Signature;
  lastValidBlockHeight: bigint;
  shouldResend: () => boolean;
}): Promise<SolanaConfirmation> {
  const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
  let isWaiting = true;
  void resendSolanaTransaction({
    rpc,
    wire,
    shouldResend: () => isWaiting && Date.now() < deadline && shouldResend(),
  });
  try {
    for (;;) {
      // A failed poll proves nothing about the transaction, so it counts as no status until the deadline.
      const status = await fetchSolanaSignatureStatus({ rpc, signature }).then(
        ({ value }) => value[0],
        () => null
      );
      if (status) {
        if (status.err !== null && isSolanaStatusConfirmed(status)) {
          return { status: "failed" };
        }
        if (isSolanaStatusConfirmed(status)) {
          return { status: "confirmed", slot: status.slot };
        }
      }
      if (!status && (await isSolanaTransactionExpired({ signature, lastValidBlockHeight }).catch(() => false))) {
        return { status: "expired" };
      }
      if (Date.now() >= deadline) return { status: "timedOut" };
      await sleep(CONFIRM_POLL_INTERVAL_MS);
    }
  } finally {
    isWaiting = false;
  }
}
