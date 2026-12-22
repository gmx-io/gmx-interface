import { useEffect, useMemo, useState } from "react";
import { type Address, isAddressEqual, zeroAddress } from "viem";

import { selectUnavailableGasPaymentTokenAddresses } from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccount,
  selectChainId,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectOrderChangeConfig } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { ExpressTxnParams } from "domain/synthetics/express/types";
import {
  ExpressOrdersParamsResult,
  getExpressParamsRequest,
  useExpressOrdersParams,
} from "domain/synthetics/express/useRelayerFeeHandler";
import { getFeeBalancePayabilityWithAnyGasToken } from "domain/synthetics/express/useSwitchGasPaymentTokenIfRequired";
import { estimateWalletBatchOrderTxnCost } from "domain/synthetics/orders/sendBatchOrderTxn";
import type { TokensData } from "domain/tokens";
import { getByKey } from "lib/objects";
import { useThrottledAsync } from "lib/useThrottledAsync";
import {
  BatchOrderTxnParams,
  getBatchTotalExecutionFee,
  getBatchTotalPayCollateralAmount,
} from "sdk/utils/orderTransactions";

const GMX_ACCOUNT_CHECK_TIMEOUT_MS = 10_000;

export function useShouldPreselectGmxAccountCloseDestination({
  isVisible,
  isEnabled,
  orderParams,
  walletExpressOrdersParams,
}: {
  isVisible: boolean;
  isEnabled: boolean;
  orderParams: BatchOrderTxnParams | undefined;
  walletExpressOrdersParams: Pick<ExpressOrdersParamsResult, "expressParams" | "isLoading" | "gasPaymentToken">;
}): { shouldPreselect: boolean; isPending: boolean } {
  const chainId = useSelector(selectChainId);
  const account = useSelector(selectAccount);
  const tokensData = useSelector(selectTokensData);
  const unavailableTokenAddresses = useSelector(selectUnavailableGasPaymentTokenAddresses);
  const orderChangeConfig = useSelector(selectOrderChangeConfig);
  const payAmounts = useMemo(() => (orderParams ? getBatchTotalPayCollateralAmount(orderParams) : {}), [orderParams]);
  const classicExecutionFeeAmount =
    orderParams && tokensData
      ? getBatchTotalExecutionFee({ batchParams: orderParams, chainId, tokensData })?.feeTokenAmount
      : undefined;
  const walletNativeBalance = getByKey(tokensData, zeroAddress)?.walletBalance;
  const getIsCurrentRequest = useGetIsCurrentRequest({ isVisible, chainId, account, orderParams });
  const walletExpressParams = walletExpressOrdersParams.expressParams;
  const isClassicWalletClose = isEnabled && !walletExpressOrdersParams.isLoading && !walletExpressParams;

  const { data: classicTxnCostResult } = useThrottledAsync(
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
        isClassicWalletClose && account && orderParams
          ? { chainId, account, batchParams: orderParams, orderChangeConfig, walletNativeBalance }
          : undefined,
      throttleMs: 5000,
    }
  );
  const classicTxnCost =
    classicTxnCostResult && getIsCurrentRequest(classicTxnCostResult.request, walletNativeBalance)
      ? classicTxnCostResult.estimate
      : undefined;
  const isWalletEstimateFresh =
    !walletExpressParams || getIsCurrentExpressRequest(getIsCurrentRequest, walletExpressParams, tokensData);

  const walletPayability =
    isEnabled &&
    !walletExpressOrdersParams.isLoading &&
    // an estimate left from the fee token the wallet just switched away from
    (walletExpressParams === undefined ||
      walletExpressParams.gasPaymentParams.gasPaymentTokenAddress ===
        walletExpressOrdersParams.gasPaymentToken?.address)
      ? getFeeBalancePayabilityWithAnyGasToken({
          chainId,
          isGmxAccount: false,
          expressParams: walletExpressParams,
          tokensData,
          payAmounts,
          unavailableTokenAddresses,
          classicExecutionFeeAmount,
          classicTxnCost,
        })
      : "unknown";
  const isWalletShort = walletPayability === "cannot" && isWalletEstimateFresh;
  const isWaitingForFreshWalletEstimate = walletPayability === "cannot" && !isWalletEstimateFresh;
  // without an estimate, unloaded balances or Classic cost must not read as a wallet that can pay
  const isWaitingForWalletClassicCost = isClassicWalletClose && walletPayability === "unknown";

  const gmxAccountExpressOrdersParams = useExpressOrdersParams({
    orderParams: isWalletShort ? orderParams : undefined,
    label: "Position Seller GMX Account fee",
    isGmxAccount: true,
    // switching would save the GMX Account fee token before the user picks the GMX Account
    canSwitchGasPaymentToken: false,
  });
  const gmxAccountExpressParams = gmxAccountExpressOrdersParams.expressParams;
  const isGmxAccountEstimateFresh =
    !gmxAccountExpressParams || getIsCurrentExpressRequest(getIsCurrentRequest, gmxAccountExpressParams, tokensData);

  // a failed estimate settles as "cannot", so the wallet error shows instead of an endless loading state
  const gmxAccountPayability =
    isWalletShort && !gmxAccountExpressOrdersParams.isLoading && isGmxAccountEstimateFresh
      ? getFeeBalancePayabilityWithAnyGasToken({
          chainId,
          isGmxAccount: true,
          expressParams: gmxAccountExpressParams,
          tokensData,
          payAmounts,
          unavailableTokenAddresses,
          classicExecutionFeeAmount,
          classicTxnCost,
        })
      : "unknown";

  const isChecking = isWalletShort || isWaitingForFreshWalletEstimate || isWaitingForWalletClassicCost;
  const [isCheckTimedOut, setIsCheckTimedOut] = useState(false);

  useEffect(() => {
    setIsCheckTimedOut(false);
    if (!isChecking) return;

    const timeoutId = setTimeout(() => setIsCheckTimedOut(true), GMX_ACCOUNT_CHECK_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, [isChecking]);

  return {
    shouldPreselect: gmxAccountPayability === "can",
    // stays pending until the caller switches the destination, so the wallet error doesn't flash for a render
    isPending:
      isChecking && (gmxAccountPayability === "can" || (gmxAccountPayability === "unknown" && !isCheckTimedOut)),
  };
}

type EstimateRequest = {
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
function useGetIsCurrentRequest({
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

function getIsCurrentExpressRequest(
  getIsCurrentRequest: ReturnType<typeof useGetIsCurrentRequest>,
  expressParams: ExpressTxnParams,
  tokensData: TokensData | undefined
) {
  const request = getExpressParamsRequest(expressParams);
  const { gasPaymentToken } = expressParams.gasPaymentParams;
  const balanceKey = expressParams.isGmxAccount ? "gmxAccountBalance" : "walletBalance";

  // the estimate's gas payment token is the one from when the request started
  return getIsCurrentRequest(
    request && { ...request, balance: gasPaymentToken[balanceKey] },
    getByKey(tokensData, gasPaymentToken.address)?.[balanceKey]
  );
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
