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

type SentAttributes = { account: string | undefined; bootId: number; isComplete: boolean };

let nextVolumeSessionId = 0;

/**
 * Volume and wallet portfolio attributes on Solana. Mounted on Solana only. There is no GMX Account dimension.
 * Sent once per boot and account like on EVM, plus one resend if an input that was unavailable at the first send
 * becomes available. The inputs are read only until that complete send, so nothing polls for the rest of the session.
 */
export default function SupportChatSolanaAttributes() {
  const { shouldShowSupportChat } = useShowSupportChat();
  const { address, walletId } = useSolanaWalletSession();
  const intercomBootId = useSyncExternalStore(subscribeIntercomBoot, getIntercomBootId);
  const sent = useRef<SentAttributes | undefined>(undefined);
  const [completedKey, setCompletedKey] = useState<string | undefined>(undefined);

  const sendKey =
    shouldShowSupportChat && address && intercomBootId !== undefined ? `${intercomBootId}:${address}` : undefined;
  const lastSendKey = useRef<string | undefined>(undefined);
  const volumeSessionId = useRef<number | undefined>(undefined);
  if (sendKey !== lastSendKey.current) {
    lastSendKey.current = sendKey;
    volumeSessionId.current = sendKey === undefined ? undefined : ++nextVolumeSessionId;
  }

  const isReading = sendKey !== undefined && sendKey !== completedKey;

  const { data: volumeStats, error: volumeStatsError } = useSolanaAccountVolumeStats(address, {
    enabled: isReading,
    sessionKey: volumeSessionId.current,
  });
  const { totalUsd: walletPortfolioUsd, isLoading: isWalletAssetsLoading } = useGmsolWalletAssets(
    isReading ? address : undefined
  );

  const isSettled =
    isReading && (volumeStats !== undefined || volumeStatsError !== undefined) && !isWalletAssetsLoading;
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
      sent.current = { account: undefined, bootId, isComplete: true };
      if (previous?.account !== undefined) {
        // The cleared contact needs the previous account's attributes again if it comes back in this boot.
        setCompletedKey(undefined);
      }
      return;
    }

    if (previous && previous.bootId === bootId && previous.account !== undefined && previous.account !== address) {
      update(CLEARED_SOLANA_ATTRIBUTES);
      sent.current = { account: undefined, bootId, isComplete: true };
      // The cleared contact needs the previous account's attributes again if it comes back in this boot.
      setCompletedKey(undefined);
    }

    if (!isSettled) {
      return;
    }

    const current = sent.current;
    if (current?.account === address && current.bootId === bootId && (current.isComplete || !isComplete)) {
      return;
    }

    sent.current = { account: address, bootId, isComplete };
    update(getSolanaSupportChatAttributes({ totalVolume, last30DaysVolume, walletPortfolioUsd }));

    if (isComplete) {
      setCompletedKey(`${bootId}:${address}`);
    }
  }, [
    shouldShowSupportChat,
    address,
    intercomBootId,
    isSettled,
    isComplete,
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
