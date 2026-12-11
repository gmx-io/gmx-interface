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
  /** Undefined when the 30d query fails or the window holds more records than the page limit. */
  last30DaysVolume: bigint | undefined;
};

// The Solana SQD stores USD with 20 decimals (GMSOL_PRECISION); the support attributes use GMX's 30.
function parseGmsolUsd(value: unknown): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new Error("Invalid Solana volume value");
  }

  return BigInt(value);
}

function toGmxUsd(gmsolUsd: bigint): bigint {
  return gmsolUsd * GMSOL_PRECISION_SCALE;
}

export async function fetchSolanaAccountVolumeStats(
  owner: string,
  fromSeconds: number
): Promise<SolanaAccountVolumeStats> {
  const from = new Date(fromSeconds * 1000).toISOString();

  const totalRes = await graphqlFetcher<{ users?: Array<{ volume?: string }> | null } | null>(
    GMSOL_GRAPHQL_URL,
    totalVolumeQuery,
    {
      owner,
    }
  );
  const users = totalRes?.users;
  if (!Array.isArray(users)) {
    throw new Error("Missing Solana user volume");
  }
  // An owner without a user row has never traded.
  const totalVolume = users.length === 0 ? 0n : toGmxUsd(parseGmsolUsd(users[0]?.volume));

  // A failed or truncated 30d sum leaves only that value (and the Tier) unavailable; the total is still exact.
  let last30DaysVolume: bigint | undefined;
  try {
    last30DaysVolume = await fetchLast30DaysVolume(owner, from);
  } catch {
    last30DaysVolume = undefined;
  }

  return { totalVolume, last30DaysVolume };
}

/** Undefined past the page limit, where the sum would be undercounted. */
async function fetchLast30DaysVolume(owner: string, from: string): Promise<bigint | undefined> {
  let last30DaysVolume = 0n;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) {
      return undefined;
    }

    const res = await graphqlFetcher<{ volumeRecords?: Array<{ volume?: string }> | null } | null>(
      GMSOL_GRAPHQL_URL,
      volumeRecordsQuery,
      { owner, from, offset: page * PAGE_SIZE, limit: PAGE_SIZE }
    );
    const records = res?.volumeRecords;
    if (!Array.isArray(records)) {
      throw new Error("Missing Solana volume records");
    }

    for (const record of records) {
      last30DaysVolume += parseGmsolUsd(record?.volume);
    }

    if (records.length < PAGE_SIZE) {
      break;
    }
  }

  return toGmxUsd(last30DaysVolume);
}

/** Same 30-day window as the EVM account stats. Fetched once per chat session: attributes are not refreshed continuously. */
export function useSolanaAccountVolumeStats(
  owner: string | undefined,
  { enabled, sessionKey }: { enabled: boolean; sessionKey: string | number | undefined }
) {
  const { networkId } = useChainId();
  const isActive =
    enabled && getIsSolanaNetworkEnabled() && isSolanaNetwork(networkId) && Boolean(owner) && sessionKey !== undefined;

  const { data, error, isLoading } = useSWR<SolanaAccountVolumeStats>(
    isActive ? ["supportChatSolanaVolumeStats", owner, sessionKey] : null,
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
