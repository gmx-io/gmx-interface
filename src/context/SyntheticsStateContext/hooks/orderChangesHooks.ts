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
import useWallet from "lib/wallets/useWallet";
import { PendingOrderChangeKind, PendingOrderChangeStatus } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange } from "sdk/utils/orderChanges/types";
import { getIsOrderChangePaused, getPendingOrderChangeStatus } from "sdk/utils/orderChanges/utils";
import type { OrderInfo } from "sdk/utils/orders/types";

import { selectChainId, selectOrdersInfoData } from "../selectors/globalSelectors";
import {
  makeSelectOrderPendingChange,
  selectMutatePendingOrderChanges,
  selectOrderChangeConfig,
  selectPendingOrderChanges,
} from "../selectors/orderChangesSelectors";
import { useSelector } from "../utils";

export type OrderChangeUiState = {
  pendingChange: PendingOrderChange | undefined;
  status: PendingOrderChangeStatus | undefined;
  // "Cancel pending · 4m 12s", "Canceling..."
  label: string | undefined;
  // the tooltip of the label, a visible line on mobile
  description: string | undefined;
  // a disabled edit, cancel or selection explains itself with these
  editDisabledReason: string | undefined;
  cancelDisabledReason: string | undefined;
  // "Finish cancel", only once no keeper completed the change in its window
  finishLabel: string | undefined;
};

function useNowInSeconds(isTicking: boolean) {
  const [now, setNow] = useState(() => Date.now() / 1000);

  useEffect(() => {
    if (!isTicking) {
      return;
    }

    let timeout: number;

    const tick = () => {
      setNow(Date.now() / 1000);
      timeout = window.setTimeout(tick, 1000);
    };

    tick();

    return () => window.clearTimeout(timeout);
  }, [isTicking]);

  return now;
}

export function useOrderChangeUiState(order: OrderInfo): OrderChangeUiState {
  const pendingChange = useSelector(makeSelectOrderPendingChange(order.key));
  const config = useSelector(selectOrderChangeConfig);
  const nowInSeconds = useNowInSeconds(pendingChange !== undefined);

  const status = pendingChange
    ? getPendingOrderChangeStatus({
        effectiveTime: pendingChange.effectiveTime,
        maxOraclePriceAge: config?.maxOraclePriceAge ?? 0n,
        nowInSeconds,
      })
    : undefined;
  const secondsLeft = pendingChange ? Number(pendingChange.effectiveTime) - nowInSeconds : 0;
  // the label changes every second while the change is pending, the description only with the status
  const label =
    pendingChange && status ? getPendingOrderChangeLabel({ kind: pendingChange.kind, status, secondsLeft }) : undefined;

  const description = useMemo(
    () =>
      pendingChange && status ? getPendingOrderChangeDescription({ order, change: pendingChange, status }) : undefined,
    [order, pendingChange, status]
  );

  const { editDisabledReason, cancelDisabledReason } = useMemo(() => {
    if (pendingChange) {
      const message = getOrderChangePendingMessage();

      return { editDisabledReason: message, cancelDisabledReason: message };
    }

    const orderTypes =
      "orders" in order && order.isTwap ? order.orders.map((part) => part.orderType) : [order.orderType];
    const orderTypeName = getNameByOrderType(order.orderType, order.isTwap);
    const isPaused = (kind: PendingOrderChange["kind"]) =>
      orderTypes.some((orderType) => getIsOrderChangePaused({ config, orderType, kind }));

    return {
      editDisabledReason: isPaused(PendingOrderChangeKind.Update)
        ? getOrderChangePausedMessage({ kind: PendingOrderChangeKind.Update, orderTypeName })
        : undefined,
      cancelDisabledReason: isPaused(PendingOrderChangeKind.Cancel)
        ? getOrderChangePausedMessage({ kind: PendingOrderChangeKind.Cancel, orderTypeName })
        : undefined,
    };
  }, [config, order, pendingChange]);

  const finishLabel =
    pendingChange && status === PendingOrderChangeStatus.Ready
      ? getFinishOrderChangeLabel(pendingChange.kind)
      : undefined;

  return { pendingChange, status, label, description, editDisabledReason, cancelDisabledReason, finishLabel };
}

export function useFinishOrderChange(change: PendingOrderChange | undefined) {
  const chainId = useSelector(selectChainId);
  const mutatePendingOrderChanges = useSelector(selectMutatePendingOrderChanges);
  const { signer } = useWallet();
  const { setPendingTxns } = usePendingTxns();
  const [isFinishing, setIsFinishing] = useState(false);

  const onFinish = useCallback(async () => {
    if (!change || !signer) {
      return;
    }

    setIsFinishing(true);

    try {
      const txn = await finishOrderChangeTxn(chainId, signer, { change, setPendingTxns });
      await txn?.wait();
      mutatePendingOrderChanges();
    } catch (error) {
      reportHandledRejection("orderChanges.finish")(error);
    } finally {
      setIsFinishing(false);
    }
  }, [chainId, change, mutatePendingOrderChanges, setPendingTxns, signer]);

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
