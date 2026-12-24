import { useGtBuybackData } from "./useGtBuybackData";

/**
 * Standalone reusable hook exposing a Solana wallet's GT buyback sellable quota and watermark readiness.
 * Shared across GT Points Buyback and TRD-115 (Earn).
 */
export function useSellableGtQuota(ownerOverride?: string) {
  const { quota, readiness, isWalletLoading, error } = useGtBuybackData(ownerOverride);

  return {
    quota,
    readiness,
    isLoading: isWalletLoading,
    error,
  };
}
