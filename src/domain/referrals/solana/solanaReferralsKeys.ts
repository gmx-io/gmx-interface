import { SOLANA_NETWORK_ID } from "config/chains";

export function getSolanaFeeDiscountSvrKey({ apiCacheKey, owner }: { apiCacheKey: string; owner: string }) {
  return ["gmsolFeeDiscount", SOLANA_NETWORK_ID, apiCacheKey, owner] as const;
}

export function getSolanaReferralOnChainKey(owner: string) {
  return ["solanaReferrals:onChain", SOLANA_NETWORK_ID, owner] as const;
}

export function getSolanaTraderVolumeKey(owner: string) {
  return ["solanaReferrals:traderVolume", SOLANA_NETWORK_ID, owner] as const;
}

export function getSolanaTraderDiscountsKey(owner: string) {
  return ["solanaReferrals:traderDiscounts", SOLANA_NETWORK_ID, owner] as const;
}

export function getSolanaAffiliateStatsKey(owner: string, code: string) {
  return ["solanaReferrals:affiliateStats", SOLANA_NETWORK_ID, owner, code] as const;
}

export function getSolanaRefereesLastTradesKey(owner: string, sortedRefereeAddresses: readonly string[]) {
  return ["solanaReferrals:refereesLastTrades", SOLANA_NETWORK_ID, owner, sortedRefereeAddresses] as const;
}
