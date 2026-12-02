import { getAccount, getChainId, getWalletClient } from "@wagmi/core";

import type { AnyChainId, SettlementChainId } from "config/chains";
import { SELECTED_SETTLEMENT_CHAIN_ID_KEY } from "config/localStorage";
import { isSettlementChain } from "config/multichain";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { switchNetwork, WalletSigner } from "lib/wallets";
import { clientToSigner } from "lib/wallets/useEthersSigner";
import { getWagmiConfig } from "lib/wallets/walletConfig";

export async function wrapChainAction(
  chainId: AnyChainId,
  setSettlementChainId: (chainId: SettlementChainId) => void,
  action: (signer: WalletSigner) => Promise<void>,
  validateBeforeRequest?: () => void
): Promise<void> {
  const config = getWagmiConfig();

  const currentChainId = getChainId(config);
  const rawLocalStorageSettlementChainId = localStorage.getItem(SELECTED_SETTLEMENT_CHAIN_ID_KEY);
  const localStorageSettlementChainId = rawLocalStorageSettlementChainId
    ? parseInt(rawLocalStorageSettlementChainId)
    : undefined;
  const shouldUpdateLocalStorageSettlementChainId =
    isSettlementChain(currentChainId) && localStorageSettlementChainId !== currentChainId;

  if (shouldUpdateLocalStorageSettlementChainId) {
    setSettlementChainId(currentChainId);
  }

  const account = getAccount(config).address;

  if (!account) {
    throw new Error("No account found");
  }

  if (currentChainId === chainId) {
    const currentWalletClient = await getWalletClient(config);
    await currentWalletClient.switchChain({ id: chainId });
    const currentSigner = clientToSigner(currentWalletClient, account, validateBeforeRequest);
    await action(currentSigner);
    return;
  }

  await switchNetwork(chainId, true);

  const walletClient = await getWalletClient(config);
  const signer = clientToSigner(walletClient, account, validateBeforeRequest);

  try {
    await action(signer);
  } finally {
    // A rejected switch back must not turn an already sent transaction into a failure the user would retry
    await switchNetwork(currentChainId, true).catch(reportHandledRejection("wrapChainAction.switchBack"));
  }
}
