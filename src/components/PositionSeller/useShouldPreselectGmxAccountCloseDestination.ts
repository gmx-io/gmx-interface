import { useEffect, useMemo, useState } from "react";
import { zeroAddress } from "viem";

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
import { type EstimateRequest, useGetIsCurrentRequest } from "domain/synthetics/orders/useWalletOrderTxnNativeFee";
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
