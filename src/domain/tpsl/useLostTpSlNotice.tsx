import { Trans } from "@lingui/macro";
import { useEffect, type Dispatch, type SetStateAction } from "react";
import { toast } from "react-toastify";

import type { OrderStatuses } from "context/SyntheticsEvents/types";
import { WALLET_TRANSACTION_TOAST_CONTAINER_ID } from "lib/helperToast";

import { CloseToastButton } from "components/CloseToastButton/CloseToastButton";

import { getLostTpSlBatches } from "./pendingOrders";
import type { PendingTpSlOrderBatch } from "./types";

export function useLostTpSlNotice(
  batches: PendingTpSlOrderBatch[],
  setBatches: Dispatch<SetStateAction<PendingTpSlOrderBatch[]>>,
  orderStatuses: OrderStatuses
) {
  const hasLostBatch = getLostTpSlBatches(batches, orderStatuses).length > 0;

  useEffect(() => {
    if (!hasLostBatch) return;

    const containerId = WALLET_TRANSACTION_TOAST_CONTAINER_ID;
    const closeNotice = () =>
      setBatches((batches) => batches.map((batch) => (batch.isNotFound ? { ...batch, isNoticeClosed: true } : batch)));
    const toastId = toast(
      <Trans>
        Your wallet hasn't confirmed the previous transaction yet. Check its status in your wallet before trying again,
        so it isn't sent twice.
      </Trans>,
      { containerId, autoClose: false, closeButton: () => <CloseToastButton closeToast={closeNotice} /> }
    );

    return () => toast.dismiss({ id: toastId, containerId });
  }, [hasLostBatch, setBatches]);
}
