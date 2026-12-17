import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHistory, useLocation } from "react-router-dom";

import { isSolanaNetwork } from "config/chains";
import { isDevelopment } from "config/env";
import { DEBUG_WRAPPED_FIXTURE_KEY } from "config/localStorage";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import { useUserReferralCode } from "domain/referrals/hooks";
import { getProtocolReferralCodeType } from "domain/referrals/utils/referralCode";
import { useWrappedDocument } from "domain/wrapped/useWrappedDocument";
import { useWrappedGmxAllTime } from "domain/wrapped/useWrappedGmxAllTime";
import { useWrappedSharerReferralCode } from "domain/wrapped/useWrappedSharerReferralCode";
import { getIsWrappedSharedLink, parseWrappedSharedLink } from "domain/wrapped/wrappedShareLink";
import { getWrappedSlides, WRAPPED_YEAR } from "domain/wrapped/wrappedStory";
import { useChainId } from "lib/chains";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";
import useWallet from "lib/wallets/useWallet";

import { WrappedStory, type WrappedScreen } from "components/Wrapped/WrappedStory";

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
  // a friend's link opens on who shared it; the dare or "See my Wrapped" leaves that page for good
  const sharedLink = useRef(parseWrappedSharedLink(search)).current;
  const [isSharedDismissed, setIsSharedDismissed] = useState(false);
  const [isDareWaitingForWallet, setIsDareWaitingForWallet] = useState(false);

  // dev-only ways to see the story without a trading wallet
  const isFixture = isDevelopment() && Boolean(isFixtureSetting);
  const isSample = !isFixture && isDevelopment() && new URLSearchParams(search).get("sample") === "1";
  const isSolana = isSolanaNetwork(networkId);
  const walletAddress = isSolana ? solanaWallet.address : account;
  const address = isFixture || isSample ? SAMPLE_ADDRESS : walletAddress;
  const isWalletRestoring = !address && (isSolana ? solanaWallet.isRestoring : isWalletInitializing);
  // another wallet gets its own intro and story, not the previous wallet's card and guesses
  const isStarted = address !== undefined && startedAddress === address;

  const { document, error, isLoading, isValidating, mutate } = useWrappedDocument({ address, isSample, isFixture });
  const slides = useMemo(() => (document ? getWrappedSlides(document) : []), [document]);
  const gmxAllTime = useWrappedGmxAllTime();
  const evmAccount = isSolana ? undefined : account;
  // the code attached on-chain, or the stored ?ref= code once its owner is confirmed; Solana has no referral codes
  const { userReferralCodeString, attachedOnChain } = useUserReferralCode(chainId, evmAccount);
  // GMX assigns protocol codes (DIRECT_GMX_DISCOUNT_10): nobody can enter or share one
  const referralCode = getProtocolReferralCodeType(userReferralCodeString) ? undefined : userReferralCodeString;
  const isSharedShown = getIsWrappedSharedLink(sharedLink) && !isSharedDismissed;
  const storedReferralCode = useWrappedSharerReferralCode(chainId, isSharedShown && !isSolana && !evmAccount);
  // a code attached on-chain is the visitor's own, not the sharer's, and stays in use whatever the link brings
  const walletSharerReferralCode = attachedOnChain ? undefined : referralCode;
  const sharerReferralCode = evmAccount ? walletSharerReferralCode : isSolana ? undefined : storedReferralCode;

  useEffect(() => {
    if (isDareWaitingForWallet && address) {
      setIsDareWaitingForWallet(false);
      setIsSharedDismissed(true);
      setStartedAddress(address);
    }
  }, [address, isDareWaitingForWallet]);

  const handleClose = useCallback(() => history.push("/trade"), [history]);
  const handleConnect = useCallback(() => openConnectModal?.(), [openConnectModal]);
  const handleStart = useCallback(() => setStartedAddress(address), [address]);
  const handleDare = useCallback(() => {
    if (address) {
      setIsSharedDismissed(true);
      setStartedAddress(address);
      return;
    }
    setIsDareWaitingForWallet(true);
    openConnectModal?.();
  }, [address, openConnectModal]);
  const handleRetry = useCallback(() => void mutate(), [mutate]);

  let screen: WrappedScreen;
  if (isWalletRestoring) {
    screen = "preparing";
  } else if (isSharedShown) {
    screen = "shared";
  } else if (!address || !isStarted) {
    screen = "intro";
  } else if (error && !isValidating) {
    screen = "error";
  } else if (isLoading || !document || (error && isValidating)) {
    screen = "loading";
  } else if (!document.isTrader || !document.cards || slides.length === 0) {
    screen = "noTrades";
  } else {
    screen = "story";
  }

  return (
    <WrappedStory
      year={document?.year ?? WRAPPED_YEAR}
      screen={screen}
      address={address}
      document={document}
      slides={slides}
      evmAccount={evmAccount}
      referralCode={referralCode}
      sharerReferralCode={sharerReferralCode}
      sharedLink={sharedLink}
      gmxAllTime={gmxAllTime}
      onStart={handleStart}
      onConnect={handleConnect}
      onDare={handleDare}
      onRetry={handleRetry}
      onClose={handleClose}
      onStartTrading={handleClose}
    />
  );
}
