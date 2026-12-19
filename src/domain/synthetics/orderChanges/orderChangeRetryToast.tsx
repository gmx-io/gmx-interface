import { t } from "@lingui/macro";
import { toast } from "react-toastify";

import { helperToast } from "lib/helperToast";

const ORDER_CHANGE_RETRY_TOAST_ID = "order-change-retry";

/**
 * In Classic the delayed changes of a batch follow its other part in a second transaction. If that one is rejected
 * or fails, the first part stays sent, so the request can be sent again from the toast
 */
export function showOrderChangeRetryToast({ isCancel, onRetry }: { isCancel: boolean; onRetry: () => void }) {
  helperToast.error(
    <div>
      {isCancel ? t`Cancel request failed` : t`Edit request failed`}
      <br />
      <button
        className="link-underline mt-8"
        onClick={() => {
          toast.dismiss(ORDER_CHANGE_RETRY_TOAST_ID);
          onRetry();
        }}
      >
        {t`Retry request`}
      </button>
    </div>,
    { autoClose: false, toastId: ORDER_CHANGE_RETRY_TOAST_ID, keepOtherToasts: true }
  );
}
