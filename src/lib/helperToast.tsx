import { toast, ToastContent, ToastOptions } from "react-toastify";

import { getIsSolanaNetworkSelected } from "config/solanaNetwork";
import { WALLET_BATCH_CONFIRMED_LATE_ERROR, WALLET_BATCH_PENDING_ERROR } from "lib/errors/customErrors";

import { ErrorToastWithSupport } from "components/Errors/ErrorToastWithSupport";

import { tradingErrorTracker, TradingErrorInfo } from "./tradingErrorTracker";

export const NOTICE_TOAST_CONTAINER_ID = "notice-toasts";
export const WALLET_TRANSACTION_TOAST_CONTAINER_ID = "wallet-transaction-toasts";
const REACT_TOASTIFY_DEFAULT_CONTAINER_ID = 1;

const WALLET_BATCH_NOTICE_ERRORS = [WALLET_BATCH_PENDING_ERROR, WALLET_BATCH_CONFIRMED_LATE_ERROR];

export type HelperToastOptions = ToastOptions & {
  // a toast that follows up an action already shown in a toast, e.g. the order notification, keeps that one open
  keepOtherToasts?: boolean;
};

export type HelperToastErrorOptions = HelperToastOptions & {
  tradingErrorInfo?: TradingErrorInfo;
};

function dismissAllExceptWalletTransactions() {
  toast.dismiss({ containerId: REACT_TOASTIFY_DEFAULT_CONTAINER_ID });
  toast.dismiss({ containerId: NOTICE_TOAST_CONTAINER_ID });
}

export const helperToast = {
  success: (content: ToastContent, opts?: HelperToastOptions) => {
    const { keepOtherToasts, ...toastOpts } = opts ?? {};

    if (!keepOtherToasts) {
      dismissAllExceptWalletTransactions();
    }

    toast.success(content, toastOpts);
  },
  error: (content: ToastContent, opts?: HelperToastErrorOptions) => {
    const { tradingErrorInfo, keepOtherToasts, ...toastOpts } = opts ?? {};

    if (!keepOtherToasts) {
      dismissAllExceptWalletTransactions();
    }

    const isUserRejection =
      tradingErrorInfo?.errorData &&
      typeof tradingErrorInfo.errorData === "object" &&
      "isUserRejectedError" in tradingErrorInfo.errorData &&
      (tradingErrorInfo.errorData as { isUserRejectedError?: boolean }).isUserRejectedError === true;

    // these say what happened to an earlier batch, so they aren't trouble to offer support for
    const isWalletBatchNotice =
      tradingErrorInfo?.errorData &&
      typeof tradingErrorInfo.errorData === "object" &&
      "errorMessage" in tradingErrorInfo.errorData &&
      WALLET_BATCH_NOTICE_ERRORS.includes((tradingErrorInfo.errorData as { errorMessage?: string }).errorMessage ?? "");

    if (tradingErrorInfo && !isUserRejection && !isWalletBatchNotice) {
      tradingErrorTracker.reportError(tradingErrorInfo);
    }

    // The support chat is not booted on Solana, so "Contact support" would open nothing there.
    const finalContent =
      tradingErrorInfo &&
      !isWalletBatchNotice &&
      !getIsSolanaNetworkSelected() &&
      tradingErrorTracker.shouldSuggestSupport() &&
      typeof content !== "function" ? (
        <ErrorToastWithSupport>{content}</ErrorToastWithSupport>
      ) : (
        content
      );

    toast.error(finalContent, toastOpts);
  },
  info: (content: ToastContent, opts?: ToastOptions) => {
    dismissAllExceptWalletTransactions();
    toast(content, opts);
  },
  // updates the toast in place while it's shown instead of dismissing and showing it again. These notices come up on
  // their own, so they go to their own container and leave an order's status alone
  infoOrUpdate: (content: ToastContent, toastId: string) => {
    if (toast.isActive(toastId, NOTICE_TOAST_CONTAINER_ID)) {
      toast.update(toastId, { render: content, containerId: NOTICE_TOAST_CONTAINER_ID });
    } else {
      toast.dismiss({ containerId: NOTICE_TOAST_CONTAINER_ID });
      toast(content, { toastId, containerId: NOTICE_TOAST_CONTAINER_ID });
    }
  },
};
