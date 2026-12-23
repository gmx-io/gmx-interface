import { signature as solanaSignature } from "@solana/kit";

import type { OrderErrorContext } from "lib/errors";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/solana/activeSession";
import { getSolanaRpc } from "lib/solana/rpc";
import { fetchSolanaSignatureStatus, isSolanaStatusConfirmed } from "lib/solana/transactionExpiry";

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
  isGmsolBatchActive,
  reconcileGmsolSubmission,
  waitForGmsolBatchIdle,
  type GmsolSubmissionOrigin,
  type GmsolSubmissionTarget,
  type PendingGmsolBatchRemainder,
  type PendingGmsolNextBatchStep,
  type PendingGmsolSubmission,
} from "./pendingSubmission";
import {
  dedupeConfirmedOrders,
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
  shouldCheck?: (signature: string) => boolean;
  onChecking?: (record: PendingGmsolSubmission) => void;
};
type SubmitOptions = {
  origin: GmsolSubmissionOrigin | undefined;
  target?: GmsolSubmissionTarget;
  triggerPrice?: bigint;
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
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify() {
    this.listeners.forEach((listener) => listener());
  }

  getHolder() {
    return this.holder;
  }

  // Synchronous, so a caller it refuses has neither shown a toast nor opened the wallet.
  acquire({
    owner,
    holder,
    onConfirmed,
  }: GmsolSubmissionRequest & { onConfirmed: OnConfirmed }): GmsolOrderSubmission | undefined {
    const session = solanaActiveSession.getSession();
    if (
      this.holder !== undefined ||
      !owner ||
      session?.owner !== owner ||
      (holder === "send" && !solanaActiveSession.getSigner())
    ) {
      return undefined;
    }

    let isReleased = false;
    const release = () => {
      if (isReleased) return;
      isReleased = true;
      stopWatchingSession();
      this.holder = undefined;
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
      isActive: () => solanaActiveSession.getIsCurrent(session),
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
        triggerPrice: options?.triggerPrice,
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

type GmsolBatchContinuation = {
  status: "yes" | "no" | "unknown";
  batchRemainder?: PendingGmsolBatchRemainder;
};

function narrowBatchRemainder(
  remainder: PendingGmsolBatchRemainder,
  confirmedSteps: readonly PendingGmsolNextBatchStep[],
  remainingSteps: readonly PendingGmsolNextBatchStep[]
): PendingGmsolBatchRemainder {
  const confirmedOrders = dedupeConfirmedOrders([
    ...(remainder.confirmedOrders ?? []),
    ...confirmedSteps.flatMap((step) => step.changedOrders ?? []),
  ]);
  const confirmedOrderKinds = [...new Set([...(remainder.confirmedOrderKinds ?? []), ...confirmedOrders.map((o) => o.kind)])];
  const unsentCancelCount = remainingSteps.filter((step) => step.isCancel).length;
  const unsentOrderKinds = remainingSteps.flatMap((step) => step.createKinds ?? []);
  const unsentUpdateOrderKinds = remainingSteps.flatMap((step) => step.updateKinds ?? []);
  const nextSignatures = remainingSteps.map((step) => step.signature);
  return {
    unsentCount: remainingSteps.length,
    hasConfirmedSteps: true,
    ...(unsentCancelCount ? { unsentCancelCount } : {}),
    ...(unsentOrderKinds.length ? { unsentOrderKinds } : {}),
    ...(unsentUpdateOrderKinds.length ? { unsentUpdateOrderKinds } : {}),
    ...(nextSignatures.length ? { nextSignatures } : {}),
    ...(remainingSteps.length > 1 ? { nextSteps: [...remainingSteps] } : {}),
    ...(confirmedOrderKinds.length ? { confirmedOrderKinds } : {}),
    ...(confirmedOrders.length ? { confirmedOrders } : {}),
  };
}

async function didGmsolBatchContinue(
  owner: string,
  previous: Pick<PendingGmsolSubmission, "signature" | "batchRemainder">,
  signal: AbortSignal
): Promise<GmsolBatchContinuation> {
  const remainder = previous.batchRemainder;
  if (!remainder || remainder.unsentCount <= 0) return { status: "no" };
  const nextSteps = remainder.nextSteps;
  const nextSignatures = nextSteps?.map((step) => step.signature) ?? remainder.nextSignatures;
  const isStoredNextStep = (current: PendingGmsolSubmission | undefined) =>
    current !== undefined &&
    current.signature !== previous.signature &&
    (nextSignatures ? nextSignatures.includes(current.signature) : true);

  let current = getPendingGmsolSubmission(owner);
  if (current?.signature === previous.signature || isStoredNextStep(current)) {
    const active = await isGmsolBatchActive(owner);
    // A tab still sending the rest may yet fail to send it: wait until it ends, then read the outcome on chain.
    if (active === true && !(await waitForGmsolBatchIdle(owner, signal))) return { status: "unknown" };
    current = getPendingGmsolSubmission(owner);
    if (current?.signature === previous.signature) {
      return { status: active === "unknown" ? "unknown" : "no" };
    }
  }
  if (!nextSignatures?.length) return { status: "unknown" };
  let confirmedPrefixCount = 0;
  const withNarrowedRemainder = (status: "no" | "unknown"): GmsolBatchContinuation =>
    nextSteps && confirmedPrefixCount > 0
      ? {
          status,
          batchRemainder: narrowBatchRemainder(
            remainder,
            nextSteps.slice(0, confirmedPrefixCount),
            nextSteps.slice(confirmedPrefixCount)
          ),
        }
      : { status };
  try {
    const rpc = getSolanaRpc();
    for (let index = 0; index < nextSignatures.length; index++) {
      const { value } = await fetchSolanaSignatureStatus({
        rpc,
        signature: solanaSignature(nextSignatures[index]),
      });
      const nextStatus = value[0];
      if (!nextStatus || !isSolanaStatusConfirmed(nextStatus)) {
        return withNarrowedRemainder("unknown");
      }
      if (nextStatus.err !== null) {
        return withNarrowedRemainder("no");
      }
      confirmedPrefixCount = index + 1;
    }
    return { status: "yes" };
  } catch {
    return withNarrowedRemainder("unknown");
  }
}

// Covers another tab's remaining sends and confirmations; past it the remainder reads as unknown.
const BATCH_CONTINUATION_WAIT_MS = 150_000;

async function waitForBatchContinuation(
  session: ActiveSolanaSession,
  previous: Pick<PendingGmsolSubmission, "signature" | "batchRemainder">
) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), BATCH_CONTINUATION_WAIT_MS);
  const stopWatchingSession = solanaActiveSession.subscribe(() => {
    if (!solanaActiveSession.getIsCurrent(session)) controller.abort();
  });
  try {
    return await didGmsolBatchContinue(session.owner, previous, controller.signal);
  } finally {
    clearTimeout(timeoutId);
    stopWatchingSession();
  }
}

