import type { OrderErrorContext } from "lib/errors";
import { solanaSubmissionGate } from "lib/solana/submissionGate";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/wallets/activeSolanaSession";

import {
  createPreparedSubmissionError,
  getGmsolTransactionFailure,
  GmsolPendingSubmissionError,
  GmsolSubmissionExpiredError,
  GmsolTransactionError,
} from "./errors";
import {
  clearPendingGmsolSubmission,
  getPendingGmsolSubmission,
  reconcileGmsolSubmission,
  type GmsolSubmissionOrigin,
  type GmsolSubmissionTarget,
  type PendingGmsolSubmission,
} from "./pendingSubmission";
import {
  prepareGmsolOrderTransactions,
  sendGmsolOrderPlanBatch,
  sendGmsolOrderTransactions,
  type GmsolPlanBatchItem,
  type GmsolPlanBatchResult,
  type GmsolSendResult,
  type GmsolTransactionProgress,
} from "./sendOrderTransactions";
import type { GmsolOrderAction, GmsolTransactionPlan } from "./types";
import { requireGmsol } from "./validateTransaction";

type CheckPendingOptions = {
  onChecking?: (record: PendingGmsolSubmission) => void;
};
type SubmitOptions = {
  origin: GmsolSubmissionOrigin | undefined;
  target?: GmsolSubmissionTarget;
  onProgress?: (progress: GmsolTransactionProgress) => void;
  onBroadcastStart?: () => void;
};
type OnConfirmed = (confirmation: { owner: string; slot: number }) => Promise<void>;
type SubmissionContext = { session: ActiveSolanaSession; onConfirmed: OnConfirmed };

export type GmsolSubmissionRequest = { owner: string | undefined; holder: "send" | "check" };
export type GmsolOrderSubmission = {
  owner: string;
  isActive: () => boolean;
  submit: (action: GmsolOrderAction, options?: SubmitOptions) => Promise<GmsolSendResult>;
  submitBatch?: (
    items: Array<{ action: GmsolOrderAction; options?: SubmitOptions }>
  ) => Promise<GmsolPlanBatchResult | undefined>;
  checkPending: (options?: CheckPendingOptions) => Promise<GmsolSendResult>;
  release: () => void;
};

// The TradeBox and the order actions mount separately, and only one of them may prompt or check at a time.
class GmsolOrderSubmitter {
  private holder: GmsolSubmissionRequest["holder"] | undefined;
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    const stopWatchingGate = solanaSubmissionGate.subscribe(listener);
    return () => {
      this.listeners.delete(listener);
      stopWatchingGate();
    };
  }

  notify() {
    this.listeners.forEach((listener) => listener());
  }

  getHolder() {
    return this.holder ?? (solanaSubmissionGate.getIsSubmitting() ? "send" : undefined);
  }

  // Synchronous, so a caller it refuses has neither shown a toast nor opened the wallet.
  acquire({
    owner,
    holder,
    onConfirmed,
  }: GmsolSubmissionRequest & { onConfirmed: OnConfirmed }): GmsolOrderSubmission | undefined {
    const session = solanaActiveSession.getSession();
    if (
      this.getHolder() !== undefined ||
      !owner ||
      session?.owner !== owner ||
      (holder === "send" && !solanaActiveSession.getSigner())
    ) {
      return undefined;
    }

    const releaseGate = solanaSubmissionGate.acquire(session);
    if (!releaseGate) return undefined;

    let isReleased = false;
    const release = () => {
      if (isReleased) return;
      isReleased = true;
      stopWatchingSession();
      this.holder = undefined;
      releaseGate();
      this.notify();
    };
    // A wallet or network change frees this lease, even if its prompt is still open.
    const stopWatchingSession = solanaActiveSession.subscribe(() => {
      if (!solanaActiveSession.getIsCurrent(session)) release();
    });
    this.holder = holder;
    this.notify();

    const startOperation = (next: GmsolSubmissionRequest["holder"]) => {
      requireGmsol(!isReleased, "Solana order submission already ended");
      requireGmsol(next !== "send" || holder === "send", "A status check cannot submit an order");
      // A record can appear between steps of a send. Check it without ever giving up the lease.
      if (this.holder !== next) {
        this.holder = next;
        this.notify();
      }
    };
    return {
      owner,
      isActive: () => !isReleased && solanaActiveSession.getIsCurrent(session),
      submit: async (action, options) => {
        startOperation("send");
        return sendGmsolOrder({ session, action, options, onConfirmed });
      },
      submitBatch: async (items) => {
        startOperation("send");
        return sendGmsolOrderBatch({ session, items, onConfirmed });
      },
      checkPending: async (options) => {
        startOperation("check");
        return checkPendingGmsolSubmission({ session, options, onConfirmed });
      },
      release,
    };
  }
}

