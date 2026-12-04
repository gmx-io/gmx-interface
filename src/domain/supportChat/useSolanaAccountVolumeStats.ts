import useSWR from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { useChainId } from "lib/chains";
import { getTimePeriodsInSeconds } from "lib/dates";
import { GMSOL_PRECISION_SCALE } from "sdk/utils/gmsol";
import graphqlFetcher from "sdk/utils/graphqlFetcher";

const PAGE_SIZE = 1000;
// A trader past this many records in the window gets no 30d value instead of an undercounted one.
const MAX_PAGES = 50;

const totalVolumeQuery = /* GraphQL */ `
  query SolanaAccountTotalVolume($owner: String!) {
    users(where: { owner_eq: $owner }, limit: 1) {
      volume
    }
  }
`;

const volumeRecordsQuery = /* GraphQL */ `
  query SolanaAccountVolumeRecords($owner: String!, $from: DateTime!, $offset: Int!, $limit: Int!) {
    volumeRecords(
      where: { owner_eq: $owner, timestamp_gte: $from }
      orderBy: [timestamp_ASC, id_ASC]
      offset: $offset
      limit: $limit
    ) {
      volume
    }
  }
`;

export type SolanaAccountVolumeStats = {
  totalVolume: bigint;
  /** Undefined when the window holds more records than the page limit. */
  last30DaysVolume: bigint | undefined;
};

// The Solana SQD stores USD with 20 decimals (GMSOL_PRECISION); the support attributes use GMX's 30.
function toGmxUsd(gmsolUsd: string | bigint): bigint {
  return BigInt(gmsolUsd) * GMSOL_PRECISION_SCALE;
}

export async function fetchSolanaAccountVolumeStats(
  owner: string,
  fromSeconds: number
): Promise<SolanaAccountVolumeStats> {
  const from = new Date(fromSeconds * 1000).toISOString();

  const totalRes = await graphqlFetcher<{ users: Array<{ volume: string }> }>(GMSOL_GRAPHQL_URL, totalVolumeQuery, {
    owner,
  });
  // An owner without a user row has never traded.
  const totalVolume = toGmxUsd(totalRes?.users?.[0]?.volume ?? "0");

  let last30DaysVolume = 0n;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) {
      // The total is still exact; only the 30d sum would be undercounted.
      return { totalVolume, last30DaysVolume: undefined };
    }

    const res = await graphqlFetcher<{ volumeRecords: Array<{ volume: string }> }>(
      GMSOL_GRAPHQL_URL,
      volumeRecordsQuery,
      { owner, from, offset: page * PAGE_SIZE, limit: PAGE_SIZE }
    );
    const records = res?.volumeRecords;
    if (!records) {
      throw new Error("Missing Solana volume records");
    }

    for (const record of records) {
      last30DaysVolume += BigInt(record.volume);
    }

    if (records.length < PAGE_SIZE) {
      break;
    }
  }

  return { totalVolume, last30DaysVolume: toGmxUsd(last30DaysVolume) };
}

/** Same 30-day window as the EVM account stats. Fetched once per account: attributes are not refreshed continuously. */
export function useSolanaAccountVolumeStats(owner: string | undefined, { enabled }: { enabled: boolean }) {
  const { networkId } = useChainId();
  const isActive = enabled && getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId) && Boolean(owner);

  const { data, error, isLoading } = useSWR<SolanaAccountVolumeStats>(
    isActive ? ["supportChatSolanaVolumeStats", owner] : null,
    {
      fetcher: () => fetchSolanaAccountVolumeStats(owner!, getTimePeriodsInSeconds().month[0]),
      refreshInterval: 0,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    }
  );

  return { data, error, isLoading };
}
