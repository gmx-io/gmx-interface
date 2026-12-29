import partition from "lodash/partition";
import { createElement, useCallback } from "react";
import { zeroAddress } from "viem";

import { isSolanaNetwork } from "config/chains";
import { tryGetContract } from "config/contracts";
import { getNetworkFeatures } from "config/features";
import {
  selectIsGmxAccountTradingPaused,
  selectIsSwitchToSettlementChainRequired,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectOrdersInfoData,
  selectOrdersInfoError,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectIsOrderChangeEnabled,
  selectOrderChangeConfig,
  selectLoadingOrderKeys,
  selectPendingOrderChanges,
} from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { selectExpressOrdersEnabled } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { switchToSettlementChain } from "domain/multichain/switchToSettlementChain";
import { getIsGmxAccountOrder } from "domain/synthetics/express/feeBalance";
import { useEstimateOrdersActionExpressParams } from "domain/synthetics/express/useOrdersActionExpressParams";
import {
  getExpressParamsForSubmit,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { getIsOrderChangePending, getOrderChangeBatchError } from "domain/synthetics/orderChanges/orderChangeBatch";
import { getOrderChangePendingMessage } from "domain/synthetics/orderChanges/orderChangeTexts";
import { useChainId } from "lib/chains";
import { helperToast } from "lib/helperToast";
import { getByKey } from "lib/objects";
import { getPageOutdatedError } from "lib/useHasOutdatedUi";
import { getIsDelayedOrderChange } from "sdk/utils/orderChanges/utils";
import { isPositionOrder } from "sdk/utils/orders";
import type { OrderInfo, PositionOrderInfo } from "sdk/utils/orders/types";

import { InsufficientNativeTokenBalanceMessage } from "components/Errors/gasErrors";

import { addDelayedEntryCancels, type DelayedEntryCancel } from "./delayedEntryCancels";
import { canOpenPosition } from "./entryOrders";
import { useEvmOrderTxnSenderContext } from "./EvmOrderTxnSenderProvider";
import { getIsOrderBatchSent } from "./orderBatch";
import type { OrderTxnResult } from "./orderTxnSender";
import {
  fetchOrphanedTriggerOrdersToCancel,
  getEntryPositionSlot,
  getTriggerOrdersOrphanedByCancel,
} from "./orphanedTriggerOrders";
import { buildCancelOrdersBatch } from "./positionOrderBatches";
import { estimateWalletBatchOrderTxnCost } from "./sendBatchOrderTxn";
import { useOrderTxnSender } from "./useOrderTxnSender";

export function useSendCancelOrdersTxn() {
  const { chainId, networkId, srcChainId } = useChainId();
  const { express: supportsExpress } = getNetworkFeatures(networkId);
  const isEvmNetwork = !isSolanaNetwork(networkId);
  const evmSender = useEvmOrderTxnSenderContext();
  const signer = evmSender?.signer;
  const provider = evmSender?.provider;
  const sender = useOrderTxnSender();
  const estimateOrdersActionExpressParams = useEstimateOrdersActionExpressParams();
  const isOrderChangeEnabled = useSelector(selectIsOrderChangeEnabled);
  const pendingOrderChanges = useSelector(selectPendingOrderChanges);
  const loadingOrderKeys = useSelector(selectLoadingOrderKeys);
  const orderChangeConfig = useSelector(selectOrderChangeConfig);
  const ordersInfoData = useSelector(selectOrdersInfoData);
  const ordersInfoError = useSelector(selectOrdersInfoError);
  const isSwitchToSettlementChainRequired = useSelector(selectIsSwitchToSettlementChainRequired);
  const isGmxAccountTradingPaused = useSelector(selectIsGmxAccountTradingPaused);
  const expressOrdersEnabled = useSelector(selectExpressOrdersEnabled);
  const tokensData = useSelector(selectTokensData);

  const sendCancelBatch = useCallback(
    async ({
      orders,
      isEvm,
      collateralSymbol,
      blockOutdatedEvmUi,
      onDeselect,
    }: {
      orders: OrderInfo[];
      isEvm: boolean;
      collateralSymbol: string | undefined;
      blockOutdatedEvmUi: boolean;
      onDeselect?: () => void;
    }): Promise<OrderTxnResult | undefined> => {
      const orderBatch = buildCancelOrdersBatch({ orders, isEvm });
      if (orderBatch.evmTxnParams && blockOutdatedEvmUi) {
        helperToast.error(getPageOutdatedError());
        return undefined;
      }
      // EVM dismissed a single-row selection in finally, even after rejection or a missing signer.
      // A Solana status check, refusal or failure must not dismiss it or imply that an order was sent.
      let deselect = Boolean(orderBatch.evmTxnParams);
      try {
        if (orderBatch.evmTxnParams && (!signer || !provider)) return undefined;
        // a paused order type, or a delay that is not loaded yet, would send the cancel to a router that rejects it
        const batchError = orderBatch.evmTxnParams
          ? getOrderChangeBatchError({
              batchParams: orderBatch.evmTxnParams,
              config: orderChangeConfig,
              isOrderChangeAvailable: tryGetContract(chainId, "OrderChangeHandler") !== undefined,
              pendingOrderChanges,
              loadingOrderKeys,
              canCreateOrders: false,
            })
          : undefined;
        if (batchError) {
          helperToast.error(batchError);
          return undefined;
        }
        const estimate =
          orderBatch.evmTxnParams && signer && provider && supportsExpress
            ? await estimateOrdersActionExpressParams({
                signer,
                provider,
                batchParams: orderBatch.evmTxnParams,
                orders,
              })
            : undefined;
        const isGmxAccount = estimate?.isGmxAccount ?? srcChainId !== undefined;
        if (
          reportMultichainExpressSubmitError({
            isGmxAccount,
            expressParams: estimate?.expressParams,
            tokensData: undefined,
            unavailableGasPaymentToken: estimate?.unavailableGasPaymentToken,
            actionName: "Cancel Order",
            collateral: collateralSymbol,
          })
        ) {
          return undefined;
        }

        // a cancel the user could have sent from the GMX Account is sent from the wallet instead, paid in ETH
        if (
          orderBatch.evmTxnParams &&
          signer &&
          !isGmxAccount &&
          srcChainId === undefined &&
          isGmxAccountTradingPaused &&
          expressOrdersEnabled &&
          orders.some(getIsGmxAccountOrder)
        ) {
          const txnCost = await estimateWalletBatchOrderTxnCost({
            chainId,
            account: signer.address,
            batchParams: orderBatch.evmTxnParams,
            orderChangeConfig,
          });
          const walletNativeBalance = getByKey(tokensData, zeroAddress)?.walletBalance;
          if (
            txnCost &&
            ("isInsufficientFunds" in txnCost ||
              (walletNativeBalance !== undefined && txnCost.gasCost > walletNativeBalance))
          ) {
            helperToast.error(createElement(InsufficientNativeTokenBalanceMessage, { chainId }));
            return undefined;
          }
        }

        const result = await sender.sendOrderTxn({
          orderBatch,
          expressParams: getExpressParamsForSubmit(estimate?.expressParams),
          simulationParams: undefined,
          tokenPermits: undefined,
          walletCallsBatch: undefined,
          callback: sender.makeOrderTxnCallback({ actionName: "Cancel Order", collateralSymbol }),
          isGmxAccount,
        });
        if (onDeselect) deselect = getIsOrderBatchSent({ orderBatch, result });
        return result;
      } finally {
        if (deselect) onDeselect?.();
      }
    },
    [
      chainId,
      estimateOrdersActionExpressParams,
      loadingOrderKeys,
      orderChangeConfig,
      pendingOrderChanges,
      provider,
      sender,
      signer,
      srcChainId,
      supportsExpress,
      isGmxAccountTradingPaused,
      expressOrdersEnabled,
      tokensData,
    ]
  );

  return useCallback(
    async ({
      orders,
      collateralSymbol,
      blockOutdatedEvmUi = false,
      onDeselect,
    }: {
      orders: OrderInfo[];
      collateralSymbol: string | undefined;
      // List and chart previously checked for an outdated UI only on their EVM path.
      blockOutdatedEvmUi?: boolean;
      // Single-row cleanup only. Bulk selection belongs to the caller waiting for the receipt.
      onDeselect?: () => void;
    }) => {
      if (!orders.length) return undefined;

      const isEvm =
        isEvmNetwork && orders.every((order) => !isPositionOrder(order) || order.marketInfo.tradeMath !== "gmsol");

      if (!isEvm) {
        return sendCancelBatch({ orders, isEvm, collateralSymbol, blockOutdatedEvmUi, onDeselect });
      }

      if (isSwitchToSettlementChainRequired) {
        switchToSettlementChain(chainId, "cancelOrders.switchToSettlementChain");
        onDeselect?.();
        return undefined;
      }

      // a selection can still hold an order whose change was requested from another tab
      const sendableOrders = orders.filter((order) => !getIsOrderChangePending(order, pendingOrderChanges));

      if (!sendableOrders.length) {
        helperToast.error(getOrderChangePendingMessage());
        return undefined;
      }

      if (blockOutdatedEvmUi) {
        helperToast.error(getPageOutdatedError());
        return undefined;
      }

      const isDelayedCancel = (order: OrderInfo) =>
        getIsDelayedOrderChange({ isOrderChangeEnabled, orderType: order.orderType });

      const sendableKeys = new Set(sendableOrders.map((order) => order.key));

      // a delayed entry cancel can still fill before it completes, and cancelling its TP/SL alongside would leave
      // that position without them. Delayed orders stay out of the lookup's cancelled set, so it returns the selected
      // delayed TP/SL too; a TP/SL listed twice or with its change already requested would revert the whole batch
      const orphanedTriggerOrders = (
        await fetchOrphanedTriggerOrdersToCancel({
          chainId,
          cancelledOrders: sendableOrders.filter((order) => !isDelayedCancel(order)),
          ordersInfoData: ordersInfoError ? undefined : ordersInfoData,
        })
      ).filter((order) => !sendableKeys.has(order.key) && !getIsOrderChangePending(order, pendingOrderChanges));
      const ordersToCancel = [...sendableOrders, ...orphanedTriggerOrders];
      const cancelledKeys = new Set(ordersToCancel.map((order) => order.key));

      // the TP/SL a delayed entry cancel leaves open are offered for cancel once the entry is gone
      const sendDelayedEntryCancels = async (params: Parameters<typeof sendCancelBatch>[0]) => {
        const records = params.orders.flatMap((order): DelayedEntryCancel[] => {
          if (!isDelayedCancel(order) || !canOpenPosition(order) || !ordersInfoData) return [];

          const triggerOrderKeys = getTriggerOrdersOrphanedByCancel({ cancelledOrders: [order], ordersInfoData })
            .flatMap((slot) => slot.orders)
            .map((triggerOrder) => triggerOrder.key)
            .filter((key) => !cancelledKeys.has(key));

          return triggerOrderKeys.length
            ? [{ ...getEntryPositionSlot(order as PositionOrderInfo), entryOrderKey: order.key, triggerOrderKeys }]
            : [];
        });
        const result = await sendCancelBatch(params);

        if (result?.sentEntries.length && records.length) {
          addDelayedEntryCancels(chainId, records);
        }

        return result;
      };

      // the order change routers take only delayed order types and a batch is atomic, so a mixed selection
      // goes out as two transactions
      const [delayedOrders, otherOrders] = partition(ordersToCancel, isDelayedCancel);

      if (!delayedOrders.length || !otherOrders.length) {
        return sendDelayedEntryCancels({
          orders: ordersToCancel,
          isEvm,
          collateralSymbol,
          blockOutdatedEvmUi,
          onDeselect,
        });
      }

      const firstResult = await sendCancelBatch({ orders: otherOrders, isEvm, collateralSymbol, blockOutdatedEvmUi });

      if (!firstResult) {
        return undefined;
      }

      // an entry cancel reverts while the entry isn't cancellable yet, and the entry can then still fill: the TP/SL
      // it would orphan are requested only after it succeeds, so they aren't cancelled under the new position
      const orphanedKeys = new Set(orphanedTriggerOrders.map((order) => order.key));
      let ordersAfterFirst = delayedOrders;

      if (delayedOrders.some((order) => orphanedKeys.has(order.key))) {
        const waited = await firstResult.wait().catch(() => undefined);

        if (waited?.status !== "success") {
          ordersAfterFirst = delayedOrders.filter((order) => !orphanedKeys.has(order.key));
        }
      }

      const secondResult = ordersAfterFirst.length
        ? await sendDelayedEntryCancels({ orders: ordersAfterFirst, isEvm, collateralSymbol, blockOutdatedEvmUi })
        : undefined;

      if (!secondResult) {
        return firstResult;
      }

      const results = [firstResult, secondResult];

      return {
        sentEntries: results.flatMap((result) => result.sentEntries),
        wait: async () => {
          const waited = await Promise.all(results.map((result) => result.wait()));

          return waited.find((result) => result.status !== "success") ?? waited[waited.length - 1];
        },
      };
    },
    [
      chainId,
      isEvmNetwork,
      isOrderChangeEnabled,
      isSwitchToSettlementChainRequired,
      ordersInfoData,
      ordersInfoError,
      pendingOrderChanges,
      sendCancelBatch,
    ]
  );
}
