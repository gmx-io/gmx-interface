import { useMemo } from "react";

import { selectTradeboxIsTPSLEnabled } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { useSidecarOrders } from "domain/synthetics/sidecarOrders/useSidecarOrders";
import { EMPTY_ARRAY } from "lib/objects";

export type TradeboxSidecars = {
  entries: readonly SidecarOrderEntry[];
  isEnabled: boolean;
  hasError: boolean;
  exceedsPosition: boolean;
};

// Reserve, validation and submission must observe the same edits and group errors.
export function useTradeboxSidecars(): TradeboxSidecars {
  const isEnabled = useSelector(selectTradeboxIsTPSLEnabled);
  const { stopLoss, takeProfit } = useSidecarOrders();
  return useMemo(
    () => ({
      entries: isEnabled ? [...stopLoss.entries, ...takeProfit.entries] : EMPTY_ARRAY,
      isEnabled,
      hasError: Boolean(stopLoss.error || takeProfit.error),
      exceedsPosition: Boolean(stopLoss.error?.percentage || takeProfit.error?.percentage),
    }),
    [isEnabled, stopLoss, takeProfit]
  );
}
