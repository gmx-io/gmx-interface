import useSWR from "swr";

import { getEvmEnvioUrl } from "config/indexers";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";
import type { Query } from "sdk/codegen/subsquid";
import graphqlFetcher from "sdk/utils/graphqlFetcher";
import { toBigInt } from "sdk/utils/numbers";

export type AffiliateReferralStats = {
  affiliate: string;
  from: number;
  to: number;
  compareFrom?: number;
  compareTo?: number;
  hasComparison: boolean;
  bucketSizeSeconds: number;
  summary: {
    volumeUsd: bigint;
    volumeUsdDelta?: bigint;
    tradesCount: number;
    tradesCountDelta?: number;
    rebatesUsd: bigint;
    rebatesUsdDelta?: bigint;
    tradersGained?: number;
    tradersGainedDelta?: number;
    tradersGraduated?: number;
    tradersGraduatedDelta?: number;
    tradersLost?: number;
    tradersLostDelta?: number;
    tradersNet?: number;
    tradersNetDelta?: number;
  };
  points: {
    timestamp: number;
    volumeUsd: bigint;
    tradesCount: number;
    rebatesUsd: bigint;
    tradersGained: number;
    tradersGraduated: number;
    tradersLost: number;
    tradersNet: number;
  }[];
};

type AffiliateStatsQueryResult = {
  affiliateStats: Omit<Query["affiliateStats"], "summary" | "points"> & {
    summary: Query["affiliateStats"]["summary"] & {
      tradersGraduated?: number | null;
      tradersGraduatedDelta?: number | null;
    };
    points: Array<Query["affiliateStats"]["points"][number] & { tradersGraduated?: number | null }>;
  };
};

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toOptionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  return toNumber(value);
}

const AFFILIATE_STATS_QUERY = /* GraphQL */ `
  query AffiliateStats($chainId: Int!, $where: AffiliateStatsWhereInput) {
    affiliateStats(chainId: $chainId, where: $where) {
      affiliate
      from
      to
      compareFrom
      compareTo
      hasComparison
      bucketSizeSeconds
      summary {
        volumeUsd
        volumeUsdDelta
        tradesCount
        tradesCountDelta
        rebatesUsd
        rebatesUsdDelta
        tradersGained
        tradersGainedDelta
        tradersGraduated
        tradersGraduatedDelta
        tradersLost
        tradersLostDelta
        tradersNet
        tradersNetDelta
      }
      points {
        timestamp
        volumeUsd
        tradesCount
        rebatesUsd
        tradersGained
        tradersGraduated
        tradersLost
        tradersNet
      }
    }
  }
`;

async function fetchAffiliateReferralStats(params: {
  endpoint: string;
  chainId: number;
  affiliate: string;
  from: number;
  to: number;
}): Promise<AffiliateReferralStats> {
  const variables = {
    chainId: params.chainId,
    where: {
      affiliate: params.affiliate,
      from: params.from,
      to: params.to,
    },
  };

  const res = await graphqlFetcher<AffiliateStatsQueryResult>(params.endpoint, AFFILIATE_STATS_QUERY, variables);

  if (!res?.affiliateStats) {
    throw new Error("Failed to fetch affiliate stats");
  }

  const summary = res.affiliateStats.summary;

  return {
    affiliate: res.affiliateStats.affiliate,
    from: res.affiliateStats.from,
    to: res.affiliateStats.to,
    compareFrom: res.affiliateStats.compareFrom ?? undefined,
    compareTo: res.affiliateStats.compareTo ?? undefined,
    hasComparison: res.affiliateStats.hasComparison,
    bucketSizeSeconds: res.affiliateStats.bucketSizeSeconds,
    summary: {
      volumeUsd: toBigInt(summary.volumeUsd) ?? 0n,
      volumeUsdDelta: toBigInt(summary.volumeUsdDelta),
      tradesCount: toNumber(summary.tradesCount),
      tradesCountDelta: toOptionalNumber(summary.tradesCountDelta),
      rebatesUsd: toBigInt(summary.rebatesUsd) ?? 0n,
      rebatesUsdDelta: toBigInt(summary.rebatesUsdDelta),
      tradersGained: toOptionalNumber(summary.tradersGained),
      tradersGainedDelta: toOptionalNumber(summary.tradersGainedDelta),
      tradersGraduated: toOptionalNumber(summary.tradersGraduated),
      tradersGraduatedDelta: toOptionalNumber(summary.tradersGraduatedDelta),
      tradersLost: toOptionalNumber(summary.tradersLost),
      tradersLostDelta: toOptionalNumber(summary.tradersLostDelta),
      tradersNet: toOptionalNumber(summary.tradersNet),
      tradersNetDelta: toOptionalNumber(summary.tradersNetDelta),
    },
    points: res.affiliateStats.points.map((point) => ({
      timestamp: point.timestamp,
      volumeUsd: toBigInt(point.volumeUsd) ?? 0n,
      tradesCount: toNumber(point.tradesCount),
      rebatesUsd: toBigInt(point.rebatesUsd) ?? 0n,
      tradersGained: toNumber(point.tradersGained),
      tradersGraduated: toNumber(point.tradersGraduated),
      tradersLost: toNumber(point.tradersLost),
      tradersNet: toNumber(point.tradersNet),
    })),
  };
}

export function useAffiliateReferralStats(params: { chainId: number; affiliate?: string; from: number; to: number }) {
  const endpoint = getEvmEnvioUrl(params.chainId);
  const affiliate = params.affiliate?.toLowerCase();
  // the mainnets share one endpoint, so the chain is part of the key
  const key =
    affiliate && endpoint
      ? ["affiliate-referral-stats", endpoint, params.chainId, affiliate, params.from, params.to]
      : null;

  return useSWR<AffiliateReferralStats>(key, {
    fetcher: () =>
      fetchAffiliateReferralStats({
        endpoint: endpoint!,
        chainId: params.chainId,
        affiliate: affiliate!,
        from: params.from,
        to: params.to,
      }),
    refreshInterval: CONFIG_UPDATE_INTERVAL,
    revalidateOnFocus: false,
  });
}
