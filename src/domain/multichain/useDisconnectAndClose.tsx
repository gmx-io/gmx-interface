import { usePrivy, useWallets } from "@privy-io/react-auth";
import { useCallback } from "react";
import { useDisconnect } from "wagmi";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { SHOULD_EAGER_CONNECT_LOCALSTORAGE_KEY, CURRENT_PROVIDER_LOCALSTORAGE_KEY } from "config/localStorage";
import { useGmxAccountModalOpen } from "context/GmxAccountContext/hooks";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { metrics } from "lib/metrics";
import { userAnalytics } from "lib/userAnalytics";
import { DisconnectWalletEvent } from "lib/userAnalytics/types";
import { saveEvmWalletSelection } from "lib/wallets/evmWalletSelection";
import { disconnectPrivyWalletsFromWagmi } from "lib/wallets/privyWagmi";
import { logoutPrivyIfNoEmbeddedWallets } from "lib/wallets/privyWalletLogout";

export function useDisconnectAndClose() {
  const { setIsSettingsVisible } = useSettings();
  const [, setIsVisible] = useGmxAccountModalOpen();
  const { authenticated, user, logout } = usePrivy();
  const { wallets } = useWallets();
  const { disconnectAsync } = useDisconnect();

  const handleDisconnect = useCallback(async () => {
    userAnalytics.pushEvent<DisconnectWalletEvent>({
      event: "ConnectWalletAction",
      data: {
        action: "Disconnect",
      },
    });

    localStorage.removeItem(SHOULD_EAGER_CONNECT_LOCALSTORAGE_KEY);
    localStorage.removeItem(CURRENT_PROVIDER_LOCALSTORAGE_KEY);

    try {
      if (getIsSolanaNetworkEnabled()) {
        saveEvmWalletSelection(false);
        if (authenticated || user) {
          await logoutPrivyIfNoEmbeddedWallets(logout, user?.id)?.catch((error) => {
            metrics.pushError(error, "disconnectWallet.logout");
          });
        }
        return;
      }

      // Mark Privy-backed wagmi connectors disconnected before and after provider disconnects:
      // injected wallets can mutate wagmi storage while their disconnect handlers run.
      await disconnectPrivyWalletsFromWagmi(wallets);

      await Promise.allSettled([
        disconnectAsync(),
        ...wallets.map((wallet) => Promise.resolve().then(() => wallet.disconnect())),
      ]);
      await disconnectPrivyWalletsFromWagmi(wallets);
      await Promise.allSettled([logout()]);
    } finally {
      setIsVisible(false);
      setIsSettingsVisible(false);
    }
  }, [authenticated, disconnectAsync, logout, setIsVisible, setIsSettingsVisible, user, wallets]);

  return handleDisconnect;
}
