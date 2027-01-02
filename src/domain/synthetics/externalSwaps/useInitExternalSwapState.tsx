import { useState } from "react";
import useSWR from "swr";
import { useAccount } from "wagmi";

import { isSolanaNetwork } from "config/chains";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useChainId } from "lib/chains";
import { canUseExternalOrderSwapSigner } from "lib/wallets/walletType";

import { ExternalSwapRequestResult, ExternalSwapState, ReceiveRecoveryBudget } from "./types";

export function useInitExternalSwapState(isTradePage = true): ExternalSwapState {
  const { address, connector } = useAccount();
  const { chainId, networkId, srcChainId } = useChainId();
  const { expressOrdersEnabled, externalSwapsEnabled } = useSettings();
  const { data: isSignerEligible, isLoading } = useSWR(
    isTradePage && !isSolanaNetwork(networkId) && expressOrdersEnabled && externalSwapsEnabled && address
      ? ([address, chainId, srcChainId, connector?.uid, "externalOrderSwapSignerEligibility"] as const)
      : null,
    ([account, settlementChain, sourceChain]) => canUseExternalOrderSwapSigner(account, settlementChain, sourceChain)
  );
  const [requestResult, setRequestResult] = useState<ExternalSwapRequestResult>();
  const [shouldFallbackToInternalSwap, setShouldFallbackToInternalSwap] = useState(false);
  const [shouldForceExternalSwap, setShouldForceExternalSwap] = useState(false);
  const [receiveRecoveryBudget, setReceiveRecoveryBudget] = useState<ReceiveRecoveryBudget>();

  return {
    receiveRecoveryBudget,
    setReceiveRecoveryBudget,
    isExpressOrderSignerEligible: isSignerEligible,
    isExpressOrderSignerTypeLoading: isLoading,
    requestResult,
    shouldFallbackToInternalSwap,
    shouldForceExternalSwap,
    setRequestResult,
    setShouldFallbackToInternalSwap,
    setShouldForceExternalSwap,
  };
}
