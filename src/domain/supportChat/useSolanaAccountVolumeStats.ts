import useSWR from "swr";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { useChainId } from "lib/chains";
import { getTimePeriodsInSeconds, SECONDS_IN_DAY } from "lib/dates";
import { GMSOL_PRECISION_SCALE } from "sdk/utils/gmsol";
import graphqlFetcher from "sdk/utils/graphqlFetcher";

const PAGE_SIZE = 1000;
// One row per trading day, so a full page is ~3 years of daily trading. Past the limit the volume is unknown
// instead of undercounted.
const MAX_PAGES = 10;

// Perp volume (TradeEvent only) per user and UTC day. The bucket timestamp is the day's 00:00 UTC.
const dailyVolumesQuery = /* GraphQL */ `
  query SolanaAccountDailyVolumes($owner: String!, $before: DateTime!, $offset: Int!, $limit: Int!) {
    userTodayVolumeDailies(
      where: { owner_eq: $owner, timestamp_lt: $before }
      orderBy: [timestamp_ASC, id_ASC]
      offset: $offset
      limit: $limit
    ) {
      timestamp
      todayVolume
    }
  }
`;

// The user's running perp volume for the latest day they traded; `timestamp` is that day's last trade.
const currentDayVolumeQuery = /* GraphQL */ `
  query SolanaAccountCurrentDayVolume($owner: String!) {
    userTodayVolumes(where: { id_eq: $owner }, limit: 1) {
      timestamp
      todayVolume
    }
  }
`;

type DayVolume = { timestamp?: string | null; todayVolume?: string | null };

export type SolanaAccountVolumeStats = {
  totalVolume: bigint;
  last30DaysVolume: bigint;
};

// The Solana SQD stores USD with 20 decimals (GMSOL_PRECISION); the support attributes use GMX's 30.
function parseGmsolUsd(value: unknown): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new Error("Invalid Solana volume value");
  }

  return BigInt(value);
}

function parseDayStart(timestamp: unknown): number {
  const ms = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  if (!Number.isFinite(ms)) {
    throw new Error("Invalid Solana volume timestamp");
  }

  return Math.floor(ms / 1000 / SECONDS_IN_DAY) * SECONDS_IN_DAY;
}

async function fetchDailyVolumes(owner: string, before: string): Promise<DayVolume[]> {
  const rows: DayVolume[] = [];

  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) {
      throw new Error("Solana daily volumes exceed the page limit");
    }

    const res = await graphqlFetcher<{ userTodayVolumeDailies?: DayVolume[] | null } | null>(
      GMSOL_GRAPHQL_URL,
      dailyVolumesQuery,
      { owner, before, offset: page * PAGE_SIZE, limit: PAGE_SIZE }
    );
    const pageRows = res?.userTodayVolumeDailies;
    if (!Array.isArray(pageRows)) {
      throw new Error("Missing Solana daily volumes");
    }

    rows.push(...pageRows);

    if (pageRows.length < PAGE_SIZE) {
      return rows;
    }
  }
}

async function fetchCurrentDayVolume(owner: string): Promise<DayVolume | undefined> {
  const res = await graphqlFetcher<{ userTodayVolumes?: DayVolume[] | null } | null>(
    GMSOL_GRAPHQL_URL,
    currentDayVolumeQuery,
    { owner }
  );
  const rows = res?.userTodayVolumes;
  if (!Array.isArray(rows)) {
    throw new Error("Missing Solana current day volume");
  }

  return rows[0];
}

/**
 * Perp-only (TradeEvent) lifetime and rolling 30-day volume, summed from the SQD's daily aggregates.
 * Any missing or invalid response rejects, so an undercounted volume is never reported.
 */
export async function fetchSolanaAccountVolumeStats(
  owner: string,
  { todayStart, monthStart }: { todayStart: number; monthStart: number }
): Promise<SolanaAccountVolumeStats> {
  const [dailyVolumes, currentDay] = await Promise.all([
    fetchDailyVolumes(owner, new Date(todayStart * 1000).toISOString()),
    fetchCurrentDayVolume(owner),
  ]);

  const days = dailyVolumes.map((row) => ({
    dayStart: parseDayStart(row.timestamp),
    volume: parseGmsolUsd(row.todayVolume),
  }));

  // Today is never in the daily aggregates. Between 00:00 and 00:05 UTC yesterday is not either yet, and its volume
  // is still the current-day row, so that row counts whenever its day has no daily aggregate.
  if (currentDay) {
    const dayStart = parseDayStart(currentDay.timestamp);
    if (!days.some((day) => day.dayStart === dayStart)) {
      days.push({ dayStart, volume: parseGmsolUsd(currentDay.todayVolume) });
    }
  }

  let totalVolume = 0n;
  let last30DaysVolume = 0n;
  for (const { dayStart, volume } of days) {
    totalVolume += volume;
    if (dayStart >= monthStart) {
      last30DaysVolume += volume;
    }
  }

  return {
    totalVolume: totalVolume * GMSOL_PRECISION_SCALE,
    last30DaysVolume: last30DaysVolume * GMSOL_PRECISION_SCALE,
  };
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
      fetcher: () => {
        const { today, month } = getTimePeriodsInSeconds();
        return fetchSolanaAccountVolumeStats(owner!, { todayStart: today[0], monthStart: month[0] });
      },
      refreshInterval: 0,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    }
  );

  return { data, error, isLoading };
}
