import { update } from "@intercom/messenger-js-sdk";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { getChainName, SOLANA_NETWORK_ID } from "config/chains";
import { getSolanaSupportChatAttributes } from "domain/supportChat/getSolanaSupportChatAttributes";
import { useShowSupportChat } from "domain/supportChat/useShowSupportChat";
import { useSolanaAccountVolumeStats } from "domain/supportChat/useSolanaAccountVolumeStats";
import { getIntercomBootId, subscribeIntercomBoot } from "domain/supportChat/useSupportChat";
import { tradingErrorTracker } from "lib/tradingErrorTracker";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { useGmsolWalletAssets } from "./useGmsolWalletAssets";

const CLEARED_SOLANA_ATTRIBUTES = getSolanaSupportChatAttributes({
  totalVolume: undefined,
  last30DaysVolume: undefined,
  walletPortfolioUsd: undefined,
});

// Which inputs the last update carried, e.g. "1:0:1". A resend happens only when this changes, never on a value change.
type SentAttributes = { account: string | undefined; bootId: number; availability: string };

let nextVolumeSessionId = 0;

/**
 * Volume and wallet portfolio attributes on Solana. Mounted on Solana only. There is no GMX Account dimension.
 * A new boot or account first overwrites the shared contact with the inputs known so far (null for the rest), so no
 * other wallet's or network's value is shown while this wallet's metrics load. Each input is sent as it becomes
 * available. The inputs are read only until all of them are known, so nothing polls for the rest of the session.
 */
export default function SupportChatSolanaAttributes() {
  const { shouldShowSupportChat } = useShowSupportChat();
  const { address, walletId } = useSolanaWalletSession();
  const intercomBootId = useSyncExternalStore(subscribeIntercomBoot, getIntercomBootId);
  const sent = useRef<SentAttributes | undefined>(undefined);
  const [completedSessionId, setCompletedSessionId] = useState<number | undefined>(undefined);

  const sendKey =
    shouldShowSupportChat && address && intercomBootId !== undefined ? `${intercomBootId}:${address}` : undefined;
  const lastSendKey = useRef<string | undefined>(undefined);
  const volumeSessionId = useRef<number | undefined>(undefined);
  if (sendKey !== lastSendKey.current) {
    lastSendKey.current = sendKey;
    // A new session also when an account comes back in the same boot: the contact was cleared in between.
    volumeSessionId.current = sendKey === undefined ? undefined : ++nextVolumeSessionId;
  }

  const sessionId = volumeSessionId.current;
  const isReading = sessionId !== undefined && sessionId !== completedSessionId;

  const { data: volumeStats } = useSolanaAccountVolumeStats(address, {
    enabled: isReading,
    sessionKey: sessionId,
  });
  const { totalUsd, isLoading: isWalletAssetsLoading } = useGmsolWalletAssets(isReading ? address : undefined);

  const walletPortfolioUsd = isWalletAssetsLoading ? undefined : totalUsd;
  const isComplete = volumeStats !== undefined && walletPortfolioUsd !== undefined;
  const totalVolume = volumeStats?.totalVolume;
  const last30DaysVolume = volumeStats?.last30DaysVolume;

  useEffect(() => {
    const bootId = getIntercomBootId();
    if (!shouldShowSupportChat || bootId === undefined) {
      sent.current = undefined;
      return;
    }

    const previous = sent.current;
    if (!address) {
      if (previous?.bootId === bootId && previous.account === undefined) {
        return;
      }

      update(CLEARED_SOLANA_ATTRIBUTES);
      sent.current = { account: undefined, bootId, availability: "" };
      return;
    }

    if (!isReading) {
      return;
    }

    const availability = [totalVolume, last30DaysVolume, walletPortfolioUsd]
      .map((value) => (value === undefined ? 0 : 1))
      .join(":");
    if (previous?.bootId !== bootId || previous.account !== address || previous.availability !== availability) {
      sent.current = { account: address, bootId, availability };
      update(getSolanaSupportChatAttributes({ totalVolume, last30DaysVolume, walletPortfolioUsd }));
    }

    if (isComplete) {
      setCompletedSessionId(sessionId);
    }
  }, [
    shouldShowSupportChat,
    address,
    intercomBootId,
    isReading,
    isComplete,
    sessionId,
    totalVolume,
    last30DaysVolume,
    walletPortfolioUsd,
  ]);

  useEffect(() => {
    tradingErrorTracker.setSupportChatContext({
      walletAddress: address,
      walletProvider: walletId,
      network: getChainName(SOLANA_NETWORK_ID),
    });
  }, [address, walletId]);

  return null;
}
