import { useMemo } from "react";

import {
  useGtBalanceAndPrice,
  useGtBuybackData,
  useGtMintingHistory,
  useGtStakeData,
  useTopGtHolders,
} from "domain/gtPoints";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import type { GtPointsData, GtPointsGlobalData, GtPointsMyData } from "./gtPointsTypes";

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
  const mintingHistory = useGtMintingHistory();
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
      chart: mintingHistory.points,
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
    mintingHistory.points,
  ]);

  const isLoading = useMemo(() => {
    if (scope === "my") {
      return Boolean(owner) && (gtState.isLoading || stakeResult.isLoading);
    }
    if (scope === "global") {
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
      buyback: buybackResult.data,
      stake: stakeResult.data,
    }),
    [buybackResult.data, global, isLoading, my, owner, solanaWallet.isRestoring, stakeResult.data]
  );
}
