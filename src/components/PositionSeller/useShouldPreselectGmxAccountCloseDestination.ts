import { selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getFeeBalancePayability } from "domain/synthetics/express/feeBalance";
import { ExpressOrdersParamsResult, useExpressOrdersParams } from "domain/synthetics/express/useRelayerFeeHandler";
import type { BatchOrderTxnParams } from "sdk/utils/orderTransactions";

export function useShouldPreselectGmxAccountCloseDestination({
  isEnabled,
  orderParams,
  walletExpressOrdersParams,
}: {
  isEnabled: boolean;
  orderParams: BatchOrderTxnParams | undefined;
  walletExpressOrdersParams: Pick<ExpressOrdersParamsResult, "expressParams" | "isLoading">;
}): { shouldPreselect: boolean; isPending: boolean } {
  const tokensData = useSelector(selectTokensData);
  const walletExpressParams = walletExpressOrdersParams.expressParams;

  const isWalletShort =
    isEnabled &&
    !walletExpressOrdersParams.isLoading &&
    // a wallet that only lacks a gas token approval can still pay
    walletExpressParams?.gasPaymentValidations.isOutGasTokenBalance !== false &&
    getFeeBalancePayability({ isGmxAccount: false, expressParams: walletExpressParams, tokensData }) === "cannot";

  const gmxAccountExpressOrdersParams = useExpressOrdersParams({
    orderParams: isWalletShort ? orderParams : undefined,
    label: "Position Seller GMX Account fee",
    isGmxAccount: true,
    canSwitchGasPaymentToken: false,
  });

  // a failed estimate settles as "cannot", so the wallet error shows instead of an endless loading state
  const gmxAccountPayability =
    isWalletShort && !gmxAccountExpressOrdersParams.isLoading
      ? getFeeBalancePayability({
          isGmxAccount: true,
          expressParams: gmxAccountExpressOrdersParams.expressParams,
          tokensData,
        })
      : "unknown";

  return {
    shouldPreselect: gmxAccountPayability === "can",
    // stays pending until the caller switches the destination, so the wallet error doesn't flash for a render
    isPending: isWalletShort && gmxAccountPayability !== "cannot",
  };
}
