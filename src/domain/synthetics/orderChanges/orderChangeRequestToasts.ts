import { toast } from "react-toastify";

// The request event can arrive before the wallet returns the transaction hash. A "Requesting..." toast shown after it
// would replace the toast with the effective time, so the senders check the hash here first.
const confirmedRequestTxnHashes = new Set<string>();

export function markOrderChangeRequestConfirmed(txnHash: string) {
  confirmedRequestTxnHashes.add(txnHash);
}

export function getIsOrderChangeRequestConfirmed(txnHash: string | undefined) {
  return txnHash !== undefined && confirmedRequestTxnHashes.has(txnHash);
}

// The toasts show one at a time, so the toast with the effective time would wait behind the "Requesting..." toast,
// often past that time. A queued toast can't be dismissed, so a "Requesting..." toast closes itself when it opens
// after its request was confirmed.
const confirmedRequestOrderKeys = new Set<string>();

const getRequestToastId = (orderKey: string) => `order-change-request-${orderKey}`;

export function getOrderChangeRequestToastOptions(orderKey: string) {
  const toastId = getRequestToastId(orderKey);
  confirmedRequestOrderKeys.delete(orderKey);

  return {
    toastId,
    onOpen: () => {
      if (confirmedRequestOrderKeys.has(orderKey)) {
        toast.dismiss(toastId);
      }
    },
  };
}

export function dismissOrderChangeRequestToast(orderKey: string) {
  confirmedRequestOrderKeys.add(orderKey);
  toast.dismiss(getRequestToastId(orderKey));
}
