import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHistory, useLocation } from "react-router-dom";

import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import { useUserReferralCode } from "domain/referrals/hooks";
import { getProtocolReferralCodeType } from "domain/referrals/utils/referralCode";
import { useWrappedDocument } from "domain/wrapped/useWrappedDocument";
import { useWrappedGmxAllTime } from "domain/wrapped/useWrappedGmxAllTime";
import { useWrappedSharerReferralCode } from "domain/wrapped/useWrappedSharerReferralCode";
import { useWrappedWallet } from "domain/wrapped/useWrappedWallet";
import { getIsWrappedSharedLink, parseWrappedSharedLink } from "domain/wrapped/wrappedShareLink";
import { getHasWrappedCards, getWrappedSlides, WRAPPED_YEAR } from "domain/wrapped/wrappedStory";
import { useChainId } from "lib/chains";

import { WrappedStory, type WrappedScreen } from "components/Wrapped/WrappedStory";

export function WrappedPage() {
  const history = useHistory();
  const { search } = useLocation();
  const { chainId } = useChainId();
  const { openConnectModal } = useConnectModal();
  const [startedAddress, setStartedAddress] = useState<string>();
  // a friend's link opens on who shared it; the dare or "See my Wrapped" leaves that page for good
  const sharedLink = useRef(parseWrappedSharedLink(search)).current;
  const [isSharedDismissed, setIsSharedDismissed] = useState(false);
  const [isDareWaitingForWallet, setIsDareWaitingForWallet] = useState(false);

  const { address, evmAccount, isSolana, isWalletRestoring, isFixture, isSample } = useWrappedWallet();
  // another wallet gets its own intro and story, not the previous wallet's card and guesses
  const isStarted = address !== undefined && startedAddress === address;

  const { document, error, isLoading, isValidating, mutate } = useWrappedDocument({ address, isSample, isFixture });
  const slides = useMemo(() => (document ? getWrappedSlides(document) : []), [document]);
  const gmxAllTime = useWrappedGmxAllTime();
  // the code attached on-chain, or the stored ?ref= code once its owner is confirmed; Solana has no referral codes
  const { userReferralCodeString, attachedOnChain } = useUserReferralCode(chainId, evmAccount);
  // GMX assigns protocol codes (DIRECT_GMX_DISCOUNT_10): nobody can enter or share one
  const referralCode = getProtocolReferralCodeType(userReferralCodeString) ? undefined : userReferralCodeString;
  const isSharedShown = getIsWrappedSharedLink(sharedLink) && !isSharedDismissed;
  const storedReferralCode = useWrappedSharerReferralCode(chainId, isSharedShown && !isSolana && !evmAccount);
  // a code attached on-chain is the visitor's own, not the sharer's, and stays in use whatever the link brings
  const walletSharerReferralCode = attachedOnChain ? undefined : referralCode;
  const sharerReferralCode = evmAccount ? walletSharerReferralCode : isSolana ? undefined : storedReferralCode;

  const handleStart = useCallback(() => {
    setStartedAddress(address);
    // the menu item's check may have failed long before the story is opened
    if (error) void mutate();
  }, [address, error, mutate]);

  useEffect(() => {
    if (isDareWaitingForWallet && address) {
      setIsDareWaitingForWallet(false);
      setIsSharedDismissed(true);
      handleStart();
    }
  }, [address, handleStart, isDareWaitingForWallet]);

  const handleClose = useCallback(() => history.push("/trade"), [history]);
  const handleConnect = useCallback(() => openConnectModal?.(), [openConnectModal]);
  const handleDare = useCallback(() => {
    if (address) {
      setIsSharedDismissed(true);
      handleStart();
      return;
    }
    setIsDareWaitingForWallet(true);
    openConnectModal?.();
  }, [address, handleStart, openConnectModal]);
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
  } else if (!getHasWrappedCards(document)) {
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