export const gmsolOrderSubmitter = new GmsolOrderSubmitter();

export function subscribeToGmsolOrderSubmitter(listener: () => void) {
  return gmsolOrderSubmitter.subscribe(listener);
}

export function getIsGmsolOrderSubmitting() {
  return gmsolOrderSubmitter.getHolder() !== undefined;
}

function getGmsolApiSlot(slot: bigint): number {
  requireGmsol(slot <= BigInt(Number.MAX_SAFE_INTEGER), "Confirmation slot exceeds API precision");
  return Number(slot);
}

async function sendGmsolOrder({
  session,
  action,
  options,
  onConfirmed,
}: SubmissionContext & { action: GmsolOrderAction; options: SubmitOptions | undefined }): Promise<GmsolSendResult> {
  const { owner } = session;
  const isActive = () => solanaActiveSession.getIsCurrent(session);
  const pending = getPendingGmsolSubmission(owner);
  if (pending) throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature });
  const { origin, target, onProgress } = options ?? {};
  const { positionKey, orderKey } = target ?? {};
  let plan: GmsolTransactionPlan;
  let errorContext: OrderErrorContext = "simulation";
  try {
    plan = await prepareGmsolOrderTransactions({ owner, action });
    errorContext = "sending";
    requireGmsol(isActive(), "Solana order session changed before signing");
  } catch (parentError) {
    throw new GmsolTransactionError({
      parentError,
      errorContext,
      submittedSignatures: [],
      pendingSignature: undefined,
      failedSignature: undefined,
      confirmedSignatures: [],
      trackingRequests: [],
      wrappedLamports: 0n,
    });
  }
  return sendGmsolOrderTransactions({
    plan,
    origin,
    target: target && { positionKey, orderKey },
    onProgress,
    getWalletAddress: () => (isActive() ? owner : undefined),
    signTransaction: async (bytes) => {
      const signTransaction = solanaActiveSession.getSigner();
      requireGmsol(isActive() && signTransaction, "Connected Solana wallet changed");
      return signTransaction(bytes);
    },
    signAllTransactions: solanaActiveSession.getBatchSigner()
      ? async (transactions) => {
          const signAllTransactions = solanaActiveSession.getBatchSigner();
          requireGmsol(isActive() && signAllTransactions, "Connected Solana wallet changed");
          return signAllTransactions(transactions);
        }
      : undefined,
    onConfirmed: async ({ slot }) => onConfirmed({ owner, slot: getGmsolApiSlot(slot) }),
  });
}

