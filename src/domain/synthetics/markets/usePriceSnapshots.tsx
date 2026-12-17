import { gql } from "@apollo/client";
import { useMemo } from "react";
import useSWR from "swr";

import { SECONDS_IN_DAY } from "lib/dates";
import { getEvmEnvioGraphClient } from "lib/indexers";
import { getRequestState } from "lib/requestState";
import { Price } from "sdk/codegen/subsquid";
import { queryPaginated } from "sdk/utils/indexers";

import { Period } from "./usePoolsTimeRange";

const PRICES_QUERY = gql`
  query Prices($chainId: Int!, $fromTimestamp: Int, $tokenAddress: String!, $limit: Int, $offset: Int) {
    prices: Price(
      where: {
        chainId: { _eq: $chainId }
        isSnapshot: { _eq: true }
        snapshotTimestamp: { _gt: $fromTimestamp }
        token: { _eq: $tokenAddress }
        type: { _neq: "v2" }
      }
      order_by: [{ snapshotTimestamp: asc }, { id: asc }]
      limit: $limit
      offset: $offset
    ) {
      minPrice
      maxPrice
      snapshotTimestamp
      token
      type
    }
  }
`;

const INITIAL_PRICES_QUERY = gql`
  query InitialPrices($chainId: Int!, $tokenAddress: String!) {
    prices: Price(
      where: { chainId: { _eq: $chainId }, isSnapshot: { _eq: true }, token: { _eq: $tokenAddress } }
      order_by: { snapshotTimestamp: asc }
      limit: 1
    ) {
      snapshotTimestamp
    }
  }
`;

type PriceSnapshot = Price & { snapshotTimestamp: number };

type PriceQuery = {
  prices: PriceSnapshot[];
};

export function usePriceSnapshots({
  chainId,
  period,
  marketOrGlvTokenAddress,
}: {
  chainId: number;
  period: Period;
  marketOrGlvTokenAddress: string;
}) {
  const {
    data: firstSnapshotTimestamp,
    isLoading: isLoadingFirstSnapshotTimestamp,
    error: firstSnapshotTimestampError,
  } = useSWR<number | null>(["usePriceFirstSnapshotTimestamp", chainId, marketOrGlvTokenAddress], {
    fetcher: async () => {
      const client = getEvmEnvioGraphClient(chainId);
      const res = await client?.query<PriceQuery>({
        query: INITIAL_PRICES_QUERY,
        variables: {
          chainId,
          tokenAddress: marketOrGlvTokenAddress,
        },
      });

      return res?.data?.prices?.[0]?.snapshotTimestamp ?? null;
    },
  });

  const { data, isLoading, error } = useSWR<PriceSnapshot[]>(
    ["usePriceSnapshots", period.periodStart, period.periodEnd, marketOrGlvTokenAddress],
    {
      fetcher: async () => {
        const client = getEvmEnvioGraphClient(chainId);
        const res = await queryPaginated(
          async (limit, offset) =>
            client
              ?.query<PriceQuery>({
                query: PRICES_QUERY,
                variables: {
                  chainId,
                  fromTimestamp: period.periodStart,
                  tokenAddress: marketOrGlvTokenAddress,
                  limit,
                  offset,
                },
                fetchPolicy: "no-cache",
              })
              .then((response) => response?.data?.prices || []) ?? []
        );

        return res;
      },
    }
  );

  const priceSnapshots = useMemo(() => {
    if (data === undefined || isLoadingFirstSnapshotTimestamp) {
      return [];
    }

    return data?.filter((price) => {
      // omit first 3 days of data
      if (!firstSnapshotTimestamp || price.snapshotTimestamp < firstSnapshotTimestamp + SECONDS_IN_DAY * 3) {
        return false;
      }

      return true;
    });
  }, [data, firstSnapshotTimestamp, isLoadingFirstSnapshotTimestamp]);

  return {
    priceSnapshots,
    ...getRequestState(
      { data, isLoading, error },
      { data: firstSnapshotTimestamp, isLoading: isLoadingFirstSnapshotTimestamp, error: firstSnapshotTimestampError }
    ),
  };
}
