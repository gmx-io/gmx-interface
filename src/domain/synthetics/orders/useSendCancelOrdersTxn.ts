import { t } from "@lingui/macro";
import { useCallback } from "react";

import { isSolanaNetwork } from "config/chains";
import { getNetworkFeatures } from "config/features";
import { selectIsGmxAccountTradingPaused } from "context/SyntheticsStateContext/selectors/expressSelectors";
import { selectOrdersInfoData, selectOrdersInfoError } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useEstimateOrdersActionExpressParams } from "domain/synthetics/express/useOrdersActionExpressParams";
import {
  getExpressParamsForSubmit,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { useChainId } from "lib/chains";
import { helperToast } from "lib/helperToast";
import { getPageOutdatedError } from "lib/useHasOutdatedUi";
import { isPositionOrder } from "sdk/utils/orders";
import type { OrderInfo } from "sdk/utils/orders/types";

import { useEvmOrderTxnSenderContext } from "./EvmOrderTxnSenderProvider";
import { getIsOrderBatchSent } from "./orderBatch";
import { fetchOrphanedTriggerOrdersToCancel } from "./orphanedTriggerOrders";
import { buildCancelOrdersBatch } from "./positionOrderBatches";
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
  const ordersInfoData = useSelector(selectOrdersInfoData);
  const ordersInfoError = useSelector(selectOrdersInfoError);
  const isGmxAccountTradingPaused = useSelector(selectIsGmxAccountTradingPaused);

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
      if (isEvm && blockOutdatedEvmUi) {
        helperToast.error(getPageOutdatedError());
        return undefined;
      }
      // EVM dismissed a single-row selection in finally, even after rejection or a missing signer.
      // A Solana status check, refusal or failure must not dismiss it or imply that an order was sent.
      let deselect = isEvm;
      try {
        if (isEvm && (!signer || !provider)) return undefined;
        // from another network every cancel is a GMX Account action, so it can't fall back to the wallet
        if (isEvm && srcChainId !== undefined && isGmxAccountTradingPaused) {
          helperToast.error(t`GMX Account trading is paused. This is temporary, and our team is working on it.`);
          return undefined;
        }
        const ordersToCancel = isEvm
          ? [
              ...orders,
              ...(await fetchOrphanedTriggerOrdersToCancel({
                chainId,
                cancelledOrders: orders,
                ordersInfoData: ordersInfoError ? undefined : ordersInfoData,
              })),
            ]
          : orders;
        const orderBatch = buildCancelOrdersBatch({ orders: ordersToCancel, isEvm });
        const estimate =
          orderBatch.evmTxnParams && signer && provider && supportsExpress
            ? await estimateOrdersActionExpressParams({
                signer,
                provider,
                batchParams: orderBatch.evmTxnParams,
                orders: ordersToCancel,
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
      ordersInfoData,
      ordersInfoError,
      estimateOrdersActionExpressParams,
      provider,
      sender,
      signer,
      srcChainId,
      supportsExpress,
      isEvmNetwork,
      isGmxAccountTradingPaused,
    ]
  );
}
