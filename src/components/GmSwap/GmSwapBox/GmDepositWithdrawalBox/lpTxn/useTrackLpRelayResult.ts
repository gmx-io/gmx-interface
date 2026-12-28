import { useCallback } from "react";

import type { ContractsChainId } from "config/chains";
import { removePendingExpressTxnDebits } from "context/SyntheticsEvents/utils";
import { selectGmxAccountExpressFeeTokenAddress } from "context/SyntheticsStateContext/selectors/expressSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useTokensBalancesUpdates } from "context/TokensBalancesContext/TokensBalancesContextProvider";
import { toastCustomOrStargateError } from "domain/multichain/toastCustomOrStargateError";
import type { TransferRequests } from "domain/multichain/types";
import { RelayOutcomeUnknownError, waitForRelayTxnSuccess } from "domain/multichain/waitForRelayTxn";
import { type OrderMetricId, sendTxnErrorMetric } from "lib/metrics";
import type { ExpressTxnResult } from "lib/transactions";
import { sendUserAnalyticsOrderResultEvent } from "lib/userAnalytics";

/**
 * The form is done once the relay accepts a GMX Account buy or sell, so a later refusal is reported from here.
 * The returned promise is for the status notification, which shows an unknown outcome.
 */
export function useTrackLpRelayResult() {
  const { setOptimisticTokensBalancesUpdates } = useTokensBalancesUpdates();
  const gasPaymentTokenAddress = useSelector(selectGmxAccountExpressFeeTokenAddress);

  return useCallback(
    ({
      chainId,
      txn,
      transferRequests,
      isDeposit,
      metricId,
      requestId,
    }: {
      chainId: ContractsChainId;
      txn: ExpressTxnResult;
      transferRequests: TransferRequests;
      isDeposit: boolean;
      metricId: OrderMetricId;
      requestId: string;
    }): Promise<void> => {
      const relayResult = waitForRelayTxnSuccess(txn);

      relayResult.catch((error) => {
        if (error instanceof RelayOutcomeUnknownError) {
          sendTxnErrorMetric(metricId, error, "unknown");
          return;
        }

        const payAmounts = Object.fromEntries(
          transferRequests.tokens.map((token, i) => [token, transferRequests.amounts[i]])
        );
        setOptimisticTokensBalancesUpdates((old) =>
          removePendingExpressTxnDebits(old, { isGmxAccount: true, payAmounts })
        );

        toastCustomOrStargateError(chainId, error, {
          actionName: isDeposit ? "GM Deposit" : "GM Withdrawal",
          requestId,
          metricId,
          isLpWithdrawal: !isDeposit,
          expressTxn: { gasPaymentTokenAddress, isGmxAccount: true },
        });
        sendTxnErrorMetric(metricId, error, "relayer");

        if (isDeposit) {
          sendUserAnalyticsOrderResultEvent(chainId, metricId, false, error);
        }
      });

      return relayResult;
    },
    [gasPaymentTokenAddress, setOptimisticTokensBalancesUpdates]
  );
}
