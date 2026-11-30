import { useCallback, useSyncExternalStore } from "react";
import { mutate } from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { refreshGmsolAccountDataAfterTransaction } from "domain/gmsol/useGmsolAccountData";
import { getSolanaBalancesKey } from "domain/gmsol/useGmsolWalletBalances";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/solana/activeSession";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import type { GmxApiSdk } from "sdk/clients/v2";

import {
  clearPendingGmsolSubmission,
  getPendingGmsolSubmission,
  GmsolPendingSubmissionError,
  GmsolSubmissionExpiredError,
  reconcileGmsolSubmission,
  setPendingGmsolSubmission,
  type GmsolSubmissionOrigin,
} from "./pendingSubmission";
import {
  GmsolTransactionError,
  prepareGmsolOrderTransactions,
  sendGmsolOrderTransactions,
  type GmsolSendResult,
} from "./sendOrderTransactions";
import type { GmsolOrderAction } from "./types";
import { requireGmsol } from "./validateTransaction";

type SubmitOptions = { origin?: GmsolSubmissionOrigin; onSubmitted: (result: GmsolSendResult) => void };

export type GmsolOrderSubmission = {
  owner: string;
  isActive: () => boolean;
  submit: (action: GmsolOrderAction | undefined, options?: SubmitOptions) => Promise<GmsolSendResult>;
  release: () => void;
};

// The TradeBox and the order actions mount separately, and only one of them may prompt the wallet at a time.
class GmsolOrderSubmitter {
  private isSubmitting = false;
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify() {
    this.listeners.forEach((listener) => listener());
  }

  getIsSubmitting() {
    return this.isSubmitting;
  }

  // Synchronous, so a caller it refuses has neither shown a toast nor opened the wallet.
  acquire({ owner, sdk }: { owner: string | undefined; sdk: GmxApiSdk | undefined }): GmsolOrderSubmission | undefined {
    const session = solanaActiveSession.getSession();
    if (this.isSubmitting || !sdk || !owner || session?.owner !== owner || !solanaActiveSession.getSigner())
      return undefined;
    this.isSubmitting = true;
    this.notify();
    let isReleased = false;
    // A flow whose owner or network changed can no longer sign or send, so a stuck prompt stops blocking others.
    const stopWatchingSession = solanaActiveSession.subscribe(() => {
      if (!solanaActiveSession.getIsCurrent(session)) release();
    });
    const release = () => {
      if (isReleased) return;
      isReleased = true;
      stopWatchingSession();
      this.isSubmitting = false;
      this.notify();
    };

    return {
      owner,
      isActive: () => solanaActiveSession.getIsCurrent(session),
      submit: async (action, options) => {
        requireGmsol(!isReleased, "Solana order submission already ended");
        return submitGmsolOrder(session, sdk, action, options);
      },
      release,
    };
  }
}

const gmsolOrderSubmitter = new GmsolOrderSubmitter();

export function subscribeToGmsolOrderSubmitter(listener: () => void) {
  return gmsolOrderSubmitter.subscribe(listener);
}

export function getIsGmsolOrderSubmitting() {
  return gmsolOrderSubmitter.getIsSubmitting();
}

