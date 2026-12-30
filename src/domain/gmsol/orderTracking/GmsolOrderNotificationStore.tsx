import { useEffect, useSyncExternalStore } from "react";
import { toast } from "react-toastify";

import { GmsolSubmissionExpiredError, GmsolTransactionError } from "domain/gmsol/transactions/errors";
import type { PendingGmsolBatchRemainder } from "domain/gmsol/transactions/pendingSubmission";
import type { GmsolOrderTrackingRequest } from "domain/gmsol/transactions/sendOrderTransactions";
import { refreshGmsolAccountDataAfterTransaction } from "domain/gmsol/useGmsolAccountData";
import { helperToast } from "lib/helperToast";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/solana/activeSession";
import type { GmxApiSdk } from "sdk/clients/v2";

import { SolanaOrderStatusNotification } from "components/StatusNotification/SolanaOrderStatusNotification";

import { classifyOrderFailure } from "./classifyOrderFailure";
import type { SolanaOrderNotificationState } from "./types";
import { watchSubmittedOrders } from "./watchSubmittedOrders";

type SolanaOrderNotificationRequest = Pick<SolanaOrderNotificationState, "operation" | "orders" | "trackExecution"> & {
  session: ActiveSolanaSession;
  stepKey: string;
  isBatch?: boolean;
  automaticRecovery?: boolean;
};

type OrderNotificationRecord = {
  session: ActiveSolanaSession;
  state: SolanaOrderNotificationState;
  stepKey: string | undefined;
};

type NotificationTarget = {
  session: ActiveSolanaSession;
  sdk: GmxApiSdk | undefined;
  trackExecution: boolean;
};

type NotificationFailure = NotificationTarget & {
  stepKey: string;
  stepIndex?: number;
  hasUnsentBatchSteps?: boolean;
  batchRemainder?: PendingGmsolBatchRemainder;
  error: unknown;
  onPrepared: (() => boolean) | undefined;
};

type PendingStep = {
  session: ActiveSolanaSession;
  toastId: number | undefined;
  sentSignature: string | undefined;
  confirmedSignatures: string[];
  trackingRequests: GmsolOrderTrackingRequest[];
};

// Toasts and tracking outlive the TradeBox or order list that started them.
class GmsolOrderNotificationStore {
  private readonly notifications = new Map<number, OrderNotificationRecord>();
  private readonly pendingSteps = new Map<string, PendingStep>();
  // Release all presentation and tracking data on a switch. Only an outstanding step may report a late error.
  private readonly interruptedSteps = new WeakMap<ActiveSolanaSession, Set<string>>();
  private readonly trackers = new Map<AbortController, ActiveSolanaSession>();
  private readonly listeners = new Set<() => void>();
  private lastToastId = 0;
  private isWatchingSession = false;

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  getNotification(toastId: number) {
    return this.notifications.get(toastId)?.state;
  }

  private update(toastId: number | undefined, changes: Partial<SolanaOrderNotificationState>) {
    if (toastId === undefined) return;
    const notification = this.notifications.get(toastId);
    if (!notification) return;
    notification.state = { ...notification.state, ...changes };
    this.notify();
  }

  private close(toastId: number) {
    const notification = this.notifications.get(toastId);
    if (!notification) return;
    if (notification.stepKey !== undefined) {
      const step = this.pendingSteps.get(notification.stepKey);
      if (step?.toastId === toastId) step.toastId = undefined;
    }
    this.notifications.delete(toastId);
    this.notify();
  }

  // A network switch remounts the ToastContainer without calling onClose, so the store ends that session itself.
  private endInactiveSessions() {
    const session = solanaActiveSession.getSession();
    for (const [controller, trackedSession] of this.trackers) {
      if (trackedSession === session) continue;
      controller.abort();
      this.trackers.delete(controller);
    }
    for (const [key, step] of this.pendingSteps) {
      if (step.session === session) continue;
      let interrupted = this.interruptedSteps.get(step.session);
      if (!interrupted) {
        interrupted = new Set<string>();
        this.interruptedSteps.set(step.session, interrupted);
      }
      interrupted.add(key);
      this.pendingSteps.delete(key);
    }
    for (const [toastId, notification] of this.notifications) {
      if (notification.session === session) continue;
      this.close(toastId);
      toast.dismiss(toastId);
    }
  }

