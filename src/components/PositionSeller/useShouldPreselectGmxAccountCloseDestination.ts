import { useEffect, useMemo, useState } from "react";

import { selectUnavailableGasPaymentTokenAddresses } from "context/SyntheticsStateContext/selectors/expressSelectors";
import { selectChainId, selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { ExpressOrdersParamsResult, useExpressOrdersParams } from "domain/synthetics/express/useRelayerFeeHandler";
import { getFeeBalancePayabilityWithAnyGasToken } from "domain/synthetics/express/useSwitchGasPaymentTokenIfRequired";
import { BatchOrderTxnParams, getBatchTotalPayCollateralAmount } from "sdk/utils/orderTransactions";

const GMX_ACCOUNT_CHECK_TIMEOUT_MS = 10_000;

export function useShouldPreselectGmxAccountCloseDestination({
  isEnabled,
  orderParams,
  walletExpressOrdersParams,
}: {
  isEnabled: boolean;
  orderParams: BatchOrderTxnParams | undefined;
  walletExpressOrdersParams: Pick<ExpressOrdersParamsResult, "expressParams" | "isLoading" | "gasPaymentToken">;
}): { shouldPreselect: boolean; isPending: boolean } {
  const chainId = useSelector(selectChainId);
  const tokensData = useSelector(selectTokensData);
  const unavailableTokenAddresses = useSelector(selectUnavailableGasPaymentTokenAddresses);
  const payAmounts = useMemo(() => (orderParams ? getBatchTotalPayCollateralAmount(orderParams) : {}), [orderParams]);
  const walletExpressParams = walletExpressOrdersParams.expressParams;

  const isWalletShort =
    isEnabled &&
    !walletExpressOrdersParams.isLoading &&
    walletExpressParams !== undefined &&
    // an estimate left from the fee token the wallet just switched away from
    walletExpressParams.gasPaymentParams.gasPaymentTokenAddress ===
      walletExpressOrdersParams.gasPaymentToken?.address &&
    getFeeBalancePayabilityWithAnyGasToken({
      chainId,
      isGmxAccount: false,
      expressParams: walletExpressParams,
      tokensData,
      payAmounts,
      unavailableTokenAddresses,
    }) === "cannot";

  const gmxAccountExpressOrdersParams = useExpressOrdersParams({
    orderParams: isWalletShort ? orderParams : undefined,
    label: "Position Seller GMX Account fee",
    isGmxAccount: true,
    // switching would save the GMX Account fee token before the user picks the GMX Account
    canSwitchGasPaymentToken: false,
  });

  // a failed estimate settles as "cannot", so the wallet error shows instead of an endless loading state
  const gmxAccountPayability =
    isWalletShort && !gmxAccountExpressOrdersParams.isLoading
      ? getFeeBalancePayabilityWithAnyGasToken({
          chainId,
          isGmxAccount: true,
          expressParams: gmxAccountExpressOrdersParams.expressParams,
          tokensData,
          payAmounts,
          unavailableTokenAddresses,
        })
      : "unknown";

  const [isGmxAccountCheckTimedOut, setIsGmxAccountCheckTimedOut] = useState(false);

  useEffect(() => {
    setIsGmxAccountCheckTimedOut(false);
    if (!isWalletShort) return;

    const timeoutId = setTimeout(() => setIsGmxAccountCheckTimedOut(true), GMX_ACCOUNT_CHECK_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, [isWalletShort]);

  return {
    shouldPreselect: gmxAccountPayability === "can",
    // stays pending until the caller switches the destination, so the wallet error doesn't flash for a render
    isPending:
      isWalletShort &&
      (gmxAccountPayability === "can" || (gmxAccountPayability === "unknown" && !isGmxAccountCheckTimedOut)),
  };
}
