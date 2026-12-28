import { getIsExpressAvailable } from "domain/synthetics/uiFlags/uiFlags";
import { useUiFlagsRequest } from "domain/synthetics/uiFlags/useUiFlagsRequest";

/** For views outside SyntheticsStateContext; inside it use selectIsGmxAccountTradingPaused */
export function useIsGmxAccountTradingPaused(): boolean {
  const { uiFlags } = useUiFlagsRequest();

  return !getIsExpressAvailable(uiFlags);
}
