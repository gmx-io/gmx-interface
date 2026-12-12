import { t } from "@lingui/macro";
import { useCallback, useMemo, useRef } from "react";
import useSWR, { useSWRConfig } from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { getUiApiCacheKey } from "config/api";
import { isSolanaNetwork, SOLANA_NETWORK_ID } from "config/chains";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import type { GmsolReferralOnChainSnapshot } from "domain/gmsol/referrals/reads";
import type { GmsolAffiliateSqdStats, GmsolTraderVolumeHistory } from "domain/gmsol/referrals/sqdReads";
import { useChainId } from "lib/chains";
import { API_STALE_MS, useSWRWithFreshness } from "lib/useSWRWithFreshness";
import type { FeeDiscount } from "sdk/clients/v2";
import { bigMath } from "sdk/utils/bigmath";
import { PRECISION } from "sdk/utils/numbers";

import type { SolanaTraderPoint } from "components/Referrals/Solana/solanaReferralsTypes";

import {
  getSolanaAffiliateStatsKey,
  getSolanaFeeDiscountSvrKey,
  getSolanaRefereesLastTradesKey,
  getSolanaReferralOnChainKey,
  getSolanaTraderVolumeKey,
} from "./solanaReferralsKeys";
import { clearStoredSolanaReferralCode } from "./solanaReferralStorage";
import { showSolanaReferralToast } from "./solanaReferralToasts";

const ON_CHAIN_REFRESH_INTERVAL = 15_000;
const FEE_DISCOUNT_REFRESH_INTERVAL = 60_000;
const SQD_REFRESH_INTERVAL = 60_000;
// One query per 50 referees: refresh rarely, the column shows relative times like "3h ago"
const REFEREES_LAST_TRADES_REFRESH_INTERVAL = 5 * 60_000;
const PERCENT_BPS_SCALE = 10_000n;

function useIsSolanaReferralsActive(): boolean {
  const { networkId } = useChainId();
  return getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId);
}

export function factor30ToPercent(factor30: bigint): number {
  const bps = bigMath.mulDiv(factor30, PERCENT_BPS_SCALE, PRECISION);
  return Number(bps) / 100;
}

export function useSolanaReferralOnChainState(owner: string | undefined) {
  const isActive = useIsSolanaReferralsActive();
  const key = isActive && owner ? getSolanaReferralOnChainKey(owner) : null;

  return useSWR<GmsolReferralOnChainSnapshot, Error>(
    key,
    async ([, , keyOwner]: NonNullable<typeof key>) => {
      const { fetchGmsolReferralOnChainState } = await import("domain/gmsol/referrals/reads");
      return fetchGmsolReferralOnChainState(keyOwner);
    },
    {
      refreshInterval: ON_CHAIN_REFRESH_INTERVAL,
      revalidateOnFocus: true,
    }
  );
}

/**
 * Reads `GET /v1/fee-discount` on the Solana API host under the exact SWR key shared with
 * `useGmsolFeeDiscount` (`["gmsolFeeDiscount", SOLANA_NETWORK_ID, apiCacheKey, owner]`),
 * keeping `src/domain/gmsol/` out of static imports in shared/page chunks.
 */
export function useSolanaFeeDiscount(owner: string | undefined) {
  const isActive = useIsSolanaReferralsActive();
  const apiCacheKey = getUiApiCacheKey(SOLANA_NETWORK_ID);
  const sdk = useGmxSdk(SOLANA_NETWORK_ID);
  const key = isActive && owner && sdk ? getSolanaFeeDiscountSvrKey({ apiCacheKey, owner }) : null;

  const { data, error, isLoading, refetch } = useSWRWithFreshness<FeeDiscount>(
    key,
    ([, , , keyOwner]: NonNullable<typeof key>) => sdk!.fetchFeeDiscount({ address: keyOwner }),
    {
      refreshInterval: FEE_DISCOUNT_REFRESH_INTERVAL,
      maxAgeMs: FEE_DISCOUNT_REFRESH_INTERVAL + API_STALE_MS,
    }
  );

  return {
    data: key && !error ? data : undefined,
    error: key ? error : undefined,
    isLoading: key ? isLoading : false,
    refetch,
  };
}

export function useSolanaTraderVolumePoints(owner: string | undefined, enabled: boolean) {
  const isActive = useIsSolanaReferralsActive();
  const key = isActive && enabled && owner ? getSolanaTraderVolumeKey(owner) : null;
  // The last history read: a refresh resumes from its newest hour instead of reading the whole history again
  const historyRef = useRef<GmsolTraderVolumeHistory>();

  const result = useSWR<GmsolTraderVolumeHistory, Error>(
    key,
    async ([, , keyOwner]: NonNullable<typeof key>) => {
      const { fetchGmsolTraderVolumeHistory } = await import("domain/gmsol/referrals/sqdReads");
      const history = await fetchGmsolTraderVolumeHistory({ owner: keyOwner, previous: historyRef.current });
      historyRef.current = history;
      return history;
    },
    {
      refreshInterval: SQD_REFRESH_INTERVAL,
      revalidateOnFocus: false,
    }
  );

  const points: SolanaTraderPoint[] | undefined =
    result.data && result.data.owner === owner ? result.data.points : undefined;

  return { ...result, data: points };
}

