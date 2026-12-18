import { useGtStakeData } from "./useGtStakeData";

/**
 * Standalone reusable hook exposing a Solana wallet's unclaimed staking GT and total staked USD.
 * Shared across GT Points My/Stake pages and TRD-115 (Earn).
 */
export function useUnclaimedStakingGt(ownerOverride?: string) {
  const { data, isLoading, error, refetch } = useGtStakeData(ownerOverride);

  return {
    unclaimedGt: data?.unclaimedGt,
    totalStakedUsd: data?.totalStakedUsd,
    claimEnabled: data?.claimEnabled ?? true,
    positionsCount: data?.positions.length ?? 0,
    isLoading,
    error,
    refetch,
  };
}
