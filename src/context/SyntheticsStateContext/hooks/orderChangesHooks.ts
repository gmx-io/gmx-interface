import { t } from "@lingui/macro";
import { useCallback, useEffect, useMemo, useState } from "react";

import { usePendingTxns } from "context/PendingTxnsContext/PendingTxnsContext";
import { finishOrderChangeTxn } from "domain/synthetics/orderChanges/finishOrderChangeTxn";
import { getIsOrderChangePending } from "domain/synthetics/orderChanges/orderChangeBatch";
import {
  getFinishOrderChangeLabel,
  getOrderChangePausedMessage,
  getOrderChangePendingMessage,
  getPendingOrderChangeDescription,
  getPendingOrderChangeLabel,
} from "domain/synthetics/orderChanges/orderChangeTexts";
import { getNameByOrderType } from "domain/synthetics/positions";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { getByKey } from "lib/objects";
import { switchNetwork } from "lib/wallets";
import useWallet from "lib/wallets/useWallet";
import { PendingOrderChangeKind, PendingOrderChangeStatus } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange } from "sdk/utils/orderChanges/types";
import { getIsOrderChangePaused, getPendingOrderChangeStatus } from "sdk/utils/orderChanges/utils";
import type { OrderInfo } from "sdk/utils/orders/types";

import { selectChainId, selectOrdersInfoData, selectSrcChainId } from "../selectors/globalSelectors";
import {
  makeSelectIsOrderChangeLoading,
  makeSelectOrderPendingChange,
  selectCompletedOrderKeys,
  selectFinishOrderChanges,
  selectMutatePendingOrderChanges,
  selectOrderChangeConfig,
  selectPendingOrderChanges,
  selectShowsOrderChangeFinishTime,
} from "../selectors/orderChangesSelectors";
import { useSelector } from "../utils";

export type OrderChangeUiState = {
  pendingChange: PendingOrderChange | undefined;
  status: PendingOrderChangeStatus | undefined;
  // "Canceling...", "Cancel ready"
  label: string | undefined;
  // the tooltip of the label, a visible line on mobile
  description: string | undefined;
  // the pending change is not read yet: edit and cancel wait, without a visible line
  isLoading: boolean;
  // a disabled edit, cancel or selection explains itself with these
  editDisabledReason: string | undefined;
  cancelDisabledReason: string | undefined;
  // "Finish cancel", only once no keeper completed the change in its window
  finishLabel: string | undefined;
  // the changes the Finish button sends, one per TWAP part
  readyChanges: PendingOrderChange[];
};

// re-renders when the status can change: at the effective time and when the keeper window ends
function useNowInSeconds(boundaries: number[]) {
  const [tick, setTick] = useState(0);
  const boundariesKey = boundaries.join(",");

  useEffect(() => {
    const current = Date.now() / 1000;
    const next = boundaries.find((boundary) => boundary > current);

    if (next === undefined) {
      return;
    }

    const timeout = window.setTimeout(() => setTick((value) => value + 1), (next - current) * 1000 + 100);

    return () => window.clearTimeout(timeout);
    // boundariesKey stands for boundaries
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundariesKey, tick]);

  return Date.now() / 1000;
}