async function submitGmsolOrder(
  session: ActiveSolanaSession,
  sdk: GmxApiSdk,
  action: GmsolOrderAction | undefined,
  options: SubmitOptions | undefined
): Promise<GmsolSendResult> {
  const { owner } = session;
  const isActive = () => solanaActiveSession.getIsCurrent(session);
  if (action) {
    const pending = getPendingGmsolSubmission(owner);
    if (pending) throw new GmsolPendingSubmissionError(pending.signature);
    const plan = await prepareGmsolOrderTransactions({ owner, action });
    requireGmsol(isActive(), "Solana order session changed before signing");
    return sendGmsolOrderTransactions({
      plan,
      origin: options?.origin,
      getWalletAddress: () => (isActive() ? owner : undefined),
      signTransaction: async (bytes) => {
        const signTransaction = solanaActiveSession.getSigner();
        requireGmsol(isActive() && signTransaction, "Connected Solana wallet changed");
        return signTransaction(bytes);
      },
      onSubmitted: (result) => {
        if (isActive()) options?.onSubmitted(result);
      },
      onConfirmed: async ({ slot }) => {
        requireGmsol(slot <= BigInt(Number.MAX_SAFE_INTEGER), "Confirmation slot exceeds API precision");
        await Promise.all([
          mutate(getSolanaBalancesKey(SOLANA_NETWORK_ID, owner)),
          refreshGmsolAccountDataAfterTransaction(sdk, owner, Number(slot)),
        ]);
      },
    });
  }

  const previous = await reconcileGmsolSubmission(owner);
  requireGmsol(isActive(), "Solana order session changed");
  requireGmsol(previous, "No valid order to submit");
  const { preparation } = previous;
  // Shaped like the sender's error when a preparation lands but its orders do not: the toast says accounts are ready.
  const prepared = (
    error: Error,
    confirmed: string[],
    failedSignature?: string,
    { ownWrapLamports = 0n }: { ownWrapLamports?: bigint } = {}
  ) =>
    new GmsolTransactionError(
      error,
      failedSignature ? [...confirmed, failedSignature] : confirmed,
      undefined,
      [],
      [],
      failedSignature,
      confirmed,
      { wrappedLamports: (preparation?.wrappedLamports ?? 0n) + ownWrapLamports }
    );
  if (previous.expired) {
    clearPendingGmsolSubmission(owner, previous.signature);
    const expired = new GmsolSubmissionExpiredError(previous.signature);
    throw preparation ? prepared(expired, preparation.signatures) : expired;
  }
  if (previous.failed || previous.operation === "prepare") setPendingGmsolSubmission(owner, undefined);
  if (previous.failed) {
    const failureError = new Error("The previous transaction failed. Review the order before submitting again.");
    throw preparation ? prepared(failureError, preparation.signatures, previous.signature) : failureError;
  }
  if (previous.operation === "prepare") {
    const error = new Error("Previous account preparation confirmed. Submit the order again.");
    throw prepared(error, [...(preparation?.signatures ?? []), previous.signature], undefined, {
      ownWrapLamports: previous.ownWrapLamports,
    });
  }
  requireGmsol(previous.slot <= BigInt(Number.MAX_SAFE_INTEGER), "Confirmation slot exceeds API precision");
  const refreshErrors: unknown[] = [];
  await Promise.all([
    mutate(getSolanaBalancesKey(SOLANA_NETWORK_ID, owner)),
    refreshGmsolAccountDataAfterTransaction(sdk, owner, Number(previous.slot)),
  ]).catch((error) => refreshErrors.push(error));
  requireGmsol(isActive(), "Solana order session changed");
  setPendingGmsolSubmission(owner, undefined);
  const result: GmsolSendResult = {
    signatures: [previous.signature],
    slot: previous.slot,
    refreshErrors,
    orders: [],
    trackingErrors: [],
    trackingRequests: previous.orderAddresses.length
      ? [{ signature: previous.signature, slot: previous.slot, owner, orderAddresses: previous.orderAddresses }]
      : [],
  };
  options?.onSubmitted(result);
  return result;
}

/** Lazy Solana adapter for the shared order-entry/editor consumers (FESOL-19). */
export function useGmsolOrderTransactions() {
  const sdk = useGmxSdk(SOLANA_NETWORK_ID);
  const wallet = useSolanaWalletSession();
  const isSubmitting = useSyncExternalStore(subscribeToGmsolOrderSubmitter, getIsGmsolOrderSubmitting);
  const acquire = useCallback((owner: string | undefined) => gmsolOrderSubmitter.acquire({ owner, sdk }), [sdk]);

  return {
    acquire,
    isSubmitting,
    hasPendingSubmission: Boolean(wallet.address && getPendingGmsolSubmission(wallet.address)),
  };
}
