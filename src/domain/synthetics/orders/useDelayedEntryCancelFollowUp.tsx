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
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import useWallet from "lib/wallets/useWallet";
import { getPositionKey } from "sdk/utils/positions";

import { CloseToastButton } from "components/CloseToastButton/CloseToastButton";

import { getDelayedEntryCancels, removeDelayedEntryCancel, type DelayedEntryCancel } from "./delayedEntryCancels";
import { fetchOrphanedTriggerOrdersInSlot } from "./orphanedTriggerOrders";
import { useSendCancelOrdersTxn } from "./useSendCancelOrdersTxn";

// the orders list changes with every price update: a record is read from the chain again at most this often
const RECHECK_INTERVAL_MS = 30_000;

/**
 * Once a delayed entry cancel completes, the TP/SL it left open would execute on the next position in that slot.
 * Their cancel needs the user's action, so it is offered in a toast. The record stays until the TP/SL are gone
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
  const latest = useLatest({ chainId, account, ordersInfoData, sendCancelOrders, pendingOrderChanges });
  const checkingRef = useRef(new Set<string>());
  const checkedAtRef = useRef(new Map<string, number>());
  // toast id (one per slot) -> the entry key of the record it offers
  const shownRef = useRef(new Map<string, string>());
  // entry keys of records closed by the user or cancelled in this session: offered again after a reload
  const settledRef = useRef(new Set<string>());

  useEffect(() => {
    const shown = shownRef.current;

    return () => {
      shown.forEach((_, toastId) => toast.dismiss(toastId));
      shown.clear();
    };
  }, [account, chainId]);

  useEffect(() => {
    if (!account || account !== walletAccount || !ordersInfoData || ordersInfoError) {
      return;
    }

    const isCurrent = () => latest.current.chainId === chainId && latest.current.account === account;

    // what can be cancelled now: undefined while unknown, empty once there is nothing left to offer
    const getOrdersToCancel = async (record: DelayedEntryCancel) => {
      const orphanedOrders = await fetchOrphanedTriggerOrdersInSlot({
        chainId,
        slot: record,
        ordersInfoData: latest.current.ordersInfoData ?? ordersInfoData,
      });
      const recordedKeys = new Set(record.triggerOrderKeys);

      return orphanedOrders?.filter((order) => recordedKeys.has(order.key));
    };

    const sendCancel = async (record: DelayedEntryCancel, toastId: string) => {
      const { entryOrderKey } = record;
      let isCancelled = false;
      settledRef.current.add(entryOrderKey);
      toast.dismiss(toastId);

      try {
        // a position or an entry can be opened in the slot while the toast is shown
        const orders = isCurrent() ? await getOrdersToCancel(record) : undefined;
        const sendable = orders?.filter((order) => !getIsOrderChangePending(order, latest.current.pendingOrderChanges));

        if (!sendable?.length || !isCurrent()) return;

        const result = await latest.current.sendCancelOrders({ orders: sendable, collateralSymbol: undefined });
        isCancelled = (await result?.wait())?.status === "success";
      } catch (error) {
        reportHandledRejection("orderChanges.delayedEntryCancelFollowUp")(error);
      } finally {
        // nothing was cancelled: the next check offers it again, or drops the record when nothing is left
        if (!isCancelled) settledRef.current.delete(entryOrderKey);
        checkedAtRef.current.delete(entryOrderKey);
      }
    };

    const dismissOffer = (toastId: string, entryOrderKey: string) => {
      if (shownRef.current.get(toastId) === entryOrderKey) toast.dismiss(toastId);
    };

    for (const record of getDelayedEntryCancels(chainId, account)) {
      const toastId = `delayed-entry-cancel-${chainId}-${getPositionKey(
        record.account,
        record.marketAddress,
        record.collateralAddress,
        record.isLong
      )}`;

      const { entryOrderKey } = record;
      const checkedAt = checkedAtRef.current.get(entryOrderKey);

      if (
        ordersInfoData[entryOrderKey] ||
        checkingRef.current.has(entryOrderKey) ||
        (checkedAt !== undefined && Date.now() - checkedAt < RECHECK_INTERVAL_MS)
      ) {
        continue;
      }

      if (orderStatuses[entryOrderKey]?.executedTxnHash) {
        removeDelayedEntryCancel(chainId, account, entryOrderKey);
        dismissOffer(toastId, entryOrderKey);
        continue;
      }

      checkingRef.current.add(entryOrderKey);
      checkedAtRef.current.set(entryOrderKey, Date.now());

      getOrdersToCancel(record)
        .then((orders) => {
          if (orders === undefined || !isCurrent()) {
            return;
          }

          // an executed entry left a position, or the TP/SL are gone or belong to another entry now
          if (!orders.length) {
            removeDelayedEntryCancel(chainId, account, entryOrderKey);
          }

          const isOffered =
            orders.length > 0 &&
            !orders.every((order) => getIsOrderChangePending(order, latest.current.pendingOrderChanges));

          if (!isOffered) {
            dismissOffer(toastId, entryOrderKey);
            return;
          }

          if (shownRef.current.has(toastId) || settledRef.current.has(entryOrderKey)) {
            return;
          }

          shownRef.current.set(toastId, entryOrderKey);
          toast(
            <div>
              {t`Your entry order was cancelled, but its TP/SL orders are still open.`}
              <br />
              <button className="link-underline mt-8" onClick={() => sendCancel(record, toastId)}>
                {t`Cancel TP/SL`}
              </button>
            </div>,
            {
              toastId,
              autoClose: false,
              // another toast can dismiss this one: only the user's close keeps it closed for the session
              onClose: () => {
                shownRef.current.delete(toastId);
                checkedAtRef.current.delete(entryOrderKey);
              },
              closeButton: ({ closeToast }) => (
                <CloseToastButton
                  closeToast={(event) => {
                    settledRef.current.add(entryOrderKey);
                    closeToast(event);
                  }}
                />
              ),
            }
          );
        })
        .finally(() => checkingRef.current.delete(entryOrderKey));
    }
  }, [account, chainId, latest, orderStatuses, ordersInfoData, ordersInfoError, walletAccount]);
}
