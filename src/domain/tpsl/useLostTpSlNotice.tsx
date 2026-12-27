import { Trans } from "@lingui/macro";
import { useEffect } from "react";
import { toast } from "react-toastify";

import type { OrderStatuses } from "context/SyntheticsEvents/types";
import { helperToast, NOTICE_TOAST_CONTAINER_ID } from "lib/helperToast";

import { getLostTpSlBatchId } from "./pendingOrders";
import type { PendingTpSlOrderBatch } from "./types";

export function useLostTpSlNotice(batches: PendingTpSlOrderBatch[], orderStatuses: OrderStatuses) {
  const lostBatchId = getLostTpSlBatchId(batches, orderStatuses);

  useEffect(() => {
    if (!lostBatchId) return;

    helperToast.infoOrUpdate(
      <Trans>
        Your wallet hasn't confirmed the transaction yet. Check its status in your wallet before trying again, so it
        isn't sent twice.
      </Trans>,
      lostBatchId,
      { autoClose: false }
    );

    return () => toast.dismiss({ id: lostBatchId, containerId: NOTICE_TOAST_CONTAINER_ID });
  }, [lostBatchId]);
}
