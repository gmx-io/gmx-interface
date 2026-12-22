import { createElement, useCallback } from "react";
import { zeroAddress } from "viem";

import { isSolanaNetwork } from "config/chains";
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
import { selectExpressOrdersEnabled } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { switchToSettlementChain } from "domain/multichain/switchToSettlementChain";
import { getIsGmxAccountOrder } from "domain/synthetics/express/feeBalance";
import { useEstimateOrdersActionExpressParams } from "domain/synthetics/express/useOrdersActionExpressParams";
import {
  getExpressParamsForSubmit,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { useChainId } from "lib/chains";
import { helperToast } from "lib/helperToast";
import { getByKey } from "lib/objects";
import { getPageOutdatedError } from "lib/useHasOutdatedUi";
import { isPositionOrder } from "sdk/utils/orders";
import type { OrderInfo } from "sdk/utils/orders/types";

import { InsufficientNativeTokenBalanceMessage } from "components/Errors/gasErrors";

import { useEvmOrderTxnSenderContext } from "./EvmOrderTxnSenderProvider";
import { getIsOrderBatchSent } from "./orderBatch";
import { fetchOrphanedTriggerOrdersToCancel } from "./orphanedTriggerOrders";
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
  const ordersInfoData = useSelector(selectOrdersInfoData);
  const ordersInfoError = useSelector(selectOrdersInfoError);
  const isSwitchToSettlementChainRequired = useSelector(selectIsSwitchToSettlementChainRequired);
  const isGmxAccountTradingPaused = useSelector(selectIsGmxAccountTradingPaused);
  const expressOrdersEnabled = useSelector(selectExpressOrdersEnabled);
  const tokensData = useSelector(selectTokensData);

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
        if (isEvm && isSwitchToSettlementChainRequired) {
          switchToSettlementChain(chainId, "cancelOrders.switchToSettlementChain");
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

        // a cancel the user could have sent from the GMX Account is sent from the wallet instead, paid in ETH
        if (
          orderBatch.evmTxnParams &&
          signer &&
          !isGmxAccount &&
          srcChainId === undefined &&
          isGmxAccountTradingPaused &&
          expressOrdersEnabled &&
          ordersToCancel.some(getIsGmxAccountOrder)
        ) {
          const txnCost = await estimateWalletBatchOrderTxnCost({
            chainId,
            account: signer.address,
            batchParams: orderBatch.evmTxnParams,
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
      ordersInfoData,
      ordersInfoError,
      estimateOrdersActionExpressParams,
      provider,
      sender,
      signer,
      srcChainId,
      supportsExpress,
      isEvmNetwork,
      isSwitchToSettlementChainRequired,
      isGmxAccountTradingPaused,
      expressOrdersEnabled,
      tokensData,
    ]
  );
}
