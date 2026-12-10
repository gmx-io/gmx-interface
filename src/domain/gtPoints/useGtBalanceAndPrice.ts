import { useMemo } from "react";

import { GT_CYCLE_SIZE, GT_DECIMALS, VIP_TIERS } from "components/GtPoints/gtPointsTypes";

import { useGtStoreAndUser } from "./useGtStoreAndUser";

/**
 * Standalone reusable hook exposing Solana GT balance, VIP rank/tiers, minting price,
 * and cycle state. Designed for GT Points, TRD-114 (Referrals), and TRD-115 (Earn).
 */
export function useGtBalanceAndPrice(ownerOverride?: string, options: { enabled?: boolean } = {}) {
  const { data, isLoading, error, refetch, owner, isSolana } = useGtStoreAndUser(ownerOverride, options);

  return useMemo(() => {
    const store = data?.store;
    const user = data?.user;
    const cycleSize = store && store.growStepAmount > 0n ? store.growStepAmount : GT_CYCLE_SIZE;
    const unmintedFeeRemainderUsd20 =
      user && user.gt.paidFeeValue > user.gt.mintedFeeValue
        ? user.gt.paidFeeValue - user.gt.mintedFeeValue
        : 0n;

    // Loaded data without a user account means the wallet has no GT yet; before that the values are unknown.
    const hasUserData = Boolean(owner) && data !== undefined;

    return {
      owner,
      isSolana,
      isLoaded: data !== undefined,
      balance: hasUserData ? (user?.gt.amount ?? 0n) : undefined,
      vipRank: hasUserData ? (user?.gt.rank ?? 0) : undefined,
      totalUserMinted: hasUserData ? (user?.gt.totalMinted ?? 0n) : undefined,
      unmintedFeeRemainderUsd20: owner ? unmintedFeeRemainderUsd20 : 0n,
      hasReferralCode: owner ? Boolean(user?.referralCodeAddress) : false,
      hasActiveReferrer: owner ? Boolean(user?.referrer) : false,
      userPda: data?.userPda,
      mintingPriceUsd: data?.mintingPriceUsd30,
      mintingCostRaw: store?.mintingCost,
      gtDecimals: store?.decimals ?? GT_DECIMALS,
      cycle: store ? Number(store.growSteps) + 1 : undefined,
      cycleMinted: store ? store.totalMinted % cycleSize : undefined,
      cycleSize,
      totalGlobalMinted: store?.totalMinted,
      tiers: data?.vipTiers?.length ? data.vipTiers : VIP_TIERS,
      referralFeeDiscount: data?.referralFeeDiscountPercent,
      store,
      isLoading,
      error,
      refetch,
    };
  }, [data, error, isLoading, isSolana, owner, refetch]);
}
