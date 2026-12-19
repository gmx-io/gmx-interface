import { t, Trans } from "@lingui/macro";
import { useEffect } from "react";
import { toast } from "react-toastify";

import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import type { SolanaOrderNotificationState } from "domain/gmsol/orderTracking/types";
import { getOrderStatusTitle, type OrderStatusTitleData } from "domain/synthetics/orders/getOrderStatusTitle";
import { formatTokenAmount } from "lib/numbers";
import { mustNeverExist } from "lib/types";

import { ToastifyDebug } from "components/ToastifyDebug/ToastifyDebug";
import { TransactionStatus, type TransactionStatusType } from "components/TransactionStatus/TransactionStatus";

import { StatusNotification } from "./StatusNotification";
import { useToastAutoClose } from "./useToastAutoClose";

function getSolanaNotificationTitle(
  order: OrderStatusTitleData,
  operation: SolanaOrderNotificationState["operation"]
) {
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
  submission: SolanaOrderNotificationState["submission"],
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
      : submission === "failed"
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
  const hasError = state.submission === "failed" || (state.execution === "cancelled" && !isOwnerCancel);
  const showExecutionStatus =
    state.trackExecution &&
    (state.submission === "submitted" || (state.submission === "sending" && state.orders.length === 1));
  const isCompleted =
    state.submission === "failed" ||
    (state.submission === "submitted" &&
      (!state.trackExecution || state.execution !== "unresolved" || !state.isTracking));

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