/**
 * Latest trade time per referee, read apart from the affiliate stats: its failure shows "—" in the
 * Last trade column without hiding rewards or referral counts.
 */
export function useSolanaRefereesLastTrades(owner: string | undefined, refereeAddresses: readonly string[]) {
  const isActive = useIsSolanaReferralsActive();
  const sortedAddresses = useMemo(() => [...new Set(refereeAddresses)].sort(), [refereeAddresses]);
  const key =
    isActive && owner && sortedAddresses.length > 0 ? getSolanaRefereesLastTradesKey(owner, sortedAddresses) : null;

  return useSWR<ReadonlyMap<string, number>, Error>(
    key,
    async ([, , , addresses]: NonNullable<typeof key>) => {
      const { fetchGmsolRefereesLatestTrades } = await import("domain/gmsol/referrals/sqdReads");
      return fetchGmsolRefereesLatestTrades(addresses);
    },
    {
      refreshInterval: REFEREES_LAST_TRADES_REFRESH_INTERVAL,
      revalidateOnFocus: false,
      keepPreviousData: true,
    }
  );
}

export type SolanaTraderDiscountsHistoryResult = {
  /** Hourly historical discounts in 30-decimal USD, keyed by hour timestamp in seconds */
  discountsByHour: ReadonlyMap<number, bigint> | undefined;
  /** False while TRD-309 / TRD-345 endpoint is not yet deployed or when unavailable */
  isAvailable: boolean;
  isLoading: boolean;
  error: Error | undefined;
};

/**
 * Dedicated seam hook for historical Solana trader fee savings (TRD-309 / TRD-345).
 * Until `gmx-api` serves hourly combined VIP + referral discount history, `isAvailable` stays `false`
 * so `Your discounts` displays `N/A` without blocking `Your trading volume` or the rest of Referrals.
 */
export function useSolanaTraderDiscountsHistory(
  _owner: string | undefined,
  _enabled: boolean
): SolanaTraderDiscountsHistoryResult {
  return useMemo(
    () => ({
      discountsByHour: undefined,
      isAvailable: false,
      isLoading: false,
      error: undefined,
    }),
    []
  );
}

export function useSolanaAffiliateStats(owner: string | undefined, ownCode: string | undefined) {
  const isActive = useIsSolanaReferralsActive();
  const key = isActive && owner && ownCode ? getSolanaAffiliateStatsKey(owner, ownCode) : null;

  return useSWR<GmsolAffiliateSqdStats, Error>(
    key,
    async ([, , keyOwner]: NonNullable<typeof key>) => {
      const { fetchGmsolAffiliateSqdStats } = await import("domain/gmsol/referrals/sqdReads");
      return fetchGmsolAffiliateSqdStats({ owner: keyOwner });
    },
    {
      refreshInterval: SQD_REFRESH_INTERVAL,
      revalidateOnFocus: false,
    }
  );
}

export function useSolanaReferralActions(owner: string | undefined) {
  const { mutate } = useSWRConfig();

  const revalidateAfterWrite = useCallback(
    async (targetOwner: string) => {
      const apiCacheKey = getUiApiCacheKey(SOLANA_NETWORK_ID);
      await Promise.allSettled([
        mutate(getSolanaReferralOnChainKey(targetOwner)),
        // Call `mutate(key)` with no replacement data so `useSWRWithFreshness` preserves its `{ value, fetchedAt }` envelope
        mutate(getSolanaFeeDiscountSvrKey({ apiCacheKey, owner: targetOwner })),
      ]);
    },
    [mutate]
  );

  const applyCode = useCallback(
    async (code: string) => {
      const { applyGmsolReferralCode } = await import("domain/gmsol/referrals/actions");
      const { signature } = await applyGmsolReferralCode(code, {
        onSent: (sentSignature) => {
          showSolanaReferralToast({
            message: t`Transaction sent`,
            signature: sentSignature,
          });
        },
      });
      clearStoredSolanaReferralCode(code);
      showSolanaReferralToast({
        message: t`Referral code added`,
        signature,
      });
      if (owner) {
        await revalidateAfterWrite(owner);
      }
    },
    [owner, revalidateAfterWrite]
  );

  const createCode = useCallback(
    async (code: string) => {
      const { createGmsolReferralCode } = await import("domain/gmsol/referrals/actions");
      const { signature } = await createGmsolReferralCode(code, {
        onSent: (sentSignature) => {
          showSolanaReferralToast({
            message: t`Referral code submitted`,
            signature: sentSignature,
          });
        },
      });
      showSolanaReferralToast({
        message: t`Referral code created`,
        signature,
      });
      if (owner) {
        await revalidateAfterWrite(owner);
        await Promise.allSettled([mutate(getSolanaAffiliateStatsKey(owner, code.trim()))]);
      }
    },
    [mutate, owner, revalidateAfterWrite]
  );

  return { applyCode, createCode };
}
