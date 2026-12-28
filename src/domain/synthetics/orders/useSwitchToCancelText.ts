import { t } from "@lingui/macro";

import { getChainName } from "config/chains";
import { selectIsSwitchToSettlementChainRequired } from "context/SyntheticsStateContext/selectors/expressSelectors";
import { selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";

/** Set when a cancel button switches the network instead of cancelling (see useSendCancelOrdersTxn) */
export function useSwitchToCancelText(): string | undefined {
  const chainId = useSelector(selectChainId);
  const isSwitchToSettlementChainRequired = useSelector(selectIsSwitchToSettlementChainRequired);

  return isSwitchToSettlementChainRequired ? t`Switch to ${getChainName(chainId)} to cancel` : undefined;
}
