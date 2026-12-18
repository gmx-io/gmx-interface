import { useMemo } from "react";

import {
  useGtBalanceAndPrice,
  useGtBuybackData,
  useGtMintingHistory,
  useGtStakeData,
  useTopGtHolders,
} from "domain/gtPoints";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import type { GtMintingChartData, GtPointsData, GtPointsGlobalData, GtPointsMyData } from "./gtPointsTypes";

export type GtPointsPageScope = "my" | "global" | "buyback" | "stake";

export function useGtPointsData(scope?: GtPointsPageScope): GtPointsData {
  const solanaWallet = useSolanaWalletSession();
  const owner = solanaWallet.address;

  const needMyOrStake = !scope || scope === "my" || scope === "stake";
  const needGlobal = !scope || scope === "global";
  const needBuyback = !scope || scope === "buyback";

  const gtState = useGtBalanceAndPrice(owner);
  const stakeResult = useGtStakeData(owner, { enabled: needMyOrStake });
  const holdersResult = useTopGtHolders({ enabled: needGlobal });
  const mintingHistoryResult = useGtMintingHistory({ enabled: needGlobal });
  const buybackResult = useGtBuybackData(owner, { enabled: needBuyback });

  const my = useMemo<GtPointsMyData | undefined>(() => {
    if (!owner || !gtState.isLoaded) return undefined;
    return {
      balance: gtState.balance ?? 0n,
      unclaimedFromStaking: stakeResult.data?.unclaimedGt,
      vipRank: gtState.vipRank,
      tiers: gtState.tiers,
      referralFeeDiscount: gtState.referralFeeDiscount,
      gtDecimals: gtState.gtDecimals,
      totalMinted: gtState.totalUserMinted,
    };
  }, [
    gtState.balance,
    gtState.gtDecimals,
    gtState.isLoaded,
    gtState.referralFeeDiscount,
    gtState.tiers,
    gtState.totalUserMinted,
    gtState.vipRank,
    owner,
    stakeResult.data?.unclaimedGt,
  ]);

  const mintingHistory = useMemo<GtMintingChartData>(
    () => ({
      points: mintingHistoryResult.points,
      isLoading: mintingHistoryResult.isLoading,
      isStale: mintingHistoryResult.isStale,
      isUnavailable: mintingHistoryResult.isUnavailable,
      hasRefreshError: mintingHistoryResult.hasRefreshError,
    }),
    [
      mintingHistoryResult.hasRefreshError,
      mintingHistoryResult.isLoading,
      mintingHistoryResult.isStale,
      mintingHistoryResult.isUnavailable,
      mintingHistoryResult.points,
    ]
  );

  const global = useMemo<GtPointsGlobalData | undefined>(() => {
    if (!gtState.isLoaded || gtState.cycle === undefined || gtState.mintingPriceUsd === undefined) {
      return undefined;
    }
    return {
      cycle: gtState.cycle,
      cycleMinted: gtState.cycleMinted ?? 0n,
      cycleSize: gtState.cycleSize,
      mintingPriceUsd: gtState.mintingPriceUsd,
      totalMinted: gtState.totalGlobalMinted ?? 0n,
      gtDecimals: gtState.gtDecimals,
      holders: holdersResult.holders,
    };
  }, [
    gtState.cycle,
    gtState.cycleMinted,
    gtState.cycleSize,
    gtState.gtDecimals,
    gtState.isLoaded,
    gtState.mintingPriceUsd,
    gtState.totalGlobalMinted,
    holdersResult.holders,
  ]);

  const isLoading = useMemo(() => {
    if (scope === "my") {
      return Boolean(owner) && (gtState.isLoading || stakeResult.isLoading);
    }
    if (scope === "global") {
      // The minting chart takes its own loading state from `mintingHistory`, so it does not hold back the holders
      return gtState.isLoading || holdersResult.isLoading;
    }
    if (scope === "buyback") {
      return buybackResult.isLoading || buybackResult.isWalletLoading;
    }
    if (scope === "stake") {
      return Boolean(owner) && stakeResult.isLoading;
    }
    return gtState.isLoading || stakeResult.isLoading || holdersResult.isLoading || buybackResult.isLoading;
  }, [
    buybackResult.isLoading,
    buybackResult.isWalletLoading,
    gtState.isLoading,
    holdersResult.isLoading,
    owner,
    scope,
    stakeResult.isLoading,
  ]);

  return useMemo<GtPointsData>(
    () => ({
      account: owner,
      isWalletInitializing: solanaWallet.isRestoring,
      isLoading,
      my,
      global,
      mintingHistory,
      buyback: buybackResult.data,
      stake: stakeResult.data,
    }),
    [buybackResult.data, global, isLoading, mintingHistory, my, owner, solanaWallet.isRestoring, stakeResult.data]
  );
}
