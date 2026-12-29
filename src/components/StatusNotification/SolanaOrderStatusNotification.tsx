import { plural, t, Trans } from "@lingui/macro";
import { useEffect } from "react";
import { toast } from "react-toastify";

import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import type { SolanaOrderNotificationState, SolanaOrderNotificationStepState } from "domain/gmsol/orderTracking/types";
import { getOrderStatusTitle, type OrderStatusTitleData } from "domain/synthetics/orders/getOrderStatusTitle";
import { formatTokenAmount } from "lib/numbers";
import { mustNeverExist } from "lib/types";

import ExternalLink from "components/ExternalLink/ExternalLink";
import { ToastifyDebug } from "components/ToastifyDebug/ToastifyDebug";
import { TransactionStatus, type TransactionStatusType } from "components/TransactionStatus/TransactionStatus";

import { StatusNotification } from "./StatusNotification";
import { useToastAutoClose } from "./useToastAutoClose";

function getSolanaNotificationTitle(order: OrderStatusTitleData, operation: SolanaOrderNotificationState["operation"]) {
  if (operation === "wrap" || operation === "unwrapAll") {
    const fromAmount = formatTokenAmount(
      order.initialCollateralDeltaAmount,
      order.initialCollateralToken?.decimals,
      order.initialCollateralToken?.symbol,
      { isStable: order.initialCollateralToken?.isStable }
    );
    const toAmount = formatTokenAmount(
      order.minOutputAmount,
      order.targetCollateralToken?.decimals,
      order.targetCollateralToken?.symbol,
      { isStable: order.targetCollateralToken?.isStable }
    );
    return operation === "wrap" ? t`Wrap ${fromAmount} to ${toAmount}` : t`Unwrap ${fromAmount} to ${toAmount}`;
  }
  return getOrderStatusTitle(order);
}

function getSubmissionDisplay(
  submission: SolanaOrderNotificationStepState["submission"],
  operation: SolanaOrderNotificationState["operation"]
): { text: JSX.Element; status: TransactionStatusType } {
  const isWrapOrUnwrap = operation === "wrap" || operation === "unwrapAll";
  const text =
    submission === "submitted" ? (
      operation === "update" ? (
        <Trans>Order updated</Trans>
      ) : operation === "cancel" ? (
        <Trans>Order canceled</Trans>
      ) : operation === "wrap" ? (
        <Trans>SOL wrapped</Trans>
      ) : operation === "unwrapAll" ? (
        <Trans>WSOL unwrapped</Trans>
      ) : (
        <Trans>Order request sent</Trans>
      )
    ) : submission === "notSent" ? (
      <Trans>Order not sent</Trans>
    ) : submission === "failed" ? (
      operation === "wrap" ? (
        <Trans>Wrap failed</Trans>
      ) : operation === "unwrapAll" ? (
        <Trans>Unwrap failed</Trans>
      ) : (
        <Trans>Order request failed</Trans>
      )
    ) : submission === "unknown" ? (
      isWrapOrUnwrap ? (
        <Trans>Transaction status unknown. Check the transaction before retrying.</Trans>
      ) : (
        <Trans>Order submission status unknown. Check the transaction before retrying.</Trans>
      )
    ) : operation === "wrap" ? (
      <Trans>Wrapping SOL...</Trans>
    ) : operation === "unwrapAll" ? (
      <Trans>Unwrapping WSOL...</Trans>
    ) : (
      <Trans>Sending order request...</Trans>
    );
  const status: TransactionStatusType =
    submission === "submitted"
      ? "success"
      : submission === "failed" || submission === "notSent"
        ? "error"
        : submission === "unknown"
          ? "muted"
          : "loading";
  return { text, status };
}

