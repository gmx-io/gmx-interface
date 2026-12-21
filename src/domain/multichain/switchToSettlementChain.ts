import type { ContractsChainId } from "config/chains";
import { SMART_WALLET_CHAIN_UNAVAILABLE_ERROR } from "lib/errors/customErrors";
import { helperToast } from "lib/helperToast";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { switchNetwork } from "lib/wallets";

import { getSmartWalletChainUnavailableToastContent } from "components/Errors/errorToasts";

export function switchToSettlementChain(chainId: ContractsChainId, metricName: string) {
  switchNetwork(chainId, true, { fallbackToAppSelectionOnError: true }).catch((error) => {
    if (error?.message === SMART_WALLET_CHAIN_UNAVAILABLE_ERROR) {
      helperToast.error(getSmartWalletChainUnavailableToastContent(chainId));
      return;
    }

    reportHandledRejection(metricName)(error);
  });
}
