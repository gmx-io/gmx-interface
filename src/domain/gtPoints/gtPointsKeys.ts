import { SOLANA_NETWORK_ID } from "config/chains";

import type { GtHistoryAction } from "components/GtPoints/gtPointsTypes";

export const GT_POINTS_SWR_PREFIX = "gmsolGtPoints";

export function isGtPointsSwrKey(key: unknown): boolean {
  return Array.isArray(key) && typeof key[0] === "string" && key[0].startsWith(`${GT_POINTS_SWR_PREFIX}:`);
}

export function getGtStoreAndUserKey(owner: string | undefined) {
  return [`${GT_POINTS_SWR_PREFIX}:storeAndUser`, SOLANA_NETWORK_ID, owner ?? "anon"] as const;
}

export function getGtStakeKey(owner: string | undefined, hasMarkets: boolean) {
  return [`${GT_POINTS_SWR_PREFIX}:stake`, SOLANA_NETWORK_ID, owner ?? "anon", hasMarkets ? "markets" : "no-markets"] as const;
}

export function getGtBuybackPoolKey(owner: string | undefined) {
  return [`${GT_POINTS_SWR_PREFIX}:buybackPool`, SOLANA_NETWORK_ID, owner ?? "anon"] as const;
}

export function getGtBuybackSellContextKey(owner: string) {
  return [`${GT_POINTS_SWR_PREFIX}:buybackSellContext`, SOLANA_NETWORK_ID, owner] as const;
}

export function getGtBuybackHistoryKey(gtDecimals: number, valueDecimals: number) {
  return [`${GT_POINTS_SWR_PREFIX}:buybackHistory`, SOLANA_NETWORK_ID, gtDecimals, valueDecimals] as const;
}

export function getGtClaimableRentKey(owner: string) {
  return [`${GT_POINTS_SWR_PREFIX}:claimableRent`, SOLANA_NETWORK_ID, owner] as const;
}

export function getGtTopHoldersKey() {
  return [`${GT_POINTS_SWR_PREFIX}:topHolders`, SOLANA_NETWORK_ID] as const;
}

export function getGtBatchReferralCodesKey(owners: readonly string[]) {
  return [`${GT_POINTS_SWR_PREFIX}:referralCodes`, SOLANA_NETWORK_ID, [...new Set(owners)].sort().join(",")] as const;
}

export function getGtHistoryPageKey(
  owner: string,
  page: number,
  pageSize: number,
  actions: readonly GtHistoryAction[]
) {
  return [
    `${GT_POINTS_SWR_PREFIX}:historyPage`,
    SOLANA_NETWORK_ID,
    owner,
    page,
    pageSize,
    [...actions].sort().join(","),
  ] as const;
}

export function getGtHistoryTotalsKey(owner: string, onChainTotalMinted: bigint | undefined) {
  return [
    `${GT_POINTS_SWR_PREFIX}:historyTotals`,
    SOLANA_NETWORK_ID,
    owner,
    onChainTotalMinted !== undefined ? onChainTotalMinted.toString() : "none",
  ] as const;
}

export function getGtMarketGtMintingEnabledKey(marketToken: string) {
  return [`${GT_POINTS_SWR_PREFIX}:marketGtMinting`, SOLANA_NETWORK_ID, marketToken] as const;
}

export function getGtMintingHistoryKey(apiCacheKey: string) {
  return [`${GT_POINTS_SWR_PREFIX}:mintingHistory`, SOLANA_NETWORK_ID, apiCacheKey] as const;
}