async function sendGmsolOrderBatch({
  session,
  items,
  onConfirmed,
}: SubmissionContext & {
  items: Array<{ action: GmsolOrderAction; options?: SubmitOptions }>;
}): Promise<GmsolPlanBatchResult | undefined> {
  const { owner } = session;
  const isActive = () => solanaActiveSession.getIsCurrent(session);
  const pending = getPendingGmsolSubmission(owner);
  if (pending) throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature });
  const batchSigner = solanaActiveSession.getBatchSigner();
  if (!batchSigner || items.length <= 1) return undefined;

  const preparedItems: GmsolPlanBatchItem[] = [];
  let errorContext: OrderErrorContext = "simulation";
  try {
    for (const { action, options } of items) {
      const plan = await prepareGmsolOrderTransactions({ owner, action });
      if (plan.groups.length !== 1 || plan.groups[0].length !== 1) return undefined;
      preparedItems.push({
        plan,
        origin: options?.origin,
        target: options?.target && {
          positionKey: options.target.positionKey,
          orderKey: options.target.orderKey,
        },
        onProgress: options?.onProgress,
        onBroadcastStart: options?.onBroadcastStart,
      });
    }
    errorContext = "sending";
    requireGmsol(isActive(), "Solana order session changed before signing");
  } catch (parentError) {
    throw new GmsolTransactionError({
      parentError,
      errorContext,
      submittedSignatures: [],
      pendingSignature: undefined,
      failedSignature: undefined,
      confirmedSignatures: [],
      trackingRequests: [],
      wrappedLamports: 0n,
    });
  }

  return sendGmsolOrderPlanBatch({
    items: preparedItems,
    getWalletAddress: () => (isActive() ? owner : undefined),
    signTransaction: async (bytes) => {
      const signTransaction = solanaActiveSession.getSigner();
      requireGmsol(isActive() && signTransaction, "Connected Solana wallet changed");
      return signTransaction(bytes);
    },
    signAllTransactions: async (transactions) => {
      const signAllTransactions = solanaActiveSession.getBatchSigner();
      requireGmsol(isActive() && signAllTransactions, "Connected Solana wallet changed");
      return signAllTransactions(transactions);
    },
    onConfirmed: async ({ slot }) => onConfirmed({ owner, slot: getGmsolApiSlot(slot) }),
  });
}

async function checkPendingGmsolSubmission({
  session,
  options,
  onConfirmed,
}: SubmissionContext & { options: CheckPendingOptions | undefined }): Promise<GmsolSendResult> {
  const { owner } = session;
  const refreshErrors: unknown[] = [];
  const onChecking = options?.onChecking;
  const previous = await reconcileGmsolSubmission(owner, onChecking && { onChecking, refreshErrors });
  requireGmsol(solanaActiveSession.getIsCurrent(session), "Solana order session changed");
  requireGmsol(previous, "No valid order to submit");
  const { preparation } = previous;
  if (previous.expired) {
    clearPendingGmsolSubmission(owner, previous.signature);
    const expired = new GmsolSubmissionExpiredError(previous.signature);
    throw preparation
      ? createPreparedSubmissionError({
          parentError: expired,
          confirmedSignatures: preparation.signatures,
          wrappedLamports: preparation.wrappedLamports,
        })
      : expired;
  }
  if (previous.failure || previous.operation === "prepare") clearPendingGmsolSubmission(owner, previous.signature);
  if (previous.failure) {
    throw createPreparedSubmissionError({
      parentError: getGmsolTransactionFailure(
        previous.failure,
        new Error("The previous transaction failed. Review the order before submitting again.")
      ),
      confirmedSignatures: preparation?.signatures ?? [],
      failedSignature: previous.signature,
      wrappedLamports: preparation?.wrappedLamports ?? 0n,
    });
  }
  if (previous.operation === "prepare") {
    throw createPreparedSubmissionError({
      parentError: new Error("Previous account preparation confirmed. Submit the order again."),
      confirmedSignatures: [...(preparation?.signatures ?? []), previous.signature],
      wrappedLamports: (preparation?.wrappedLamports ?? 0n) + (previous.ownWrapLamports ?? 0n),
    });
  }
  const slot = getGmsolApiSlot(previous.slot);
  try {
    await onConfirmed({ owner, slot });
  } catch (error) {
    refreshErrors.push(error);
  }
  requireGmsol(solanaActiveSession.getIsCurrent(session), "Solana order session changed");
  clearPendingGmsolSubmission(owner, previous.signature);
  return {
    signatures: [previous.signature],
    slot: previous.slot,
    refreshErrors,
    trackingRequests: previous.orderAddresses.length
      ? [{ signature: previous.signature, slot: previous.slot, owner, orderAddresses: previous.orderAddresses }]
      : [],
  };
}
