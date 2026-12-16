import { useMemo } from "react";

import { selectAccount, selectUserReferralInfo } from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectTradeboxCollateralTokenAddress,
  selectTradeboxMarketInfo,
  selectTradeboxSelectedPosition,
  selectTradeboxSelectedPositionKey,
  selectTradeboxTradeFlags,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import {
  selectTradeboxIsGmsol,
  selectTradeboxPrimaryOrder,
} from "context/SyntheticsStateContext/selectors/transactionsSelectors/tradeBoxOrdersSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { OrderBatch } from "domain/synthetics/orders/orderBatch";
import { buildTradeboxGmsolBatch, buildTradeboxOrderBatch } from "domain/synthetics/orders/tradeboxOrderBatch";
import type { SidecarLimitOrderEntryValid, SidecarSlTpOrderEntryValid } from "domain/synthetics/sidecarOrders/types";
import { MAX_PERCENTAGE } from "domain/synthetics/sidecarOrders/utils";
import { useMaxAutoCancelOrdersState } from "domain/synthetics/trade/useMaxAutoCancelOrdersState";
import { buildTpSlCreateParams } from "domain/tpsl/sidecar";
import { getPositionCloseSizeDeltaUsdForPayload } from "domain/tpsl/utils";
import { useChainId } from "lib/chains";
import {
  buildDecreaseOrderPayload,
  buildUpdateOrderPayload,
  getCancelOrderParams,
  getOrderPayoutAddresses,
} from "sdk/utils/orderTransactions";

import { useTradeboxSidecarFee } from "./useTradeboxSidecarFee";
import type { TradeboxSidecars } from "./useTradeboxSidecars";

export function useTradeboxOrderBatch({
  isEnabled: isTpSlEnabled,
  entries: sidecarEntries,
  hasError: hasSidecarError,
}: TradeboxSidecars): OrderBatch | undefined {
  const primary = useSelector(selectTradeboxPrimaryOrder);
  const positionKey = useSelector(selectTradeboxSelectedPositionKey);
  const selectedPosition = useSelector(selectTradeboxSelectedPosition);
  const { autoCancelOrdersLimit } = useMaxAutoCancelOrdersState({ positionKey: selectedPosition?.key });
  const getSidecarFee = useTradeboxSidecarFee();
  const { chainId } = useChainId();
  const marketInfo = useSelector(selectTradeboxMarketInfo);
  const account = useSelector(selectAccount);
  const collateralAddress = useSelector(selectTradeboxCollateralTokenAddress);
  const { isIncrease, isLong, isLimit, isSwap } = useSelector(selectTradeboxTradeFlags);
  const userReferralInfo = useSelector(selectUserReferralInfo);
  const isGmsol = useSelector(selectTradeboxIsGmsol);

  return useMemo(() => {
    if (!primary) return undefined;

    if (isGmsol && isSwap) {
      // A Solana swap, wrap or unwrap is one standalone order with no position and no TP/SL.
      return buildTradeboxOrderBatch({
        primary: primary.params,
        positionKey: undefined,
        sidecars: { createOrderParams: [], updateOrderParams: [], cancelOrderParams: [] },
        evmTxnParams: undefined,
      });
    }

    if (marketInfo?.tradeMath === "gmsol") {
      return buildTradeboxGmsolBatch({
        primary: primary.params,
        positionKey,
        marketInfo,
        account,
        collateralAddress,
        chainId,
        isLong,
        isIncrease,
        isLimit,
        isTpSlEnabled,
        entries: sidecarEntries,
        hasSidecarError,
      });
    }

    if (!primary.evmPayloads) return undefined;

    const createSltpEntries = sidecarEntries.filter(
      (entry): entry is SidecarSlTpOrderEntryValid => entry.txnType === "create" && entry.decreaseAmounts !== undefined
    );
    const updateSltpEntries = sidecarEntries.filter(
      (entry): entry is SidecarSlTpOrderEntryValid | SidecarLimitOrderEntryValid =>
        entry.txnType === "update" && (entry.decreaseAmounts !== undefined || entry.increaseAmounts !== undefined)
    );
    const getPayloadSizeDeltaUsd = (entry: (typeof createSltpEntries)[number] | (typeof updateSltpEntries)[number]) => {
      const amounts = entry.increaseAmounts || entry.decreaseAmounts;
      const isFullClose = Boolean(entry.decreaseAmounts) && entry.percentage?.value === MAX_PERCENTAGE;

      if (!amounts) {
        return 0n;
      }

      return getPositionCloseSizeDeltaUsdForPayload(amounts.sizeDeltaUsd ?? 0n, isFullClose);
    };

    const hasSidecarInputs = marketInfo !== undefined && account !== undefined && collateralAddress !== undefined;
    const createOrderParams = hasSidecarInputs
      ? buildTpSlCreateParams({
          tradeMath: marketInfo.tradeMath,
          autoCancelOrdersLimit,
          chainId,
          account,
          marketAddress: marketInfo.marketTokenAddress,
          indexTokenAddress: marketInfo.indexTokenAddress,
          collateralTokenAddress: collateralAddress,
          isLong,
          entries: createSltpEntries.map((entry) => {
            const fee = getSidecarFee(entry);
            return {
              amounts: entry.decreaseAmounts,
              executionFeeAmount: fee?.amount ?? 0n,
              executionGasLimit: fee?.gasLimit,
              sizeDeltaUsd: getPayloadSizeDeltaUsd(entry),
            };
          }),
          userReferralCode: userReferralInfo?.referralCodeForTxn,
        })
      : [];
    const updateOrderParams = hasSidecarInputs
      ? updateSltpEntries.map((entry) => {
          const amounts = entry.increaseAmounts || entry.decreaseAmounts;
          const order = entry.order!;
          const fee = getSidecarFee(entry);
          return {
            chainId,
            indexTokenAddress: marketInfo.indexTokenAddress,
            orderKey: order.key,
            orderType: order.orderType,
            sizeDeltaUsd: getPayloadSizeDeltaUsd(entry),
            triggerPrice: amounts.triggerPrice ?? 0n,
            acceptablePrice: amounts.acceptablePrice ?? 0n,
            minOutputAmount: 0n,
            validFromTime: 0n,
            decreasePositionSwapType: order.decreasePositionSwapType,
            autoCancel: order.autoCancel,
            executionFeeTopUp: fee?.amount ?? 0n,
            executionGasLimit: fee?.gasLimit,
            ...getOrderPayoutAddresses(order),
          };
        })
      : [];
    const cancelOrderParams = hasSidecarInputs
      ? sidecarEntries.flatMap((entry) => (entry.txnType === "cancel" ? getCancelOrderParams(entry.order!) : []))
      : [];

    return buildTradeboxOrderBatch({
      primary: primary.params,
      positionKey: isSwap ? undefined : positionKey,
      sidecars: { createOrderParams, updateOrderParams, cancelOrderParams },
      evmTxnParams: {
        createOrderParams: [...primary.evmPayloads, ...createOrderParams.map(buildDecreaseOrderPayload)],
        updateOrderParams: updateOrderParams.map(buildUpdateOrderPayload),
        cancelOrderParams,
      },
    });
  }, [
    account,
    getSidecarFee,
    autoCancelOrdersLimit,
    chainId,
    collateralAddress,
    isIncrease,
    isLong,
    marketInfo,
    primary,
    positionKey,
    isLimit,
    isGmsol,
    isSwap,
    isTpSlEnabled,
    sidecarEntries,
    hasSidecarError,
    userReferralInfo?.referralCodeForTxn,
  ]);
}
