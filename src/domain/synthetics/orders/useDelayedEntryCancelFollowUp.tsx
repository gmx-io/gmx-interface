import { t } from "@lingui/macro";
import { useEffect, useRef } from "react";
import { toast } from "react-toastify";
import { useLatest } from "react-use";

import { useSyntheticsEvents } from "context/SyntheticsEvents/SyntheticsEventsProvider";
import {
  selectAccount,
  selectChainId,
  selectOrdersInfoData,
  selectOrdersInfoError,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectPendingOrderChanges } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getIsOrderChangePending } from "domain/synthetics/orderChanges/orderChangeBatch";
import useWallet from "lib/wallets/useWallet";

import { getDelayedEntryCancels, removeDelayedEntryCancel } from "./delayedEntryCancels";
import { fetchOrphanedTriggerOrdersInSlots } from "./orphanedTriggerOrders";
import { useSendCancelOrdersTxn } from "./useSendCancelOrdersTxn";

/**
 * Once a delayed entry cancel completes, the TP/SL it left open would execute on the next position in that slot.
 * Their cancel needs the user's action, so it is offered in a toast
 */
export function useDelayedEntryCancelFollowUp() {
  const chainId = useSelector(selectChainId);
  const account = useSelector(selectAccount);
  const { account: walletAccount } = useWallet();
  const ordersInfoData = useSelector(selectOrdersInfoData);
  const ordersInfoError = useSelector(selectOrdersInfoError);
  const pendingOrderChanges = useSelector(selectPendingOrderChanges);
  const { orderStatuses } = useSyntheticsEvents();
  const sendCancelOrders = useSendCancelOrdersTxn();
  const latest = useLatest({ chainId, account, sendCancelOrders, pendingOrderChanges });
  const checkingRef = useRef(new Set<string>());
  const shownRef = useRef(new Set<string>());

  useEffect(() => {
    const shown = shownRef.current;

    return () => {
      shown.forEach((toastId) => toast.dismiss(toastId));
      shown.clear();
    };
  }, [account, chainId]);

  useEffect(() => {
    if (!account || account !== walletAccount || !ordersInfoData || ordersInfoError) {
      return;
    }

    const isCurrent = () => latest.current.chainId === chainId && latest.current.account === account;

    for (const record of getDelayedEntryCancels(chainId, account)) {
      const toastId = `delayed-entry-cancel-${record.entryOrderKey}`;

      if (ordersInfoData[record.entryOrderKey] || checkingRef.current.has(toastId) || shownRef.current.has(toastId)) {
        continue;
      }

      if (orderStatuses[record.entryOrderKey]?.executedTxnHash) {
        removeDelayedEntryCancel(chainId, account, record.entryOrderKey);
        continue;
      }

      checkingRef.current.add(toastId);

      fetchOrphanedTriggerOrdersInSlots({ chainId, slots: [record], ordersInfoData })
        .then((orphanedOrders) => {
          if (orphanedOrders === undefined || !isCurrent()) {
            return;
          }

          const recordedKeys = new Set(record.triggerOrderKeys);
          const orders = orphanedOrders.filter((order) => recordedKeys.has(order.key));

          // an executed entry left a position, or the TP/SL are gone or belong to another entry now
          if (!orders.length) {
            removeDelayedEntryCancel(chainId, account, record.entryOrderKey);
            return;
          }

          if (orders.every((order) => getIsOrderChangePending(order, latest.current.pendingOrderChanges))) {
            return;
          }

          shownRef.current.add(toastId);
          toast(
            <div>
              {t`Your entry order was cancelled, but its TP/SL orders are still open.`}
              <br />
              <button
                className="link-underline mt-8"
                onClick={async () => {
                  toast.dismiss(toastId);

                  if (!isCurrent()) return;

                  const result = await latest.current.sendCancelOrders({ orders, collateralSymbol: undefined });

                  if (result?.sentEntries.length) {
                    removeDelayedEntryCancel(chainId, account, record.entryOrderKey);
                  }
                }}
              >
                {t`Cancel TP/SL`}
              </button>
            </div>,
            { toastId, autoClose: false }
          );
        })
        .finally(() => checkingRef.current.delete(toastId));
    }
  }, [account, chainId, latest, orderStatuses, ordersInfoData, ordersInfoError, walletAccount]);
}
