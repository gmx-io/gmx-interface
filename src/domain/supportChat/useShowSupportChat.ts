import { useEffect, useRef } from "react";
import { useSessionStorage } from "react-use";
import { useAccount } from "wagmi";

import { isSolanaNetwork } from "config/chains";
import { SUPPORT_CHAT_LAST_CONNECTED_STATE_KEY } from "config/localStorage";
import { useChainId } from "lib/chains";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import useSearchParams from "lib/useSearchParams";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";

import { SUPPORT_CHAT_OPENED_WITHOUT_WALLET_SESSION_KEY } from "./constants";

export function useShowSupportChat() {
  const { networkId } = useChainId();
  const isSolana = isSolanaNetwork(networkId);

  const { isConnected: isEvmConnected } = useAccount();
  const isEvmWalletInitializing = useIsWalletInitializing();
  const solanaSession = useSolanaWalletSession();

  // The wallet state of the selected network decides: a Solana-only session has no wagmi account.
  const isConnected = isSolana ? Boolean(solanaSession.address) : isEvmConnected;
  const isWalletInitializing = isSolana ? solanaSession.isRestoring : isEvmWalletInitializing;

  const [lastConnectedState, setLastConnectedState] = useLocalStorageSerializeKey<boolean>(
    SUPPORT_CHAT_LAST_CONNECTED_STATE_KEY,
    false
  );

  const { openChat } = useSearchParams<{ openChat?: string }>();
  const shouldOpenChatOnBoot = useRef(Boolean(openChat)).current;
  const [wasOpenedWithoutWallet, setWasOpenedWithoutWallet] = useSessionStorage<boolean>(
    SUPPORT_CHAT_OPENED_WITHOUT_WALLET_SESSION_KEY,
    shouldOpenChatOnBoot
  );

  const showWhileConnecting = isSolana ? solanaSession.isRestoring : isEvmWalletInitializing && lastConnectedState;

  const shouldShowSupportChat = isConnected || showWhileConnecting || wasOpenedWithoutWallet;

  useEffect(() => {
    if (shouldOpenChatOnBoot) {
      setWasOpenedWithoutWallet(true);
    }
  }, [shouldOpenChatOnBoot, setWasOpenedWithoutWallet]);

  useEffect(() => {
    if (isConnected) {
      setWasOpenedWithoutWallet(false);
    }
  }, [isConnected, setWasOpenedWithoutWallet]);

  useEffect(() => {
    if (!isWalletInitializing) {
      setLastConnectedState(isConnected);
    }
  }, [isWalletInitializing, isConnected, setLastConnectedState]);

  return {
    shouldShowSupportChat,
    shouldOpenChatOnBoot,
    isSolana,
  };
}
