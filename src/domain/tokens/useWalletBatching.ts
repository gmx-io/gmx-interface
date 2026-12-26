import { useSyncExternalStore } from "react";
import { useAccount } from "wagmi";

import { getIsWalletBatchingSupported } from "config/features";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { getIsWalletBatchingEnabled } from "domain/synthetics/uiFlags/uiFlags";
import { useUiFlagsRequest } from "domain/synthetics/uiFlags/useUiFlagsRequest";
import { getIsLocalStoragePersistent } from "lib/localStorage/pinLocalStorage";
import { useWalletChainCapabilities } from "lib/wallets/useWalletChainCapabilities";
import {
  getIsWalletBatchingDisabledForSession,
  getWalletBatchingSessionKey,
  subscribeToWalletBatchingSession,
} from "lib/wallets/walletBatchingSession";

/** Whether the wallet can send the approvals and the action in one atomic confirmation (EIP-5792) */
export function useWalletBatching({ chainId, enabled }: { chainId: number | undefined; enabled: boolean }) {
  const { connector, address } = useAccount();
  const { uiFlags } = useUiFlagsRequest();
  const { isWalletBatchingQaOverrideEnabled } = useSettings();
  const isEnabled =
    enabled &&
    chainId !== undefined &&
    getIsWalletBatchingSupported(chainId) &&
    // The record of a pending batch, which stops a second send, has to outlive a reload
    getIsLocalStoragePersistent() &&
    (isWalletBatchingQaOverrideEnabled || getIsWalletBatchingEnabled(uiFlags));

  const atomicStatus = useWalletChainCapabilities({ chainId, enabled: isEnabled })?.atomicStatus;

  const sessionKey =
    connector && address && chainId !== undefined
      ? getWalletBatchingSessionKey({ connectorUid: connector.uid, account: address, chainId })
      : undefined;
  const isSessionDisabled = useSyncExternalStore(subscribeToWalletBatchingSession, () =>
    sessionKey !== undefined ? getIsWalletBatchingDisabledForSession(sessionKey) : false
  );

  // `ready`: the wallet offers a one-time smart account upgrade before the first batch
  const isAvailable = isEnabled && !isSessionDisabled && (atomicStatus === "supported" || atomicStatus === "ready");

  return { isAvailable, atomicStatus };
}
