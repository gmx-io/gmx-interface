import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useChainId } from "lib/chains";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";

import { getGtBatchReferralCodesKey } from "./gtPointsKeys";

/**
 * Standalone reusable hook batch-reading Solana referral codes on chain (`UserHeader` -> `ReferralCodeV2`)
 * for a slice of wallet addresses. Shared by GT Points Top 1,000 Holders and TRD-114 (Referrals).
 */
export function useBatchSolanaReferralCodes(owners: readonly string[]) {
  const { networkId } = useChainId();
  const isSolana = networkId === SOLANA_NETWORK_ID && owners.length > 0;

  const swr = useSWR<Record<string, string>>(
    isSolana ? getGtBatchReferralCodesKey(owners) : null,
    async () => {
      const { fetchGmsolBatchReferralCodes } = await import(
        "domain/gmsol/gtPoints/reads/fetchGmsolBatchReferralCodes"
      );
      return fetchGmsolBatchReferralCodes(owners);
    },
    {
      refreshInterval: CONFIG_UPDATE_INTERVAL,
      revalidateOnFocus: false,
    }
  );

  return {
    codesByOwner: isSolana ? swr.data : undefined,
    isLoading: isSolana && !swr.data && !swr.error,
    error: isSolana ? (swr.error as Error | undefined) : undefined,
  };
}
