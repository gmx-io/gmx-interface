import { useMemo } from "react";
import useSWR from "swr";
import useSWRInfinite from "swr/infinite";

import { useMarketsInfoData } from "context/SyntheticsStateContext/hooks/globalsHooks";
import { selectMarketsInfoError } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { GmsolFundingClaim } from "domain/gmsol/fetchGmsolFundingClaims";
import { gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";

import { ClaimCollateralAction, ClaimType } from "./types";
import type { ClaimCollateralHistoryResult } from "./useClaimHistory";

type FundingHistoryKey = readonly [
  "gmsolFundingHistory",
  string,
  number,
  string | undefined,
  number | undefined,
  number | undefined,
  string[] | undefined,
];

export function useGmsolFundingHistory({
  owner,
  pageSize,
  fromTxTimestamp,
  toTxTimestamp,
  marketAddresses,
}: {
  owner?: string;
  pageSize: number;
  fromTxTimestamp?: number;
  toTxTimestamp?: number;
  marketAddresses?: string[];
}): ClaimCollateralHistoryResult {
  const markets = useMarketsInfoData();
  const marketsError = useSelector(selectMarketsInfoError);
  const { data, error, isLoading, size, setSize } = useSWRInfinite<
    GmsolFundingClaim[],
    Error,
    (index: number, previous: GmsolFundingClaim[] | null) => FundingHistoryKey | null
  >(
    (index, previous) => {
      if (!owner || (index > 0 && previous?.length !== pageSize)) return null;

      return [
        "gmsolFundingHistory",
        owner,
        pageSize,
        previous?.at(-1)?.id,
        fromTxTimestamp,
        toTxTimestamp,
        marketAddresses,
      ] as const;
    },
    {
      fetcher: async ([, owner, limit, cursor, from, to, markets]) => {
        const { fetchGmsolFundingClaims } = await import("domain/gmsol/fetchGmsolFundingClaims");
        return fetchGmsolFundingClaims({ owner, limit, cursor, from, to, markets });
      },
    }
  );

  const claimActions = useMemo(() => {
    if (!data || !markets || !owner) return undefined;

    return data.flatMap((page) =>
      page.flatMap((event): ClaimCollateralAction[] => {
        const marketInfo = markets[event.marketToken];
        if (!marketInfo) return [];
        const longTokenAmount = BigInt(event.feesClaimableFundingFeeLongTokenAmount);
        const shortTokenAmount = BigInt(event.feesClaimableFundingFeeShortTokenAmount);
        // SQD stores prices per smallest mint unit, scaled to 20 decimals.
        const longPrice = gmsolUsdToAppUsd(BigInt(event.pricesLongMax));
        const shortPrice = gmsolUsdToAppUsd(BigInt(event.pricesShortMax));

        return [
          {
            id: event.id,
            type: "collateral",
            eventName: ClaimType.ClaimFunding,
            account: owner,
            timestamp: Date.parse(event.timestamp) / 1000,
            transactionHash: event.signature ?? "",
            tokens: [marketInfo.longToken, marketInfo.shortToken],
            amounts: [longTokenAmount, shortTokenAmount],
            tokenPrices: [longPrice, shortPrice],
            claimItems: [
              {
                marketInfo,
                longTokenAmount,
                shortTokenAmount,
                longTokenAmountUsd: longTokenAmount * longPrice,
                shortTokenAmountUsd: shortTokenAmount * shortPrice,
              },
            ],
          },
        ];
      })
    );
  }, [data, markets, owner]);

  const hasMissingMarket = data?.some((page) => page.some((event) => !markets?.[event.marketToken]));
  const historyError = owner
    ? error ??
      (!markets ? marketsError : hasMissingMarket ? new Error("Missing Solana claim market details") : undefined)
    : undefined;

  return {
    claimActions,
    error: historyError,
    isLoading: Boolean(owner && !historyError && (!markets || isLoading)),
    hasMorePages: !error && data?.length === size && data.at(-1)?.length === pageSize,
    setPageIndex: setSize,
  };
}

export function useGmsolFundingClaimedUsd(owner: string | undefined) {
  return useSWR(
    owner ? ["gmsolFundingClaimedUsd", owner] : null,
    async ([, wallet]) => {
      const { fetchGmsolFundingClaimedUsd } = await import("domain/gmsol/fetchGmsolFundingClaims");
      return fetchGmsolFundingClaimedUsd(wallet);
    },
    { refreshInterval: 60_000 }
  );
}