export function useOrderChangeUiState(order: OrderInfo): OrderChangeUiState {
  const pendingChange = useSelector(makeSelectOrderPendingChange(order.key));
  const isLoading = useSelector(makeSelectIsOrderChangeLoading(order.key));
  const config = useSelector(selectOrderChangeConfig);
  const maxOraclePriceAge = config?.maxOraclePriceAge ?? 0n;
  const nowInSeconds = useNowInSeconds(
    pendingChange ? [Number(pendingChange.effectiveTime), Number(pendingChange.effectiveTime + maxOraclePriceAge)] : []
  );

  const completedOrderKeys = useSelector(selectCompletedOrderKeys);
  const computedStatus = pendingChange
    ? getPendingOrderChangeStatus({ effectiveTime: pendingChange.effectiveTime, maxOraclePriceAge, nowInSeconds })
    : undefined;
  // a change completed after its keeper window, e.g. finished by the user, is shown until the order list catches up
  const status =
    pendingChange && computedStatus === PendingOrderChangeStatus.Ready && completedOrderKeys.has(pendingChange.orderKey)
      ? PendingOrderChangeStatus.Completing
      : computedStatus;
  const label = pendingChange && status ? getPendingOrderChangeLabel({ kind: pendingChange.kind, status }) : undefined;

  const showsFinishTime = useSelector(selectShowsOrderChangeFinishTime);
  const description = useMemo(
    () =>
      pendingChange && status
        ? getPendingOrderChangeDescription({
            order,
            change: pendingChange,
            status,
            finishTime: showsFinishTime ? pendingChange.effectiveTime + maxOraclePriceAge : undefined,
          })
        : undefined,
    [maxOraclePriceAge, order, pendingChange, showsFinishTime, status]
  );

  const { editDisabledReason, cancelDisabledReason } = useMemo(() => {
    if (pendingChange) {
      const message = getOrderChangePendingMessage();

      return { editDisabledReason: message, cancelDisabledReason: message };
    }

    if (isLoading) {
      return { editDisabledReason: t`Loading...`, cancelDisabledReason: t`Loading...` };
    }

    const orderTypes =
      "orders" in order && order.isTwap ? order.orders.map((part) => part.orderType) : [order.orderType];
    const orderTypeName = getNameByOrderType(order.orderType, order.isTwap);
    const isPaused = (kind: PendingOrderChangeKind.Cancel | PendingOrderChangeKind.Update) =>
      orderTypes.some((orderType) => getIsOrderChangePaused({ config, orderType, kind }));

    return {
      editDisabledReason: isPaused(PendingOrderChangeKind.Update)
        ? getOrderChangePausedMessage({ kind: PendingOrderChangeKind.Update, orderTypeName })
        : undefined,
      cancelDisabledReason: isPaused(PendingOrderChangeKind.Cancel)
        ? getOrderChangePausedMessage({ kind: PendingOrderChangeKind.Cancel, orderTypeName })
        : undefined,
    };
  }, [config, isLoading, order, pendingChange]);

  // the app cannot finish a change of a kind it does not know
  const finishLabel =
    pendingChange && pendingChange.kind !== PendingOrderChangeKind.Unknown && status === PendingOrderChangeStatus.Ready
      ? getFinishOrderChangeLabel(pendingChange.kind)
      : undefined;

  const pendingOrderChanges = useSelector(selectPendingOrderChanges);
  const readyChanges = useMemo(() => {
    if (!finishLabel) {
      return EMPTY_CHANGES;
    }

    const partKeys = "orders" in order && order.isTwap ? order.orders.map((part) => part.key) : [order.key];

    return partKeys
      .map((key) => pendingOrderChanges[key])
      .filter(
        (change): change is PendingOrderChange =>
          change !== undefined &&
          change.kind !== PendingOrderChangeKind.Unknown &&
          !completedOrderKeys.has(change.orderKey) &&
          getPendingOrderChangeStatus({ effectiveTime: change.effectiveTime, maxOraclePriceAge, nowInSeconds }) ===
            PendingOrderChangeStatus.Ready
      );
  }, [completedOrderKeys, finishLabel, maxOraclePriceAge, nowInSeconds, order, pendingOrderChanges]);

  return {
    pendingChange,
    status,
    label,
    description,
    isLoading,
    editDisabledReason,
    cancelDisabledReason,
    finishLabel,
    readyChanges,
  };
}

const EMPTY_CHANGES: PendingOrderChange[] = [];

export function useFinishOrderChange(changes: PendingOrderChange[]) {
  const chainId = useSelector(selectChainId);
  const srcChainId = useSelector(selectSrcChainId);
  const mutatePendingOrderChanges = useSelector(selectMutatePendingOrderChanges);
  const finishOrderChanges = useSelector(selectFinishOrderChanges);
  const { signer } = useWallet();
  const { setPendingTxns } = usePendingTxns();
  const [isFinishing, setIsFinishing] = useState(false);

  const onFinish = useCallback(async () => {
    if (!changes.length) {
      return;
    }

    if (finishOrderChanges) {
      setIsFinishing(true);

      try {
        await finishOrderChanges(changes);
      } catch (error) {
        reportHandledRejection("orderChanges.finish")(error);
      } finally {
        setIsFinishing(false);
      }

      return;
    }

    if (!signer) {
      return;
    }

    // the handler call is a wallet transaction on the settlement chain, also for a GMX Account
    if (srcChainId !== undefined) {
      switchNetwork(chainId, true).catch(reportHandledRejection("orderChanges.finish.switchNetwork"));
      return;
    }

    setIsFinishing(true);

    try {
      // the handler has no batch call, so each TWAP part is its own transaction
      for (const change of changes) {
        const txn = await finishOrderChangeTxn(chainId, signer, { change, setPendingTxns });
        await txn?.wait();
      }
      // until the read returns, the finished change is still read as ready to finish
      await mutatePendingOrderChanges();
    } catch (error) {
      reportHandledRejection("orderChanges.finish")(error);
    } finally {
      setIsFinishing(false);
    }
  }, [chainId, changes, finishOrderChanges, mutatePendingOrderChanges, setPendingTxns, signer, srcChainId]);

  return { onFinish, isFinishing };
}

/** The selected orders a bulk cancel can send, without those with a pending change */
export function useCancellableOrderKeys(orderKeys: string[]) {
  const ordersInfoData = useSelector(selectOrdersInfoData);
  const pendingOrderChanges = useSelector(selectPendingOrderChanges);

  return useMemo(
    () =>
      orderKeys.filter((key) => {
        const order = getByKey(ordersInfoData, key);

        return !order || !getIsOrderChangePending(order, pendingOrderChanges);
      }),
    [orderKeys, ordersInfoData, pendingOrderChanges]
  );
}