  begin({
    session,
    stepKey,
    operation,
    orders,
    trackExecution,
    isBatch,
    automaticRecovery,
  }: SolanaOrderNotificationRequest) {
    if (this.pendingSteps.has(stepKey)) return;
    if (!this.isWatchingSession) {
      this.isWatchingSession = true;
      solanaActiveSession.subscribe(() => this.endInactiveSessions());
    }
    const toastId = (this.lastToastId = Math.max(Date.now(), this.lastToastId + 1));
    const state: SolanaOrderNotificationState = {
      operation,
      orders,
      ...(isBatch && orders.length > 1 ? { stepStates: orders.map(() => ({ submission: "sending" as const })) } : {}),
      trackExecution,
      isTracking: false,
      submission: "sending",
      signatures: [],
      execution: "unresolved",
      cancelledBy: undefined,
      executionSignature: undefined,
      failure: undefined,
      insufficientSol: false,
      debug: undefined,
    };
    this.notifications.set(toastId, { session, state, stepKey });
    this.pendingSteps.set(stepKey, {
      session,
      toastId,
      sentSignature: undefined,
      confirmedSignatures: [],
      trackingRequests: [],
    });
    try {
      const showToast = automaticRecovery
        ? toast
        : trackExecution && orders.length === 1
          ? helperToast.success
          : helperToast.info;
      showToast(<SolanaOrderNotificationToast toastId={toastId} />, {
        autoClose: false,
        closeOnClick: false,
        toastId,
        onClose: () => this.close(toastId),
      });
    } catch (error) {
      this.close(toastId);
      throw error;
    }
  }

  sent(stepKey: string, signature: string) {
    const step = this.pendingSteps.get(stepKey);
    // An accepted broadcast is not a confirmation. Keep its link without changing the displayed status.
    if (step) step.sentSignature = signature;
  }

  // null acknowledges an interrupted step; undefined means this terminal event does not own anything.
  private takeStep(stepKey: string, session: ActiveSolanaSession): PendingStep | null | undefined {
    const step = this.pendingSteps.get(stepKey);
    if (step?.session !== session) {
      const interrupted = this.interruptedSteps.get(session);
      if (!interrupted?.delete(stepKey)) return;
      if (!interrupted.size) this.interruptedSteps.delete(session);
      return null;
    }
    this.pendingSteps.delete(stepKey);
    const notification = step.toastId === undefined ? undefined : this.notifications.get(step.toastId);
    if (notification) notification.stepKey = undefined;
    return step;
  }

  confirm({
    stepKey,
    stepIndex,
    batchRemainder,
    isBatchRemainderUnknown,
    signature,
    trackingRequest,
    isLast,
    ...target
  }: NotificationTarget & {
    stepKey: string;
    stepIndex?: number;
    batchRemainder?: PendingGmsolBatchRemainder;
    isBatchRemainderUnknown?: boolean;
    signature: string;
    trackingRequest: GmsolOrderTrackingRequest | undefined;
    isLast: boolean;
  }) {
    const step = isLast ? this.takeStep(stepKey, target.session) : this.pendingSteps.get(stepKey);
    if (!step || step.session !== target.session || !solanaActiveSession.getIsCurrent(target.session)) return;
    step.sentSignature = undefined;
    step.confirmedSignatures.push(signature);
    if (trackingRequest?.signature === signature) step.trackingRequests.push(trackingRequest);
    if (stepIndex !== undefined && step.toastId !== undefined) {
      const notification = this.notifications.get(step.toastId);
      if (notification?.state.stepStates?.[stepIndex]) {
        const nextSteps = notification.state.stepStates.map((item, idx) =>
          idx === stepIndex ? { submission: "submitted" as const, signature } : item
        );
        this.update(step.toastId, { stepStates: nextSteps });
      }
    }
    if (!isLast) return;
    this.settle({
      ...target,
      toastId: step.toastId,
      signatures: step.confirmedSignatures,
      trackingRequests: step.trackingRequests,
      batchRemainder,
      isBatchRemainderUnknown,
      failure: undefined,
    });
  }

  fail(params: NotificationFailure) {
    const step = this.takeStep(params.stepKey, params.session);
    if (step === undefined) return;
    // Report even for an ended session, and still settle the toast if the diagnostics sink throws.
    try {
      reportHandledRejection("solana.order")(params.error);
    } finally {
      if (step !== null) this.applyFailure(params, step);
    }
  }

