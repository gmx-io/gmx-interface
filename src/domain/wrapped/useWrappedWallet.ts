import { useLocation } from "react-router-dom";

import { isSolanaNetwork } from "config/chains";
import { isDevelopment } from "config/env";
import { DEBUG_WRAPPED_FIXTURE_KEY } from "config/localStorage";
import { useChainId } from "lib/chains";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";
import useWallet from "lib/wallets/useWallet";

const SAMPLE_ADDRESS = "0x0000000000000000000000000000000000000001";

/** Whose Wrapped this visitor gets: the wallet of the selected network, or a made-up one on dev hosts */
export function useWrappedWallet() {
  const { search } = useLocation();
  const { networkId } = useChainId();
  const { account } = useWallet();
  const solanaWallet = useSolanaWalletSession();
  const isWalletInitializing = useIsWalletInitializing();
  const [isFixtureSetting] = useLocalStorageSerializeKey(DEBUG_WRAPPED_FIXTURE_KEY, false);

  // dev-only ways to see the story without a trading wallet
  const isFixture = isDevelopment() && Boolean(isFixtureSetting);
  const isSample = !isFixture && isDevelopment() && new URLSearchParams(search).get("sample") === "1";
  const isSolana = isSolanaNetwork(networkId);
  const walletAddress = isSolana ? solanaWallet.address : account;
  const address = isFixture || isSample ? SAMPLE_ADDRESS : walletAddress;
  const isWalletRestoring = !address && (isSolana ? solanaWallet.isRestoring : isWalletInitializing);

  return { address, evmAccount: isSolana ? undefined : account, isSolana, isWalletRestoring, isFixture, isSample };
}
