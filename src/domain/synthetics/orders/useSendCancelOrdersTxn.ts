import { useCallback } from "react";

import { getNetworkFeatures } from "config/features";
import { selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useEstimateOrdersActionExpressParams } from "domain/synthetics/express/useOrdersActionExpressParams";
import {
  getExpressParamsForSubmit,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { useChainId } from "lib/chains";
import { helperToast } from "lib/helperToast";
import { useJsonRpcProvider } from "lib/rpc";
import { getPageOutdatedError } from "lib/useHasOutdatedUi";
import { useEthersSigner } from "lib/wallets/useEthersSigner";
import { isPositionOrder } from "sdk/utils/orders";
import type { OrderInfo } from "sdk/utils/orders/types";

import { getIsOrderBatchSent } from "./orderBatch";
import { buildCancelOrdersBatch } from "./positionOrderBatches";
import { useOrderTxnSender } from "./useOrderTxnSender";

export function useSendCancelOrdersTxn() {
  const chainId = useSelector(selectChainId);
  const { networkId, srcChainId } = useChainId();
  const { express: supportsExpress, swap: supportsSwap } = getNetworkFeatures(networkId);
  const signer = useEthersSigner();
  const { provider } = useJsonRpcProvider(chainId);
  const sender = useOrderTxnSender();
  const estimateOrdersActionExpressParams = useEstimateOrdersActionExpressParams();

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

      const orderBatch = buildCancelOrdersBatch({
        orders,
        isEvm:
          supportsSwap && orders.every((order) => !isPositionOrder(order) || order.marketInfo.tradeMath !== "gmsol"),
      });
      if (orderBatch.evmTxnParams && blockOutdatedEvmUi) {
        helperToast.error(getPageOutdatedError());
        return undefined;
      }
      // EVM dismissed a single-row selection in finally, even after rejection or a missing signer.
      // A Solana status check, refusal or failure must not dismiss it or imply that an order was sent.
      let deselect = Boolean(orderBatch.evmTxnParams);
      try {
        if (orderBatch.evmTxnParams && (!signer || !provider)) return undefined;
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
    [estimateOrdersActionExpressParams, provider, sender, signer, srcChainId, supportsExpress, supportsSwap]
  );
}
