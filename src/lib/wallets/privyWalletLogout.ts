import { getAccount } from "@wagmi/core";

import { solanaActiveSession } from "lib/wallets/activeSolanaSession";
import { getEvmWalletSelection } from "lib/wallets/evmWalletSelection";
import { getRememberedSolanaWallet, type SolanaWalletSelection } from "lib/wallets/solanaWalletSession";
import { getWagmiConfig } from "lib/wallets/walletConfig";

let pendingLogout: Promise<void> | undefined;

export function getPendingPrivyWalletLogout() {
  return pendingLogout;
}

function isPrivyEvmConnector(connectorId: string | undefined) {
  return connectorId === "io.privy.wallet" || connectorId?.startsWith("io.privy.wallet.");
}

function isCurrentUserEmbeddedEvmSelection(userId: string | undefined) {
  const evmSelection = getEvmWalletSelection();
  if (!evmSelection) return false;
  if (evmSelection.userId) return evmSelection.userId === userId;
  return isPrivyEvmConnector(evmSelection.connectorId);
}

function isCurrentUserEmbeddedSolanaSelection(
  selection: SolanaWalletSelection | undefined,
  userId: string | undefined
) {
  return selection?.kind === "embedded" && Boolean(selection.userId) && selection.userId === userId;
}

export function logoutPrivyIfNoEmbeddedWallets(logout: () => Promise<void>, userId?: string) {
  const { connector } = getAccount(getWagmiConfig());
  if (
    isCurrentUserEmbeddedEvmSelection(userId) ||
    isPrivyEvmConnector(connector?.id) ||
    isCurrentUserEmbeddedSolanaSelection(getRememberedSolanaWallet().selection, userId) ||
    isCurrentUserEmbeddedSolanaSelection(solanaActiveSession.getConnectedSelection(), userId)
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
