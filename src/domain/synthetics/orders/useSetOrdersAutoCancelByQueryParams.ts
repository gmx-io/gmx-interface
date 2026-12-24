import groupBy from "lodash/groupBy";
import { useEffect } from "react";
import { useHistory } from "react-router-dom";

import { tryGetContract } from "config/contracts";
import { usePendingTxns } from "context/PendingTxnsContext/PendingTxnsContext";
import { selectOrdersInfoData, selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectMaxAutoCancelOrders } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectOrderChangeConfig } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { isLimitDecreaseOrderType, isStopLossOrderType } from "domain/synthetics/orders";
import { PositionOrderInfo } from "domain/synthetics/orders";
import { helperToast } from "lib/helperToast";
import { SetAutoCloseOrdersAction } from "lib/metrics";
import { emitMetricCounter } from "lib/metrics/emitMetricEvent";
import useSearchParams from "lib/useSearchParams";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";
import useWallet from "lib/wallets/useWallet";
import { getIsDelayedOrderChange, getIsOrderChangeEnabled } from "sdk/utils/orderChanges/utils";
import { getAutoCancelOrdersCount, getOrderPositionKey } from "sdk/utils/orders";

import { setAutoCancelOrdersTxn } from "./setAutoCancelOrdersTxn";

type SearchParams = {
  setOrdersAutoCancel?: string;
};

export function useSetOrdersAutoCancelByQueryParams() {
  const history = useHistory();
  const searchParams = useSearchParams<SearchParams>();
  const maxAutoCancelOrders = useSelector(selectMaxAutoCancelOrders);
  const chainId = useSelector(selectChainId);
  const { setPendingTxns } = usePendingTxns();

  const ordersInfoData = useSelector(selectOrdersInfoData);
  const orderChangeConfig = useSelector(selectOrderChangeConfig);
  const { signer, account } = useWallet();
  const isWalletInitializing = useIsWalletInitializing();

  const { setOrdersAutoCancel } = searchParams;

  useEffect(
    function setOrdersAutoCloseByQueryParams() {
      if (!setOrdersAutoCancel || maxAutoCancelOrders === undefined || isWalletInitializing) return;

      if (!signer) {
        // a connected wallet gets its signer a moment later
        if (!account) {
          helperToast.error("Connect your wallet to proceed with orders conversion");
        }
        return;
      }

      // orders still loading: an empty list now would drop the link without converting anything
      if (!ordersInfoData) return;

      // with the delay on, ExchangeRouter refuses updates of delayed order types and the order change routers refuse
      // autoCancel changes, so those orders are skipped; until the delay loads it isn't known which ones they are
      if (orderChangeConfig === undefined && tryGetContract(chainId, "OrderChangeHandler") !== undefined) return;
      const isOrderChangeEnabled = getIsOrderChangeEnabled(orderChangeConfig);

      const allowedAutoCancelOrders = Number(maxAutoCancelOrders);

      const tpSlOrders = Object.values(ordersInfoData || {}).filter(
        (order) =>
          (isLimitDecreaseOrderType(order.orderType) || isStopLossOrderType(order.orderType)) &&
          !getIsDelayedOrderChange({ isOrderChangeEnabled, orderType: order.orderType })
      ) as PositionOrderInfo[];

      // the contract counts auto-cancel orders per position, whatever token an order pays out
      const groupedOrders = groupBy(tpSlOrders, getOrderPositionKey);

      let updateOrdersCount = 0;
      let totalUpdatableOrdersCount = 0;

      const ordersToAutoCancel = Object.values(groupedOrders).reduce((acc, orders) => {
        const existingAutoCancelCount = getAutoCancelOrdersCount(orders);
        const availableSlots = Math.max(0, allowedAutoCancelOrders - existingAutoCancelCount);

        // a TWAP is listed as one order under its group key, which updateOrder can't take
        const ordersPossibleToUpdate = orders.filter((order) => !order.isTwap && !order.autoCancel);
        const ordersToBeUpdated = ordersPossibleToUpdate.slice(0, availableSlots);

        totalUpdatableOrdersCount += ordersPossibleToUpdate.length;
        updateOrdersCount += ordersToBeUpdated.length;

        return [...acc, ...ordersToBeUpdated];
      }, []);

      if (ordersToAutoCancel.length > 0) {
        setAutoCancelOrdersTxn(
          chainId,
          signer,
          setPendingTxns,
          ordersToAutoCancel.map((order) => ({
            orderKey: order.key,
            indexToken: order.indexToken,
            sizeDeltaUsd: order.sizeDeltaUsd,
            triggerPrice: order.triggerPrice,
            acceptablePrice: order.acceptablePrice,
            minOutputAmount: order.minOutputAmount,
            orderType: order.orderType,
            decreasePositionSwapType: order.decreasePositionSwapType,
            executionFee: order.executionFee,
            setPendingTxns,
          })),
          {
            updateOrdersCount,
            totalUpdatableOrdersCount,
          }
        );
      } else {
        helperToast.success("No orders eligible for conversion");
      }

      emitMetricCounter<SetAutoCloseOrdersAction>({
        event: "announcement.autoCloseOrders.updateExistingOrders",
      });

      if (history.location.search) {
        const query = new URLSearchParams(history.location.search);
        query.delete("setOrdersAutoCancel");
        history.replace({ search: query.toString() });
      }
    },
    [
      setOrdersAutoCancel,
      ordersInfoData,
      orderChangeConfig,
      signer,
      account,
      isWalletInitializing,
      chainId,
      history,
      maxAutoCancelOrders,
      setPendingTxns,
    ]
  );
}
