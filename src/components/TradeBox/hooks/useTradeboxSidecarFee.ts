import { useCallback } from "react";

import { getNetworkFeatures } from "config/features";
import { useTokensData } from "context/SyntheticsStateContext/hooks/globalsHooks";
import { selectGasLimits, selectGasPrice } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectOrderChangeApplyFee } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { estimateExecuteDecreaseOrderGasLimit, estimateOrderOraclePriceCount } from "domain/synthetics/fees";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { useChainId } from "lib/chains";
import { getExecutionFee } from "sdk/utils/fees/executionFee";
import { isDelayedOrderType } from "sdk/utils/orderChanges/utils";

export function useTradeboxSidecarFee() {
  const { chainId, networkId } = useChainId();
  const { networkFeeEstimate } = getNetworkFeatures(networkId);
  const tokensData = useTokensData();
  const gasLimits = useSelector(selectGasLimits);
  const gasPrice = useSelector(selectGasPrice);
  const orderChangeApplyFee = useSelector(selectOrderChangeApplyFee);

  return useCallback(
    (entry: SidecarOrderEntry) => {
      if (!networkFeeEstimate || !gasLimits || !tokensData || gasPrice === undefined) return undefined;
      const gasLimit = estimateExecuteDecreaseOrderGasLimit(gasLimits, {
        swapsCount: 0,
        decreaseSwapType: entry.decreaseAmounts?.decreaseSwapType,
      });
      const fee = getExecutionFee(chainId, gasLimits, tokensData, gasLimit, gasPrice, estimateOrderOraclePriceCount(0));
      if (!fee) return undefined;
      const secured = entry.order?.executionFee ?? 0n;
      const required =
        fee.feeTokenAmount +
        (entry.order && isDelayedOrderType(entry.order.orderType) ? orderChangeApplyFee ?? 0n : 0n);
      return { amount: required > secured ? required - secured : 0n, gasLimit: fee.gasLimit };
    },
    [chainId, networkFeeEstimate, gasLimits, gasPrice, tokensData, orderChangeApplyFee]
  );
}
