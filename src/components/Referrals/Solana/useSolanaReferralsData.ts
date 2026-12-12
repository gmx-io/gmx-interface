import { useCallback, useMemo } from "react";

import {
  factor30ToPercent,
  useSolanaAffiliateStats,
  useSolanaFeeDiscount,
  useSolanaRefereesLastTrades,
  useSolanaReferralActions,
  useSolanaReferralOnChainState,
  useSolanaTraderDiscountsHistory,
  useSolanaTraderVolumePoints,
} from "domain/referrals/solana/useSolanaReferralQueries";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import type {
  SolanaAffiliateData,
  SolanaGtHolder,
  SolanaReferralsData,
  SolanaTraderPoint,
} from "./solanaReferralsTypes";

const EMPTY_TOP_HOLDERS: SolanaGtHolder[] = [];

function mergeHourlyTraderPoints(
  volumePoints: readonly SolanaTraderPoint[] | undefined,
  discountsByHour: ReadonlyMap<number, bigint> | undefined
): SolanaTraderPoint[] {
  if (!volumePoints?.length && (!discountsByHour || discountsByHour.size === 0)) {
    return [];
  }

  if (!discountsByHour || discountsByHour.size === 0) {
    return volumePoints ? [...volumePoints] : [];
  }

  const byHour = new Map<number, { volumeUsd: bigint; discountsUsd: bigint }>();
  for (const point of volumePoints ?? []) {
    byHour.set(point.timestamp, { volumeUsd: point.volumeUsd, discountsUsd: 0n });
  }
  discountsByHour.forEach((discountsUsd, timestamp) => {
    const existing = byHour.get(timestamp);
    if (existing) {
      existing.discountsUsd = discountsUsd;
    } else {
      byHour.set(timestamp, { volumeUsd: 0n, discountsUsd });
    }
  });

  return Array.from(byHour, ([timestamp, bucket]) => ({ timestamp, ...bucket })).sort(
    (a, b) => a.timestamp - b.timestamp
  );
}

export function useSolanaReferralsData(): SolanaReferralsData {
  const solanaWallet = useSolanaWalletSession();
  const owner = solanaWallet.address;

  const onChain = useSolanaReferralOnChainState(owner);
  const feeDiscount = useSolanaFeeDiscount(owner);

  const hasTraderCode = Boolean(onChain.data?.hasReferrer || onChain.data?.appliedCode);
  const ownCode = onChain.data?.ownCode;

  const traderVolume = useSolanaTraderVolumePoints(owner, hasTraderCode);
  const traderDiscounts = useSolanaTraderDiscountsHistory(owner, hasTraderCode);
  const affiliateStats = useSolanaAffiliateStats(owner, ownCode);
  // The Referees tab lists only referees with rewards in the last 90 days, so only they need a last trade
  const rewardedRefereeAddresses = useMemo(
    () => (affiliateStats.data?.activity ?? []).map((record) => record.referee),
    [affiliateStats.data?.activity]
  );
  const refereesLastTrades = useSolanaRefereesLastTrades(owner, rewardedRefereeAddresses);
  const { applyCode, createCode } = useSolanaReferralActions(owner);

  const isLoading = Boolean(owner) && onChain.isLoading && !onChain.data;
  const loadError = owner && !onChain.data ? onChain.error : undefined;

  const retryLoad = useCallback(() => {
    void onChain.mutate();
    void feeDiscount.refetch();
  }, [feeDiscount, onChain]);

  const retryTraderVolume = useCallback(() => {
    void traderVolume.mutate();
  }, [traderVolume]);

  const retryAffiliateStats = useCallback(() => {
    void affiliateStats.mutate();
  }, [affiliateStats]);

  const tradingFeeDiscountPercent = useMemo(() => {
    if (!owner) return undefined;

    // Use `/v1/fee-discount` when its referrer binding state matches on-chain `UserHeader.referrer`.
    // Immediately after applying a code on-chain (before gmx-api indexes the new referrer), fall back
    // to the exact on-chain Store + UserHeader combined discount calculation.
    if (
      feeDiscount.data &&
      (!onChain.data || Boolean(feeDiscount.data.referrer) === Boolean(onChain.data.hasReferrer))
    ) {
      return factor30ToPercent(feeDiscount.data.orderFeeDiscountFactor);
    }

    return onChain.data?.onChainTradingFeeDiscountPercent;
  }, [feeDiscount.data, onChain.data, owner]);

  const traderPoints = useMemo(
    () =>
      mergeHourlyTraderPoints(
        traderVolume.data,
        traderDiscounts.isAvailable ? traderDiscounts.discountsByHour : undefined
      ),
    [traderDiscounts.discountsByHour, traderDiscounts.isAvailable, traderVolume.data]
  );

  const affiliate = useMemo<SolanaAffiliateData | undefined>(() => {
    if (!ownCode) {
      return undefined;
    }

    const lastTrades = refereesLastTrades.data;

    return {
      code: ownCode,
      rewardRatePercent: onChain.data?.rewardRatePercent,
      totalReferrals: affiliateStats.data?.totalReferrals ?? 0,
      activeReferrals: affiliateStats.data?.activeReferrals ?? 0,
      activity: affiliateStats.data?.activity ?? [],
      referees: (affiliateStats.data?.referees ?? []).map((referee) => ({
        ...referee,
        lastTradeAt: lastTrades?.get(referee.address),
      })),
      isLastTradeKnown: rewardedRefereeAddresses.length === 0 || lastTrades !== undefined,
    };
  }, [affiliateStats.data, onChain.data?.rewardRatePercent, ownCode, refereesLastTrades.data, rewardedRefereeAddresses]);

  return useMemo<SolanaReferralsData>(
    () => ({
      account: owner,
      isWalletInitializing: solanaWallet.isRestoring,
      isLoading,
      loadError,
      retryLoad,
      appliedCode: onChain.data?.appliedCode,
      tradingFeeDiscountPercent,
      traderPoints,
      isTraderVolumeLoading: Boolean(hasTraderCode && traderVolume.isLoading && !traderVolume.data),
      isTraderVolumeError: Boolean(hasTraderCode && traderVolume.error && !traderVolume.data),
      retryTraderVolume,
      isDiscountsAvailable: traderDiscounts.isAvailable,
      affiliate,
      isAffiliateStatsLoading: Boolean(ownCode && affiliateStats.isLoading && !affiliateStats.data),
      isAffiliateStatsError: Boolean(ownCode && affiliateStats.error && !affiliateStats.data),
      retryAffiliateStats,
      // Top GT holders list is delivered by TRD-113; kept empty so TopGtHoldersModal shows its availability note.
      topHolders: EMPTY_TOP_HOLDERS,
      applyCode,
      createCode,
    }),
    [
      affiliate,
      affiliateStats.data,
      affiliateStats.error,
      affiliateStats.isLoading,
      applyCode,
      createCode,
      hasTraderCode,
      isLoading,
      loadError,
      onChain.data?.appliedCode,
      ownCode,
      owner,
      retryAffiliateStats,
      retryLoad,
      retryTraderVolume,
      solanaWallet.isRestoring,
      traderDiscounts.isAvailable,
      traderPoints,
      traderVolume.data,
      traderVolume.error,
      traderVolume.isLoading,
      tradingFeeDiscountPercent,
    ]
  );
}
