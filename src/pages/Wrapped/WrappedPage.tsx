import { useCallback, useMemo, useState } from "react";
import { useHistory, useLocation } from "react-router-dom";

import { isSolanaNetwork } from "config/chains";
import { isDevelopment } from "config/env";
import { DEBUG_WRAPPED_FIXTURE_KEY } from "config/localStorage";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import { useUserReferralCode } from "domain/referrals/hooks";
import { useWrappedDocument } from "domain/wrapped/useWrappedDocument";
import { getWrappedSlides, WRAPPED_YEAR } from "domain/wrapped/wrappedStory";
import { useChainId } from "lib/chains";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";
import useWallet from "lib/wallets/useWallet";

import {
  WrappedErrorScreen,
  WrappedIntroScreen,
  WrappedLoadingScreen,
  WrappedNoTradesScreen,
} from "components/Wrapped/WrappedScreens";
import { WrappedStory } from "components/Wrapped/WrappedStory";

const SAMPLE_ADDRESS = "0x0000000000000000000000000000000000000001";

export function WrappedPage() {
  const history = useHistory();
  const { search } = useLocation();
  const { chainId, networkId } = useChainId();
  const { account } = useWallet();
  const solanaWallet = useSolanaWalletSession();
  const isWalletInitializing = useIsWalletInitializing();
  const { openConnectModal } = useConnectModal();
  const [startedAddress, setStartedAddress] = useState<string>();
  const [isFixtureSetting] = useLocalStorageSerializeKey(DEBUG_WRAPPED_FIXTURE_KEY, false);

  // dev-only ways to see the story without a trading wallet
  const isFixture = isDevelopment() && Boolean(isFixtureSetting);
  const isSample = !isFixture && isDevelopment() && new URLSearchParams(search).get("sample") === "1";
  const isSolana = isSolanaNetwork(networkId);
  const walletAddress = isSolana ? solanaWallet.address : account;
  const address = isFixture || isSample ? SAMPLE_ADDRESS : walletAddress;
  const isWalletRestoring = !address && (isSolana ? solanaWallet.isRestoring : isWalletInitializing);
  // another wallet gets its own intro and story, not the previous wallet's slide and guesses
  const isStarted = address !== undefined && startedAddress === address;

  const { document, error, isLoading, isValidating, mutate } = useWrappedDocument({ address, isSample, isFixture });
  const slides = useMemo(() => (document?.cards ? getWrappedSlides(document.cards) : []), [document]);
  const evmAccount = isSolana ? undefined : account;
  // the code attached on-chain, or the stored ?ref= code once its owner is confirmed; Solana has no referral codes
  const { userReferralCodeString: referralCode } = useUserReferralCode(chainId, evmAccount);

  const handleClose = useCallback(() => history.push("/trade"), [history]);
  const handleConnect = useCallback(() => openConnectModal?.(), [openConnectModal]);

  if (isWalletRestoring) {
    return <WrappedLoadingScreen year={WRAPPED_YEAR} onClose={handleClose} />;
  }

  if (!address || !isStarted) {
    return (
      <WrappedIntroScreen
        year={WRAPPED_YEAR}
        address={address}
        onStart={() => setStartedAddress(address)}
        onConnect={handleConnect}
        onClose={handleClose}
      />
    );
  }

  if (error) {
    return (
      <WrappedErrorScreen
        year={WRAPPED_YEAR}
        isRetrying={isValidating}
        onRetry={() => mutate()}
        onClose={handleClose}
      />
    );
  }

  if (isLoading || !document) {
    return <WrappedLoadingScreen year={WRAPPED_YEAR} onClose={handleClose} />;
  }

  if (!document.isTrader || !document.cards || slides.length === 0) {
    return (
      <WrappedNoTradesScreen
        year={document.year}
        address={address}
        referralCode={referralCode}
        onStartTrading={handleClose}
        onClose={handleClose}
      />
    );
  }

  return (
    <WrappedStory
      key={document.address}
      document={document}
      cards={document.cards}
      account={evmAccount}
      onClose={handleClose}
    />
  );
}
