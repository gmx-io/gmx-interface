import { useEffect, useMemo, useState } from "react";
import { type Address, isAddressEqual, zeroAddress } from "viem";

import {
  selectAccount,
  selectChainId,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectOrderChangeConfig } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getNativeGasError, type ValidationResult } from "domain/synthetics/trade/utils/validation";
import { getByKey } from "lib/objects";
import { useThrottledAsync } from "lib/useThrottledAsync";
import { type BatchOrderTxnParams, getBatchOrderMulticallPayload } from "sdk/utils/orderTransactions";

import { estimateWalletBatchOrderTxnCost } from "./sendBatchOrderTxn";

export const WALLET_TXN_COST_TIMEOUT_MS = 10_000;

/**
 * What a wallet send of the batch needs in ETH: the value it sends (keeper fees) plus its gas, and the "not enough ETH"
 * state when the wallet holds less. Pending until the gas estimate for this batch and balance arrives
 */
export function useWalletOrderTxnNativeFee({
  isEnabled,
  isVisible,
  batchParams,
}: {
  isEnabled: boolean;
  isVisible: boolean;
  batchParams: BatchOrderTxnParams | undefined;
}): { nativeFee: bigint | undefined; nativeGasError: ValidationResult; isPending: boolean } {
  const chainId = useSelector(selectChainId);
  const account = useSelector(selectAccount);
  const tokensData = useSelector(selectTokensData);
  const orderChangeConfig = useSelector(selectOrderChangeConfig);
  const walletNativeBalance = getByKey(tokensData, zeroAddress)?.walletBalance;
  const getIsCurrentRequest = useGetIsCurrentRequest({ isVisible, chainId, account, orderParams: batchParams });
  const txnValue = useMemo(
    () =>
      isEnabled && batchParams ? getBatchOrderMulticallPayload({ chainId, params: batchParams }).value : undefined,
    [isEnabled, chainId, batchParams]
  );

  const { data: txnCostResult } = useThrottledAsync(
    async ({ params: { walletNativeBalance, ...params } }) => {
      const request: EstimateRequest = {
        requestedAt: Date.now(),
        chainId: params.chainId,
        account: params.account,
        batchParams: params.batchParams,
        balance: walletNativeBalance,
      };

      return { estimate: await estimateWalletBatchOrderTxnCost(params), request };
    },
    {
      params:
        isEnabled && account && batchParams && walletNativeBalance !== undefined
          ? { chainId, account, batchParams, orderChangeConfig, walletNativeBalance }
          : undefined,
      throttleMs: 5000,
    }
  );
  const isTxnCostCurrent =
    txnCostResult !== undefined && getIsCurrentRequest(txnCostResult.request, walletNativeBalance);
  const txnCost = isTxnCostCurrent ? txnCostResult?.estimate : undefined;
  // without a balance or an order there is nothing to estimate, so nothing to wait for
  const isTxnCostPending =
    isEnabled &&
    account !== undefined &&
    batchParams !== undefined &&
    walletNativeBalance !== undefined &&
    !isTxnCostCurrent;
  const [isTxnCostTimedOut, setIsTxnCostTimedOut] = useState(false);

  useEffect(() => {
    setIsTxnCostTimedOut(false);
    if (!isTxnCostPending) return;

    // a stalled estimate falls back to the keeper fee check instead of blocking the action
    const timeoutId = setTimeout(() => setIsTxnCostTimedOut(true), WALLET_TXN_COST_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, [isTxnCostPending]);

  const nativeFee =
    txnValue === undefined ? undefined : txnValue + (txnCost && "gasCost" in txnCost ? txnCost.gasCost : 0n);

  const nativeGasError = useMemo(
    () =>
      isEnabled
        ? getNativeGasError({
            chainId,
            networkFee: nativeFee,
            // the estimate fails before the gas is known when the balance can't cover the value plus the gas
            nativeBalance: txnCost && "isInsufficientFunds" in txnCost ? 0n : walletNativeBalance,
          })
        : {},
    [isEnabled, chainId, nativeFee, txnCost, walletNativeBalance]
  );

  return { nativeFee, nativeGasError, isPending: isTxnCostPending && !isTxnCostTimedOut };
}

export type EstimateRequest = {
  requestedAt: number;
  chainId: number;
  account: string;
  batchParams: BatchOrderTxnParams;
  /** the balance the result depends on, as it was when the request started */
  balance: bigint | undefined;
};

/**
 * Estimates outlive the modal and the order they were made for: a request started in a previous opening, for another
 * order (a TWAP close before switching to Market), account or chain, or with a balance from before a top-up can land
 * later. Every async input of the decision counts only if its request, captured when it started, matches all of these
 * now; otherwise the caller treats it as missing
 */
export function useGetIsCurrentRequest({
  isVisible,
  chainId,
  account,
  orderParams,
}: {
  isVisible: boolean;
  chainId: number;
  account: string | undefined;
  orderParams: BatchOrderTxnParams | undefined;
}) {
  const [opening, setOpening] = useState({ openedAt: Date.now(), isVisible });
  if (opening.isVisible !== isVisible) {
    setOpening({ openedAt: isVisible ? Date.now() : opening.openedAt, isVisible });
  }

  const orderKey = orderParams ? getOrderKey(orderParams) : undefined;

  return (request: EstimateRequest | undefined, currentBalance: bigint | undefined) =>
    request !== undefined &&
    request.requestedAt >= opening.openedAt &&
    request.chainId === chainId &&
    account !== undefined &&
    isAddressEqual(request.account as Address, account as Address) &&
    getOrderKey(request.batchParams) === orderKey &&
    request.balance !== undefined &&
    request.balance === currentBalance;
}

// what the fees depend on; prices and amounts that move every tick don't change them
function getOrderKey({ createOrderParams, updateOrderParams, cancelOrderParams }: BatchOrderTxnParams) {
  return [
    ...createOrderParams.map(({ orderPayload }) =>
      [
        orderPayload.orderType,
        orderPayload.addresses.market,
        orderPayload.isLong,
        orderPayload.numbers.sizeDeltaUsd,
        orderPayload.addresses.swapPath.join(","),
        orderPayload.decreasePositionSwapType,
        orderPayload.shouldUnwrapNativeToken,
      ].join(":")
    ),
    `updates:${updateOrderParams.length}`,
    `cancels:${cancelOrderParams.length}`,
  ].join("|");
}