  private applyFailure(
    { error, onPrepared, stepIndex, hasUnsentBatchSteps, batchRemainder, ...target }: NotificationFailure,
    step: PendingStep
  ) {
    if (!solanaActiveSession.getIsCurrent(target.session)) return;
    const sendError = error instanceof GmsolTransactionError ? error : undefined;
    const cause = sendError?.parentError ?? error;
    const failure = classifyOrderFailure(error);
    const sent = step.sentSignature;
    if (
      sent &&
      failure.submission !== "unknown" &&
      sendError?.failedSignature !== sent &&
      !sendError?.confirmedSignatures.includes(sent) &&
      !(cause instanceof GmsolSubmissionExpiredError && cause.expiredSignature === sent)
    ) {
      // An exception without an on-chain verdict cannot turn an accepted broadcast into a definitive failure.
      failure.submission = "unknown";
      failure.signatures = [...step.confirmedSignatures, sent];
      failure.failure = undefined;
      failure.insufficientSol = false;
    }
    try {
      if (failure.failure === "prepared" && sendError && sendError.wrappedLamports > 0n && onPrepared?.()) {
        failure.failure = "paySetToWsol";
      }
    } finally {
      if (step.toastId !== undefined) {
        const notification = this.notifications.get(step.toastId);
        if (notification?.state.stepStates) {
          const nextSteps = notification.state.stepStates.map((item, idx) => {
            if (item.submission === "submitted") return item;
            if (stepIndex !== undefined && idx === stepIndex) {
              return { submission: failure.submission, signature: sent };
            }
            if (hasUnsentBatchSteps && stepIndex !== undefined && idx > stepIndex) {
              return { submission: "notSent" as const };
            }
            return { submission: failure.submission };
          });
          this.update(step.toastId, { stepStates: nextSteps });
        }
      }
      const evidence = sendError?.trackingRequests.length ? sendError : step;
      this.settle({
        ...target,
        toastId: step.toastId,
        signatures: evidence.confirmedSignatures,
        trackingRequests: evidence.trackingRequests,
        batchRemainder,
        failure,
      });
    }
  }

  private settle({
    toastId,
    session,
    sdk,
    signatures,
    trackingRequests,
    trackExecution,
    batchRemainder,
    isBatchRemainderUnknown,
    failure,
  }: NotificationTarget & {
    signatures: readonly string[];
    trackingRequests: readonly GmsolOrderTrackingRequest[] | undefined;
    toastId: number | undefined;
    batchRemainder?: PendingGmsolBatchRemainder;
    isBatchRemainderUnknown?: boolean;
    failure:
      | Pick<SolanaOrderNotificationState, "submission" | "signatures" | "failure" | "insufficientSol" | "debug">
      | undefined;
  }) {
    if (!solanaActiveSession.getIsCurrent(session)) return;
    const { owner } = session;
    const requests = trackExecution
      ? trackingRequests?.filter((request) => request.owner === owner && signatures.includes(request.signature))
      : undefined;
    this.update(toastId, {
      ...(failure ?? { submission: signatures.length ? "submitted" : "unknown", signatures }),
      ...(batchRemainder ? { batchRemainder } : {}),
      ...(isBatchRemainderUnknown ? { isBatchRemainderUnknown: true } : {}),
      isTracking: Boolean(requests?.length),
    });
    if (!requests?.length || !solanaActiveSession.getIsCurrent(session)) return;
    const controller = new AbortController();
    this.trackers.set(controller, session);
    // The close button or another toast only hides it: tracking and the account refresh go on.
    void watchSubmittedOrders({ requests, signal: controller.signal })
      .then((outcome) => {
        if (
          !outcome ||
          controller.signal.aborted ||
          !solanaActiveSession.getIsCurrent(session) ||
          outcome.execution === "unresolved"
        )
          return;
        const evidence = outcome.trade ?? outcome.removed;
        const slot = evidence?.event.fields.slot;
        // outcome.reason is the close_order_v2 label, which the keeper always sets to "executed", not a failure cause.
        // A swap completes without a position trade; its completed removal is the execution evidence.
        this.update(toastId, {
          execution: outcome.execution === "cancelled" ? "cancelled" : "executed",
          cancelledBy: outcome.cancelledBy,
          executionSignature: evidence?.signature,
        });
        if (sdk && typeof slot === "bigint" && slot <= BigInt(Number.MAX_SAFE_INTEGER)) {
          refreshGmsolAccountDataAfterTransaction({ sdk, owner, slot: Number(slot) }).catch(() => undefined);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.trackers.delete(controller);
        this.update(toastId, { isTracking: false });
      });
  }
}

export const gmsolOrderNotifications = new GmsolOrderNotificationStore();

function subscribeToGmsolOrderNotifications(listener: () => void) {
  return gmsolOrderNotifications.subscribe(listener);
}

function SolanaOrderNotificationToast({ toastId }: { toastId: number }) {
  const state = useSyncExternalStore(subscribeToGmsolOrderNotifications, () =>
    gmsolOrderNotifications.getNotification(toastId)
  );
  const isEnded = !state;

  // A queued toast is not closed by toast.dismiss, so one whose session ended closes itself once shown.
  useEffect(() => {
    if (isEnded) toast.dismiss(toastId);
  }, [isEnded, toastId]);

  return state ? <SolanaOrderStatusNotification state={state} toastId={toastId} /> : null;
}
