import { t, Trans } from "@lingui/macro";
import { useEffect, useSyncExternalStore } from "react";
import { toast } from "react-toastify";

import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import { helperToast } from "lib/helperToast";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/wallets/activeSolanaSession";

import { StatusNotification } from "components/StatusNotification/StatusNotification";
import { useToastAutoClose } from "components/StatusNotification/useToastAutoClose";
import { TransactionStatus } from "components/TransactionStatus/TransactionStatus";

import type { LiquidityOperations } from "./liquidityOperations";
import type { GmsolLiquidityRequestIdentity } from "./trackLiquidityRequest";

export function showGmsolLiquidityNotification({
  operations,
  identity,
  session,
}: {
  operations: LiquidityOperations;
  identity: GmsolLiquidityRequestIdentity;
  session: ActiveSolanaSession;
}) {
  const toastId = `solana-pool:${identity.request}:${crypto.randomUUID()}`;
  let snapshot = operations.get(identity.owner);
  const initialSignature = snapshot.submission?.signature;
  // Retain this request's last result when the owner starts another operation.
  const getSnapshot = () => {
    const current = operations.get(identity.owner);
    if ((current.submission?.request ?? current.terminalIdentity?.request) === identity.request) snapshot = current;
    return snapshot;
  };
  const subscribe = (listener: () => void) => operations.subscribe(listener);
  // Queued toasts have not mounted yet, but must still retain their own terminal result.
  const unsubscribe = operations.subscribe(getSnapshot);

  function LiquidityNotification() {
    const state = useSyncExternalStore(subscribe, getSnapshot);
    const currentSession = useSyncExternalStore(
      (listener) => solanaActiveSession.subscribe(listener),
      () => solanaActiveSession.getSession()
    );
    const isCurrentSession = currentSession === session;
    const isTerminalRequest = state.terminalIdentity?.request === identity.request;
    const isCompleted = isTerminalRequest && state.stage === "completed";
    const isCancelled = isTerminalRequest && state.stage === "cancelled";
    const isDismissed = isTerminalRequest && state.stage === "dismissed";
    const isUnknown = state.stage === "unknown" || isDismissed;
    const hasError = isCancelled || (isTerminalRequest && state.stage === "failed") || state.stage === "prepared";
    const error = state.terminalIdentity && !isTerminalRequest ? undefined : state.error;
    useToastAutoClose(isCompleted, toastId);
    useEffect(() => {
      if (!isCurrentSession) toast.dismiss(toastId);
      else if (hasError && toast.isActive(toastId)) toast.update(toastId, { type: "error" });
    }, [isCurrentSession, hasError]);
    if (!isCurrentSession) return null;

    const isDeposit = identity.kind === "deposit" || identity.kind === "glvDeposit";
    const isWithdrawal = identity.kind === "withdrawal" || identity.kind === "glvWithdrawal";
    const isConfirmed = isCompleted || isCancelled || state.submission?.confirmedRequestSlot !== undefined;
    const creationSignature =
      state.submission?.signature ?? (isTerminalRequest ? state.creationSignature : undefined) ?? initialSignature;
    const txUrl = (signature: string | undefined) =>
      signature ? `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${signature}` : undefined;
    const sendingText = isDeposit
      ? isConfirmed
        ? t`Buy request sent`
        : t`Sending buy request...`
      : isWithdrawal
        ? isConfirmed
          ? t`Sell request sent`
          : t`Sending sell request...`
        : isConfirmed
          ? t`Shift request sent`
          : t`Sending shift request...`;
    const executionText = isDeposit
      ? isCompleted
        ? t`Buy order executed`
        : isCancelled
          ? t`Buy order cancelled`
          : t`Fulfilling buy request...`
      : isWithdrawal
        ? isCompleted
          ? t`Sell order executed`
          : isCancelled
            ? t`Sell order cancelled`
            : t`Fulfilling sell request...`
        : isCompleted
          ? t`Shift order executed`
          : isCancelled
            ? t`Shift order cancelled`
            : t`Fulfilling shift request...`;
    return (
      <StatusNotification
        title={
          isDeposit
            ? identity.glv
              ? t`Buy GLV`
              : t`Buy GM`
            : isWithdrawal
              ? identity.glv
                ? t`Sell GLV`
                : t`Sell GM`
              : t`Shift GM`
        }
      >
        <TransactionStatus
          status={isUnknown ? "muted" : isConfirmed ? "success" : hasError ? "error" : "loading"}
          text={
            isUnknown
              ? t`Pool transaction result is unknown`
              : hasError && !isConfirmed
                ? error ?? t`Order request failed`
                : sendingText
          }
          txnUrl={txUrl(creationSignature)}
        />
        {!isUnknown && (!hasError || isConfirmed) && (
          <TransactionStatus
            status={isCompleted ? "success" : hasError ? "error" : isConfirmed ? "loading" : "muted"}
            text={executionText}
            txnUrl={txUrl(isTerminalRequest ? state.terminalSignature : undefined)}
          />
        )}
        {isDismissed && (
          <div className="mt-8 text-typography-secondary">
            <Trans>Local tracking stopped. This does not cancel the transaction.</Trans>
          </div>
        )}
        {error && (!hasError || isConfirmed) && (
          <div className="mt-8 break-words text-typography-secondary">{error}</div>
        )}
      </StatusNotification>
    );
  }

  // Notification failures must not turn a retained request into a submission/storage failure.
  try {
    helperToast.success(<LiquidityNotification />, {
      toastId,
      autoClose: false,
      closeOnClick: false,
      onClose: unsubscribe,
    });
  } catch (error) {
    unsubscribe();
    reportHandledRejection("solana.pool.notification")(error);
  }
}
