import { useCallback, useEffect, useSyncExternalStore } from "react";
import { toast } from "react-toastify";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { GmsolTransactionError, type GmsolOrderTrackingRequest } from "domain/gmsol/transactions/sendOrderTransactions";
import { refreshGmsolAccountDataAfterTransaction } from "domain/gmsol/useGmsolAccountData";
import { helperToast } from "lib/helperToast";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/solana/activeSession";
import type { GmxApiSdk } from "sdk/clients/v2";

import { SolanaOrderStatusNotification } from "components/StatusNotification/SolanaOrderStatusNotification";

import { classifyOrderFailure } from "./classifyOrderFailure";
import type { TrackedOrder } from "./reduceOrderLifecycle";
import type { SolanaOrderNotificationState } from "./types";
import { watchSubmittedOrders } from "./watchSubmittedOrders";

export type SolanaSubmittedOrders = {
  signatures: readonly string[];
  orders?: readonly TrackedOrder[];
  trackingRequests?: readonly GmsolOrderTrackingRequest[];
};

type SolanaOrderNotificationRequest = Pick<SolanaOrderNotificationState, "operation" | "orders" | "trackExecution"> & {
  owner: string;
};

type OrderNotificationRecord = { session: ActiveSolanaSession; state: SolanaOrderNotificationState };

// Toasts and tracking outlive the TradeBox or order list that started them.
class GmsolOrderNotificationStore {
  private readonly notifications = new Map<number, OrderNotificationRecord>();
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

  notify() {
    this.listeners.forEach((listener) => listener());
  }

  getNotification(toastId: number) {
    return this.notifications.get(toastId);
  }

  update(toastId: number, state: SolanaOrderNotificationState) {
    const notification = this.notifications.get(toastId);
    if (!notification) return;
    this.notifications.set(toastId, { session: notification.session, state });
    this.notify();
  }

  close(toastId: number) {
    if (this.notifications.delete(toastId)) this.notify();
  }

  // A network switch remounts the ToastContainer without calling onClose, so the store ends that session itself.
  endInactiveSessions() {
    const session = solanaActiveSession.getSession();
    for (const [controller, trackedSession] of this.trackers) {
      if (trackedSession === session) continue;
      controller.abort();
      this.trackers.delete(controller);
    }
    for (const [toastId, notification] of this.notifications) {
      if (notification.session === session) continue;
      this.notifications.delete(toastId);
      toast.dismiss(toastId);
    }
    this.notify();
  }

  begin({
    session,
    sdk,
    operation,
    orders,
    trackExecution,
  }: Omit<SolanaOrderNotificationRequest, "owner"> & { session: ActiveSolanaSession; sdk: GmxApiSdk }) {
    if (!this.isWatchingSession) {
      this.isWatchingSession = true;
      solanaActiveSession.subscribe(() => this.endInactiveSessions());
    }
    const toastId = (this.lastToastId = Math.max(Date.now(), this.lastToastId + 1));
    let state: SolanaOrderNotificationState = {
      operation,
      orders,
      trackExecution,
      isTracking: false,
      submission: "sending",
      signatures: [],
      execution: "unresolved",
      cancelledBy: undefined,
      executionSignature: undefined,
      failure: undefined,
      debug: undefined,
    };
    this.notifications.set(toastId, { session, state });
    helperToast.info(<SolanaOrderNotificationToast toastId={toastId} />, {
      autoClose: false,
      closeOnClick: false,
      toastId,
      // The close button or another toast only hides it: tracking and the account refresh go on.
      onClose: () => this.close(toastId),
    });
    const { owner } = session;
    const isActive = () => solanaActiveSession.getIsCurrent(session);
    const update = (next: Partial<SolanaOrderNotificationState>) => {
      state = { ...state, ...next };
      this.update(toastId, state);
    };
    let submitted = false;
    const onSubmitted = (result: SolanaSubmittedOrders) => {
      if (submitted || !isActive()) return;
      submitted = true;
      if (!result.signatures.length) {
        update({ submission: "unknown" });
        return;
      }
      update({ submission: "submitted", signatures: result.signatures, isTracking: trackExecution });
      if (!trackExecution) return;
      const trackedOrders = (result.orders ?? []).filter(
        (action) => action.owner === owner && result.signatures.includes(action.creationSignature)
      );
      const requests = (result.trackingRequests ?? []).filter(
        (request) => request.owner === owner && result.signatures.includes(request.signature)
      );
      const controller = new AbortController();
      this.trackers.set(controller, session);

      void watchSubmittedOrders({ orders: trackedOrders, requests, signal: controller.signal })
        .then((outcome) => {
          if (
            !outcome ||
            controller.signal.aborted ||
            !isActive() ||
            (outcome.execution !== "executed" && outcome.execution !== "cancelled")
          )
            return;
          const evidence = outcome.trade ?? outcome.removed;
          const slot = evidence?.event.fields.slot;
          const execution = outcome.execution === "cancelled" ? "cancelled" : "executed";
          // outcome.reason is the close_order_v2 label, which the keeper always sets to "executed", not a failure cause.
          update({
            submission: "submitted",
            execution,
            cancelledBy: outcome.cancelledBy,
            executionSignature: evidence?.signature,
          });
          if (typeof slot === "bigint" && slot <= BigInt(Number.MAX_SAFE_INTEGER)) {
            refreshGmsolAccountDataAfterTransaction(sdk, owner, Number(slot)).catch(() => undefined);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          this.trackers.delete(controller);
          update({ isTracking: false });
        });
    };
    return {
      submitted: onSubmitted,
      failed: (error: unknown, isPaySetToWsol = false) => {
        reportHandledRejection("solana.order")(error);
        if (!isActive()) return;
        const sendError = error instanceof GmsolTransactionError ? error : undefined;
        const signatures = sendError?.submittedSignatures ?? [];
        if (sendError && signatures.length && (sendError.orders.length || sendError.trackingRequests.length)) {
          onSubmitted({ signatures, orders: sendError.orders, trackingRequests: sendError.trackingRequests });
        }
        update(classifyOrderFailure(error, isPaySetToWsol));
      },
    };
  }
}

const gmsolOrderNotifications = new GmsolOrderNotificationStore();

function subscribeToGmsolOrderNotifications(listener: () => void) {
  return gmsolOrderNotifications.subscribe(listener);
}

function SolanaOrderNotificationToast({ toastId }: { toastId: number }) {
  const notification = useSyncExternalStore(subscribeToGmsolOrderNotifications, () =>
    gmsolOrderNotifications.getNotification(toastId)
  );
  const isEnded = !notification;

  // A queued toast is not closed by toast.dismiss, so one whose session ended closes itself once shown.
  useEffect(() => {
    if (isEnded) toast.dismiss(toastId);
  }, [isEnded, toastId]);

  return notification ? <SolanaOrderStatusNotification state={notification.state} toastId={toastId} /> : null;
}

/** Toasts render from the store because react-toastify drops toast.update calls for a toast still in its queue. */
export function useSolanaOrderNotifications() {
  const sdk = useGmxSdk(SOLANA_NETWORK_ID);

  const begin = useCallback(
    ({ owner, ...request }: SolanaOrderNotificationRequest) => {
      const session = solanaActiveSession.getSession();
      if (!sdk || session?.owner !== owner) throw new Error("Connect a Solana wallet before submitting an order");
      return gmsolOrderNotifications.begin({ ...request, session, sdk });
    },
    [sdk]
  );

  return { begin };
}
