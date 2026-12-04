import { update } from "@intercom/messenger-js-sdk";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

import { getChainName, SOLANA_NETWORK_ID } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import { getTraderTier } from "domain/supportChat/getTraderTier";
import { useShowSupportChat } from "domain/supportChat/useShowSupportChat";
import { useSolanaAccountVolumeStats } from "domain/supportChat/useSolanaAccountVolumeStats";
import { getIntercomBootId, subscribeIntercomBoot } from "domain/supportChat/useSupportChat";
import { formatAmountForMetrics } from "lib/metrics";
import { tradingErrorTracker } from "lib/tradingErrorTracker";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { useGmsolWalletAssets } from "./useGmsolWalletAssets";

const SOLANA_ATTRIBUTE_KEYS = ["Total Volume", "Last 30d Volume", "Wallet Portfolio USD", "Tier"] as const;

// Intercom clears a custom attribute set to null, so another wallet's values never outlive its session.
const CLEARED_SOLANA_ATTRIBUTES = Object.fromEntries(SOLANA_ATTRIBUTE_KEYS.map((key) => [key, null]));

/**
 * Volume and wallet portfolio attributes on Solana. Mounted on Solana only. There is no GMX Account dimension.
 * Unavailable data is left out of the update instead of being reported as zero.
 */
export default function SupportChatSolanaAttributes() {
  const { shouldShowSupportChat } = useShowSupportChat();
  const { address, walletId } = useSolanaWalletSession();
  const { data: volumeStats, error: volumeStatsError } = useSolanaAccountVolumeStats(address);
  const { totalUsd: walletPortfolioUsd, isLoading: isWalletAssetsLoading } = useGmsolWalletAssets(address);
  const intercomBootId = useSyncExternalStore(subscribeIntercomBoot, getIntercomBootId);
  const sent = useRef<{ account: string; bootId: number } | undefined>(undefined);

  const isVolumeSettled = volumeStats !== undefined || volumeStatsError !== undefined;
  const isSettled = Boolean(address) && isVolumeSettled && !isWalletAssetsLoading;

  const customUserAttributes = useMemo(() => {
    if (!isSettled) {
      return undefined;
    }

    const attributes: Record<string, string | number> = { "Active Network": getChainName(SOLANA_NETWORK_ID) };

    if (volumeStats) {
      attributes["Total Volume"] = formatAmountForMetrics(volumeStats.totalVolume, USD_DECIMALS, "toSecondOrderInt")!;
      attributes["Last 30d Volume"] = formatAmountForMetrics(
        volumeStats.last30DaysVolume,
        USD_DECIMALS,
        "toSecondOrderInt"
      )!;
    }

    if (walletPortfolioUsd !== undefined) {
      attributes["Wallet Portfolio USD"] = formatAmountForMetrics(
        walletPortfolioUsd,
        USD_DECIMALS,
        "toSecondOrderInt"
      )!;
    }

    // Missing inputs count as zero in the tier rules, so a tier is only sent when every Solana input is known.
    if (volumeStats && walletPortfolioUsd !== undefined) {
      attributes.Tier = getTraderTier({
        volume30d: volumeStats.last30DaysVolume,
        volumeLifetime: volumeStats.totalVolume,
        walletPortfolio: walletPortfolioUsd,
      });
    }

    return attributes;
  }, [isSettled, volumeStats, walletPortfolioUsd]);

  useEffect(() => {
    const bootId = getIntercomBootId();
    if (!shouldShowSupportChat || bootId === undefined) {
      sent.current = undefined;
      return;
    }

    const previous = sent.current;
    if (previous && previous.bootId === bootId && previous.account !== address) {
      update(CLEARED_SOLANA_ATTRIBUTES);
      sent.current = undefined;
    }

    if (!address || !customUserAttributes) {
      return;
    }

    if (sent.current?.account === address && sent.current.bootId === bootId) {
      return;
    }

    sent.current = { account: address, bootId };
    update(customUserAttributes);
  }, [shouldShowSupportChat, customUserAttributes, address, intercomBootId]);

  useEffect(() => {
    tradingErrorTracker.setSupportChatContext({
      walletAddress: address,
      walletProvider: walletId,
      network: getChainName(SOLANA_NETWORK_ID),
    });
  }, [address, walletId]);

  return null;
}
