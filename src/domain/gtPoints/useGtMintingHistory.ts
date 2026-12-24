import type { GtMintingPoint } from "components/GtPoints/gtPointsTypes";

/**
 * Seam for TRD-344 (`GET /v1/gt-points/minting-history` on gmx-api, blocked by TRD-312).
 * Returns `points: undefined` so `GtMintingChart` renders its built-in unavailable state.
 */
export function useGtMintingHistory(): {
  points: GtMintingPoint[] | undefined;
  isLoading: boolean;
} {
  return {
    points: undefined,
    isLoading: false,
  };
}
