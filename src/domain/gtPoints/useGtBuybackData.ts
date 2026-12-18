import { useMemo } from "react";
import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { GT_BUYBACK_SEASON_2 } from "config/gtPoints";
import type { GmsolClaimableRentSnapshot } from "domain/gmsol/gtPoints/reads/fetchGmsolClaimableRent";
import type {
  GmsolBuybackPoolOverview,
  GmsolBuybackSellContext,
} from "domain/gmsol/gtPoints/sqd/gtBuybackSqdReads";
import { useChainId } from "lib/chains";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { bigMath } from "sdk/utils/bigmath";

import {
  GT_DECIMALS,
  type GtBuybackHistoryPoint,
  type GtPointsBuybackData,
  type GtSellableQuota,
} from "components/GtPoints/gtPointsTypes";

import {
  getGtBuybackHistoryKey,
  getGtBuybackPoolKey,
  getGtBuybackSellContextKey,
  getGtClaimableRentKey,
} from "./gtPointsKeys";
import { useGtBalanceAndPrice } from "./useGtBalanceAndPrice";

const BUYBACK_POOL_REFRESH_INTERVAL = 20_000;
const BUYBACK_RENT_REFRESH_INTERVAL = 30_000;

export function useGtBuybackData(ownerOverride?: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { networkId } = useChainId();
  const solanaWallet = useSolanaWalletSession();
  const isSolana = networkId === SOLANA_NETWORK_ID && enabled;
  const owner = ownerOverride ?? solanaWallet.address;

  const gtState = useGtBalanceAndPrice(owner);
  const userPda = gtState.userPda;

  const poolSwr = useSWR<GmsolBuybackPoolOverview>(
    isSolana ? getGtBuybackPoolKey(owner) : null,
    async () => {
      const { fetchGmsolBuybackPoolAndParticipation } = await import(
        "domain/gmsol/gtPoints/sqd/gtBuybackSqdReads"
      );
      return fetchGmsolBuybackPoolAndParticipation(owner);
    },
    { refreshInterval: BUYBACK_POOL_REFRESH_INTERVAL, revalidateOnFocus: false }
  );

  const sellContextSwr = useSWR<GmsolBuybackSellContext>(
    isSolana && owner && userPda ? getGtBuybackSellContextKey(owner) : null,
    async () => {
      const { fetchGmsolBuybackSellContext } = await import("domain/gmsol/gtPoints/sqd/gtBuybackSqdReads");
      return fetchGmsolBuybackSellContext({ owner: owner!, referrerUser: userPda! });
    },
    { refreshInterval: BUYBACK_POOL_REFRESH_INTERVAL, revalidateOnFocus: false }
  );

  const gtDecimals = poolSwr.data?.gtDecimals ?? gtState.gtDecimals ?? GT_DECIMALS;
  const valueDecimals = poolSwr.data?.valueDecimals ?? 20;

  const historySwr = useSWR<GtBuybackHistoryPoint[]>(
    isSolana ? getGtBuybackHistoryKey(gtDecimals, valueDecimals) : null,
    async () => {
      const { fetchGmsolBuybackHistoryPoints } = await import("domain/gmsol/gtPoints/sqd/gtBuybackSqdReads");
      return fetchGmsolBuybackHistoryPoints({ gtDecimals, valueDecimals });
    },
    { refreshInterval: CONFIG_UPDATE_INTERVAL, revalidateOnFocus: false }
  );

  const rentSwr = useSWR<GmsolClaimableRentSnapshot>(
    isSolana && owner ? getGtClaimableRentKey(owner) : null,
    async () => {
      const { fetchGmsolClaimableRent } = await import("domain/gmsol/gtPoints/reads/fetchGmsolClaimableRent");
      return fetchGmsolClaimableRent(owner!);
    },
    { refreshInterval: BUYBACK_RENT_REFRESH_INTERVAL, revalidateOnFocus: false }
  );

  const quota = useMemo<GtSellableQuota | undefined>(() => {
    if (!owner || !sellContextSwr.data || !gtState.isLoaded) return undefined;
    const ctx = sellContextSwr.data;
    const balance = gtState.balance ?? 0n;
    // While the indexer catches up the amount is unknown, not zero.
    const availableToSell =
      ctx.readiness === "ready" ? bigMath.min(ctx.remainingQuotaRaw, balance) : undefined;
    return {
      earned: ctx.earnedQuotaRaw,
      remaining: ctx.remainingQuotaRaw,
      availableToSell,
      hasReferralCode: gtState.hasReferralCode,
    };
  }, [gtState.balance, gtState.hasReferralCode, gtState.isLoaded, owner, sellContextSwr.data]);

  const data = useMemo<GtPointsBuybackData | undefined>(() => {
    if (!isSolana) return undefined;
    const rawPool = poolSwr.data?.pool;
    const mintingCap = gtState.mintingPriceUsd;
    const pool = rawPool
      ? {
          ...rawPool,
          estPriceUsd:
            mintingCap !== undefined ? bigMath.min(rawPool.estPriceUsd, mintingCap) : rawPool.estPriceUsd,
          mintingPriceUsd: mintingCap,
        }
      : undefined;

    let participation = poolSwr.data?.participation;
    if (owner && participation && pool) {
      const oneGt = 10n ** BigInt(gtDecimals);
      const cappedProceeds = (participation.queuedGt * pool.estPriceUsd) / oneGt;
      if (cappedProceeds < participation.estProceedsUsd) {
        participation = { ...participation, estProceedsUsd: cappedProceeds };
      }
    }

    return {
      season: GT_BUYBACK_SEASON_2,
      pool,
      quota,
      participation: owner ? (participation ?? (poolSwr.data ? { queuedGt: 0n, estProceedsUsd: 0n } : undefined)) : undefined,
      rentAccounts: owner ? rentSwr.data?.accounts : undefined,
      history: historySwr.data,
    };
  }, [
    gtDecimals,
    gtState.mintingPriceUsd,
    historySwr.data,
    isSolana,
    owner,
    poolSwr.data,
    quota,
    rentSwr.data?.accounts,
  ]);

  const isGlobalLoading =
    isSolana &&
    ((!poolSwr.data && !poolSwr.error) || (!historySwr.data && !historySwr.error));

  const isWalletLoading =
    isSolana &&
    Boolean(owner) &&
    (gtState.isLoading || (!sellContextSwr.data && !sellContextSwr.error));

  return {
    data,
    quota,
    readiness: sellContextSwr.data?.readiness,
    isLoading: isGlobalLoading,
    isWalletLoading,
    error: (poolSwr.error ?? sellContextSwr.error ?? historySwr.error ?? rentSwr.error) as Error | undefined,
  };
}