export function SolanaOrderStatusNotification({
  state,
  toastId,
}: {
  state: SolanaOrderNotificationState;
  toastId: number;
}) {
  const isOwnerCancel = state.execution === "cancelled" && state.cancelledBy === "owner";
  const hasUnsentOrders = Boolean(state.batchRemainder && state.batchRemainder.unsentCount > 0);
  const hasError =
    state.submission === "failed" || hasUnsentOrders || (state.execution === "cancelled" && !isOwnerCancel);
  const showExecutionStatus =
    state.trackExecution &&
    (state.submission === "submitted" || (state.submission === "sending" && state.orders.length === 1));
  const isCompleted =
    !hasUnsentOrders &&
    (state.submission === "failed" ||
      (state.submission === "submitted" &&
        (!state.trackExecution || state.execution !== "unresolved" || !state.isTracking)));

  useToastAutoClose(isCompleted, toastId);

  useEffect(() => {
    // Update immediately so a close cannot race a queued style update.
    if (hasError && toast.isActive(toastId)) toast.update(toastId, { type: "error", delay: undefined });
  }, [hasError, toastId]);

  const { text: sendingText, status: sendingStatus } = getSubmissionDisplay(state.submission, state.operation);
  const executionStatus: TransactionStatusType =
    state.execution === "executed"
      ? "success"
      : state.execution === "cancelled"
        ? isOwnerCancel
          ? "muted"
          : "error"
        : state.submission === "submitted" && state.isTracking
          ? "loading"
          : "muted";
  const batchRemainderDetail = getBatchRemainderDetail(state.batchRemainder);
  const detail =
    getFailureDetail(state.failure) ??
    (isOwnerCancel ? (
      <Trans>Canceled by you</Trans>
    ) : state.execution === "cancelled" ? (
      <Trans>The order could not be executed</Trans>
    ) : undefined);
  const getTransactionUrl = (signature: string) => `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${signature}`;
  const txnUrls = state.signatures.map(getTransactionUrl);
  const fallbackTitle =
    state.operation === "wrap"
      ? t`Previous wrap transaction`
      : state.operation === "unwrapAll"
        ? t`Previous unwrap transaction`
        : t`Previous order request`;
  const titles = state.orders.length
    ? state.orders.map((order) => getSolanaNotificationTitle(order, state.operation))
    : [fallbackTitle];
  const tokenSymbol = "SOL";
  // Match the ordinary EVM cancel toast; unresolved and multi-step outcomes keep their recovery details below.
  if (
    state.operation === "cancel" &&
    state.orders.length === 1 &&
    !state.trackExecution &&
    !state.stepStates &&
    !detail &&
    !batchRemainderDetail &&
    !state.insufficientSol &&
    !state.debug &&
    (state.submission === "sending" || state.submission === "submitted")
  ) {
    return (
      <div>
        {state.submission === "submitted" ? <Trans>Order canceled</Trans> : <Trans>Canceling order...</Trans>}
        {txnUrls.map((url) => (
          <div key={url} className="mt-16">
            <ExternalLink href={url}>
              <Trans>View</Trans>
            </ExternalLink>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="StatusNotification-list">
      {titles.map((title, index) => {
        const stepState = state.stepStates?.[index];
        const rowDisplay = stepState ? getSubmissionDisplay(stepState.submission, state.operation) : undefined;
        const rowTxnUrls = stepState
          ? stepState.signature
            ? [getTransactionUrl(stepState.signature)]
            : undefined
          : index === 0
            ? txnUrls
            : undefined;
        return (
          <StatusNotification key={index} title={title}>
            <TransactionStatus
              status={rowDisplay ? rowDisplay.status : sendingStatus}
              text={rowDisplay ? rowDisplay.text : sendingText}
              txnUrls={rowTxnUrls}
            />
            {index === 0 && showExecutionStatus && (
              <TransactionStatus
                status={executionStatus}
                text={
                  state.execution === "executed" ? (
                    <Trans>Order filled</Trans>
                  ) : state.execution === "cancelled" ? (
                    <Trans>Order canceled</Trans>
                  ) : !state.isTracking && state.submission === "submitted" ? (
                    <Trans>Order outcome not confirmed. Check the transaction for updates.</Trans>
                  ) : (
                    <Trans>Fulfilling order request...</Trans>
                  )
                }
                txnUrl={state.executionSignature ? getTransactionUrl(state.executionSignature) : undefined}
              />
            )}
            {index === 0 && detail && <div className="mt-8 break-words text-typography-secondary">{detail}</div>}
            {index === 0 && batchRemainderDetail && (
              <div className="mt-8 break-words text-typography-secondary">{batchRemainderDetail}</div>
            )}
            {/* Every gmsol operation, a swap included, reports its failure detail the same way. */}
            {index === 0 && state.insufficientSol && (
              <div className="mt-8 break-words text-typography-secondary">
                <Trans>Insufficient {tokenSymbol} in your wallet for gas.</Trans>
              </div>
            )}
            {index === 0 && state.debug && <ToastifyDebug error={state.debug} />}
          </StatusNotification>
        );
      })}
    </div>
  );
}

function getBatchRemainderDetail(batchRemainder: SolanaOrderNotificationState["batchRemainder"]) {
  if (!batchRemainder || batchRemainder.unsentCount <= 0) return undefined;
  const cancelCount = batchRemainder.unsentCancelCount ?? 0;
  const orderCount = batchRemainder.unsentCount - cancelCount;
  const orderDetail = getUnsentOrdersDetail(orderCount, batchRemainder.unsentOrderKinds ?? []);
  // An unsent cancellation leaves its order open, e.g. the previous TP/SL next to its confirmed replacement.
  const cancelDetail =
    cancelCount > 0
      ? plural(cancelCount, {
          one: "# signed cancellation was not sent; that order is still open.",
          other: "# signed cancellations were not sent; those orders are still open.",
        })
      : undefined;
  if (orderDetail && cancelDetail) {
    return (
      <>
        {orderDetail} {cancelDetail}
      </>
    );
  }
  return orderDetail ?? cancelDetail;
}

function getUnsentOrdersDetail(count: number, kinds: readonly string[]) {
  if (count <= 0) return undefined;
  if (count === 1 && kinds.length === 1) {
    if (kinds[0] === "StopLossDecrease") {
      return <Trans>Stop-Loss order was not created. Submit it separately to protect your position.</Trans>;
    }
    if (kinds[0] === "LimitDecrease") {
      return <Trans>Take-Profit order was not created. Submit it separately if still needed.</Trans>;
    }
  }
  return plural(count, {
    one: "# other signed order was not sent.",
    other: "# other signed orders were not sent.",
  });
}

function getFailureDetail(failure: SolanaOrderNotificationState["failure"]) {
  switch (failure) {
    case "paySetToWsol":
      return (
        <Trans>
          Your accounts are prepared and the SOL for this order is now WSOL in your wallet. Pay is set to WSOL. Submit
          again to place the order.
        </Trans>
      );
    case "prepared":
      return (
        <Trans>
          Your accounts are prepared and any wrapped SOL is now WSOL in your wallet. Submit again to place the order.
        </Trans>
      );
    case "expired":
      return <Trans>The transaction expired before it landed. Nothing was executed.</Trans>;
    case "signatureExpired":
      return <Trans>The transaction expired and was not sent. Please try again.</Trans>;
    case "walletTimeout":
      return <Trans>The wallet request timed out. Nothing was sent.</Trans>;
    case "rejected":
      return <Trans>Transaction canceled</Trans>;
    case undefined:
      return undefined;
    default:
      return mustNeverExist(failure);
  }
}
