import { t } from "@lingui/macro";
import uniqueId from "lodash/uniqueId";
import { toast } from "react-toastify";

import { helperToast } from "lib/helperToast";

/**
 * In Classic the delayed changes of a batch follow its other part in a second transaction. If that one is rejected
 * or fails, the first part stays sent, so the request can be sent again from the toast
 */
export function showOrderChangeRetryToast({ isCancel, onRetry }: { isCancel: boolean; onRetry: () => void }) {
  // a toast whose id is still closing drops a new one with that id: each failed attempt gets its own, so a retry that
  // fails at once or a second failed batch still has a Retry
  const toastId = uniqueId("order-change-retry-");
  helperToast.error(
    <div>
      {isCancel ? t`Cancel request failed` : t`Edit request failed`}
      <br />
      <button
        className="link-underline mt-8"
        onClick={() => {
          toast.dismiss(toastId);
          onRetry();
        }}
      >
        {t`Retry request`}
      </button>
    </div>,
    { autoClose: false, toastId, keepOtherToasts: true }
  );
}
