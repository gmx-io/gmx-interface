import { getAccount } from "@wagmi/core";

import { solanaActiveSession } from "lib/wallets/activeSolanaSession";
import { getEvmWalletSelection } from "lib/wallets/evmWalletSelection";
import { getRememberedSolanaWallet } from "lib/wallets/solanaWalletSession";
import { getWagmiConfig } from "lib/wallets/walletConfig";

let pendingLogout: Promise<void> | undefined;

export function getPendingPrivyWalletLogout() {
  return pendingLogout;
}

function isPrivyEvmConnector(connectorId: string | undefined) {
  return connectorId === "io.privy.wallet" || connectorId?.startsWith("io.privy.wallet.");
}

export function logoutPrivyIfNoEmbeddedWallets(logout: () => Promise<void>) {
  const evmSelection = getEvmWalletSelection();
  const { connector } = getAccount(getWagmiConfig());
  if (
    (evmSelection && (evmSelection.userId || isPrivyEvmConnector(evmSelection.connectorId))) ||
    isPrivyEvmConnector(connector?.id) ||
    getRememberedSolanaWallet().selection?.kind === "embedded" ||
    solanaActiveSession.getConnectedSelection()?.kind === "embedded"
  ) {
    return;
  }

  if (!pendingLogout) {
    pendingLogout = Promise.resolve()
      .then(logout)
      .finally(() => {
        pendingLogout = undefined;
      });
  }
  return pendingLogout;
}