async function checkPendingGmsolSubmission({
  session,
  options,
  onConfirmed,
}: SubmissionContext & { options: CheckPendingOptions | undefined }): Promise<GmsolSendResult> {
  const { owner } = session;
  const refreshErrors: unknown[] = [];
  const previous = await reconcileGmsolSubmission(owner, options && { ...options, refreshErrors });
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
  if (previous.failure) {
    clearPendingGmsolSubmission(owner, previous.signature);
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
  const slot = getGmsolApiSlot(previous.slot);
  try {
    await onConfirmed({ owner, slot });
  } catch (error) {
    refreshErrors.push(error);
  }
  requireGmsol(solanaActiveSession.getIsCurrent(session), "Solana order session changed");
  const batchContinuation = await waitForBatchContinuation(session, previous);
  requireGmsol(solanaActiveSession.getIsCurrent(session), "Solana order session changed");
  if (batchContinuation.status !== "yes") {
    clearPendingGmsolSubmission(owner, previous.signature);
  }
  if (previous.operation === "prepare") {
    throw createPreparedSubmissionError({
      parentError: new Error("Previous account preparation confirmed. Submit the order again."),
      confirmedSignatures: [...(preparation?.signatures ?? []), previous.signature],
      wrappedLamports: (preparation?.wrappedLamports ?? 0n) + (previous.ownWrapLamports ?? 0n),
    });
  }
  return {
    signatures: [previous.signature],
    slot: previous.slot,
    refreshErrors,
    trackingRequests: previous.orderAddresses.length
      ? [{ signature: previous.signature, slot: previous.slot, owner, orderAddresses: previous.orderAddresses }]
      : [],
    ...(batchContinuation.status === "yes"
      ? { batchContinued: true }
      : batchContinuation.status === "unknown"
        ? { batchContinued: "unknown" }
        : {}),
    ...(batchContinuation.batchRemainder ? { batchRemainder: batchContinuation.batchRemainder } : {}),
  };
}
