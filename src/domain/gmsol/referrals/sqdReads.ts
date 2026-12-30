import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import {
  GMSOL_GT_SQD_ENDPOINT,
  GMSOL_MAIN_SQD_ENDPOINT,
  GMSOL_REFERRAL_QUOTA_START_ISO,
} from "config/gmsol/referrals";
import { getGmsolUserAddress } from "domain/gmsol/transactions/addresses";
import { createAnySignal } from "lib/abortSignalHelpers";
import { SECONDS_IN_DAY } from "lib/dates";
import { gmsolUsdToAppUsd } from "sdk/utils/gmsol";

import type {
  SolanaReferee,
  SolanaReferralActivity,
  SolanaTraderPoint,
} from "components/Referrals/Solana/solanaReferralsTypes";

const SQD_REQUEST_TIMEOUT_MS = 15_000;
const VOLUME_PAGE_SIZE = 1_000;
const REWARD_PAGE_SIZE = 500;
const REWARD_SOURCE_BATCH_SIZE = 200;
const SET_REFERRERS_PAGE_SIZE = 500;
const LAST_TRADE_BATCH_SIZE = 50;
const AFFILIATE_ACTIVITY_LOOKBACK_DAYS = 91;
const ACTIVE_REFEREE_WINDOW_DAYS = 7;
const HOUR_SECONDS = 3_600;

const NON_TRADE_VOLUME_EVENT_TYPES = new Set(["SwapExecuted", "DepositExecuted", "WithdrawalExecuted"]);

type GraphQlEnvelope<T> = {
  data?: T;
  errors?: Array<{ message?: string }>;
};

export type GmsolAffiliateSqdStats = {
  totalReferrals: number;
  activeReferrals: number;
  activity: SolanaReferralActivity[];
  /** Last trade times come from `fetchGmsolRefereesLatestTrades`, read on their own */
  referees: Omit<SolanaReferee, "lastTradeAt">[];
};

export async function postSqdGraphql<T>({
  endpoint,
  query,
  variables,
  signal,
}: {
  endpoint: string;
  query: string;
  variables?: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<T> {
  const timeoutSignal = AbortSignal.timeout(SQD_REQUEST_TIMEOUT_MS);
  const abortSignal = signal ? createAnySignal([signal, timeoutSignal]) : timeoutSignal;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(variables ? { query, variables } : { query }),
    signal: abortSignal,
  });

  if (!response.ok) {
    throw new Error(`SQD GraphQL HTTP ${response.status}`);
  }

  const json = (await response.json()) as GraphQlEnvelope<T>;
  if (json.errors && json.errors.length > 0) {
    throw new Error(json.errors.map((err) => err.message ?? "Unknown GraphQL error").join("; "));
  }
  if (!json.data) {
    throw new Error("SQD GraphQL returned empty data");
  }

  return json.data;
}

/**
 * Parses SQD timestamps (numeric Unix seconds/ms or ISO strings) into Unix seconds.
 * Zoneless ISO strings (e.g. `"2026-10-30T01:00:00.000"`) are interpreted as UTC.
 */
export function parseSqdUtcSeconds(raw: string | number): number {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      throw new Error(`Invalid SQD timestamp: ${String(raw)}`);
    }
    return raw > 10_000_000_000 ? Math.floor(raw / 1000) : Math.floor(raw);
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Empty SQD timestamp");
  }

  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return num > 10_000_000_000 ? Math.floor(num / 1000) : num;
  }

  const hasZone = /Z$|[+-]\d{2}:?\d{2}$/i.test(trimmed);
  const parsedMs = Date.parse(hasZone ? trimmed : `${trimmed}Z`);
  if (!Number.isFinite(parsedMs)) {
    throw new Error(`Invalid SQD timestamp: ${raw}`);
  }
  return Math.floor(parsedMs / 1000);
}

type RawVolumeRecord = {
  id: string;
  timestamp: string;
  eventType?: string | null;
  volume: string;
};

/**
 * The trader's whole hourly volume history plus where the next refresh resumes.
 * `resumeFromHour` is the hour of the newest record seen: SQD indexes blocks in order, so a refresh only
 * reads that hour and later instead of the whole history.
 */
export type GmsolTraderVolumeHistory = {
  owner: string;
  points: SolanaTraderPoint[];
  resumeFromHour: number | undefined;
};

const TRADER_VOLUME_QUERY = `
  query SolanaTraderVolume($owner: String!, $excludedTypes: [String!]!, $since: DateTime!, $cursor: String!, $limit: Int!) {
    volumeRecords(
      where: { owner_eq: $owner, eventType_not_in: $excludedTypes, timestamp_gte: $since, id_gt: $cursor }
      orderBy: id_ASC
      limit: $limit
    ) {
      id
      timestamp
      eventType
      volume
    }
  }
`;

/**
 * Reads hourly leverage volume in 30-decimal USD. With `previous` (same owner), only records from
 * `previous.resumeFromHour` on are read and that hour and later are recomputed; older hours are kept.
 */
export async function fetchGmsolTraderVolumeHistory({
  owner,
  previous,
  signal,
}: {
  owner: string;
  previous?: GmsolTraderVolumeHistory;
  signal?: AbortSignal;
}): Promise<GmsolTraderVolumeHistory> {
  const resumeFromHour = previous?.owner === owner ? previous.resumeFromHour : undefined;
  const excludedTypes = [...NON_TRADE_VOLUME_EVENT_TYPES];
  const volumeByHour = new Map<number, bigint>();
  let maxRecordSeconds: number | undefined;

  if (resumeFromHour !== undefined && previous) {
    for (const point of previous.points) {
      if (point.timestamp < resumeFromHour) {
        volumeByHour.set(point.timestamp, point.volumeUsd);
      }
    }
  }

  const since = new Date((resumeFromHour ?? 0) * 1000).toISOString();
  let cursor = "";

  for (;;) {
    const { volumeRecords } = await postSqdGraphql<{ volumeRecords: RawVolumeRecord[] }>({
      endpoint: GMSOL_MAIN_SQD_ENDPOINT,
      query: TRADER_VOLUME_QUERY,
      variables: {
        owner,
        excludedTypes,
        since,
        cursor,
        limit: VOLUME_PAGE_SIZE,
      },
      signal,
    });

    if (volumeRecords.length === 0) {
      break;
    }

    for (const record of volumeRecords) {
      const recordSeconds = parseSqdUtcSeconds(record.timestamp);
      maxRecordSeconds = maxRecordSeconds === undefined ? recordSeconds : Math.max(maxRecordSeconds, recordSeconds);

      if (record.eventType && NON_TRADE_VOLUME_EVENT_TYPES.has(record.eventType)) {
        continue;
      }
      const rawVolume = BigInt(record.volume);
      if (rawVolume <= 0n) {
        continue;
      }
      const hourBucket = Math.floor(recordSeconds / HOUR_SECONDS) * HOUR_SECONDS;
      const volumeUsd30 = gmsolUsdToAppUsd(rawVolume);
      volumeByHour.set(hourBucket, (volumeByHour.get(hourBucket) ?? 0n) + volumeUsd30);
    }

    const nextCursor = volumeRecords[volumeRecords.length - 1]!.id;
    if (nextCursor <= cursor) {
      throw new Error("SQD volumeRecords pagination cursor did not advance");
    }
    if (volumeRecords.length < VOLUME_PAGE_SIZE) {
      break;
    }
    cursor = nextCursor;
  }

  const points = Array.from(volumeByHour, ([timestamp, volumeUsd]) => ({
    timestamp,
    volumeUsd,
    discountsUsd: 0n,
  })).sort((a, b) => a.timestamp - b.timestamp);

  return {
    owner,
    points,
    resumeFromHour:
      maxRecordSeconds !== undefined ? Math.floor(maxRecordSeconds / HOUR_SECONDS) * HOUR_SECONDS : resumeFromHour,
  };
}

type RawGtSqdRewardRecord = {
  id: string;
  timestamp: string;
  refereeOwner: string;
  rewardAmount: string;
  sellableQuota: string | null;
};

type RawMainGtUpdate = {
  id: string;
  timestamp: string;
  receiverDelta: string;
};

type RawMainGtRewardSource = {
  id: string;
  source: string;
};

type RawSetReferrer = {
  id: string;
  owner: string;
  timestamp: string | number | null;
};

const GT_SQD_REFERRAL_REWARDS_QUERY = `
  query GtSqdReferralRewards($where: ReferralRewardRecordWhereInput!, $limit: Int!) {
    referralRewardRecords(where: $where, orderBy: id_ASC, limit: $limit) {
      id
      timestamp
      refereeOwner
      rewardAmount
      sellableQuota
    }
  }
`;

const MAIN_SQD_HISTORICAL_REWARDS_QUERY = `
  query MainSqdHistoricalReferralRewards($where: GtUpdatedWhereInput!, $limit: Int!) {
    gtUpdateds(where: $where, orderBy: id_ASC, limit: $limit) {
      id
      timestamp
      receiverDelta
    }
  }
`;

const MAIN_SQD_REWARD_SOURCES_QUERY = `
  query MainSqdReferralSources($ids: [String!]!, $limit: Int!) {
    gtRewardRecords(where: { id_in: $ids, sourceKind_eq: "referral" }, limit: $limit) {
      id
      source
    }
  }
`;

const MAIN_SQD_SET_REFERRERS_QUERY = `
  query MainSqdSetReferrers($referrerUser: String!, $cursor: String!, $limit: Int!) {
    setReferrers(where: { referrerUser_eq: $referrerUser, id_gt: $cursor }, orderBy: id_ASC, limit: $limit) {
      id
      owner
      timestamp
    }
  }
`;

async function fetchAffiliateActivityWindow({
  owner,
  sinceIso,
  untilIso,
  signal,
}: {
  owner: string;
  sinceIso: string;
  untilIso: string;
  signal?: AbortSignal;
}): Promise<SolanaReferralActivity[]> {
  const byId = new Map<string, SolanaReferralActivity>();

  let cursor = "";
  const gtSqdSince = sinceIso > GMSOL_REFERRAL_QUOTA_START_ISO ? sinceIso : GMSOL_REFERRAL_QUOTA_START_ISO;

  if (untilIso > gtSqdSince) {
    for (;;) {
      const { referralRewardRecords } = await postSqdGraphql<{ referralRewardRecords: RawGtSqdRewardRecord[] }>({
        endpoint: GMSOL_GT_SQD_ENDPOINT,
        query: GT_SQD_REFERRAL_REWARDS_QUERY,
        variables: {
          where: {
            receiver_eq: owner,
            store_eq: GMSOL_STORE_ADDRESS,
            timestamp_gte: gtSqdSince,
            timestamp_lt: untilIso,
            id_gt: cursor,
          },
          limit: REWARD_PAGE_SIZE,
        },
        signal,
      });

      for (const record of referralRewardRecords) {
        if (!record.refereeOwner) continue;
        byId.set(record.id, {
          id: record.id,
          timestamp: parseSqdUtcSeconds(record.timestamp),
          referee: record.refereeOwner,
          gtReward: BigInt(record.rewardAmount),
          sellableQuota: record.sellableQuota === null ? undefined : BigInt(record.sellableQuota),
        });
      }

      if (referralRewardRecords.length < REWARD_PAGE_SIZE) {
        break;
      }
      const nextCursor = referralRewardRecords[referralRewardRecords.length - 1]!.id;
      if (nextCursor <= cursor) {
        throw new Error("GT SQD referralRewardRecords pagination cursor did not advance");
      }
      cursor = nextCursor;
    }
  }

  if (sinceIso < GMSOL_REFERRAL_QUOTA_START_ISO) {
    cursor = "";
    const preQuotaUntil = untilIso < GMSOL_REFERRAL_QUOTA_START_ISO ? untilIso : GMSOL_REFERRAL_QUOTA_START_ISO;

    for (;;) {
      const { gtUpdateds } = await postSqdGraphql<{ gtUpdateds: RawMainGtUpdate[] }>({
        endpoint: GMSOL_MAIN_SQD_ENDPOINT,
        query: MAIN_SQD_HISTORICAL_REWARDS_QUERY,
        variables: {
          where: {
            receiver_eq: owner,
            kind_eq: "Reward",
            timestamp_gte: sinceIso,
            timestamp_lt: preQuotaUntil,
            id_gt: cursor,
          },
          limit: REWARD_PAGE_SIZE,
        },
        signal,
      });

      for (let offset = 0; offset < gtUpdateds.length; offset += REWARD_SOURCE_BATCH_SIZE) {
        const batch = gtUpdateds.slice(offset, offset + REWARD_SOURCE_BATCH_SIZE);
        const { gtRewardRecords } = await postSqdGraphql<{ gtRewardRecords: RawMainGtRewardSource[] }>({
          endpoint: GMSOL_MAIN_SQD_ENDPOINT,
          query: MAIN_SQD_REWARD_SOURCES_QUERY,
          variables: {
            ids: batch.map((item) => item.id),
            limit: REWARD_SOURCE_BATCH_SIZE,
          },
          signal,
        });

        const sourceById = new Map(gtRewardRecords.map((item) => [item.id, item.source]));
        for (const item of batch) {
          const referee = sourceById.get(item.id);
          if (!referee || byId.has(item.id)) {
            continue;
          }
          const delta = BigInt(item.receiverDelta);
          byId.set(item.id, {
            id: item.id,
            timestamp: parseSqdUtcSeconds(item.timestamp),
            referee,
            gtReward: delta < 0n ? -delta : delta,
            sellableQuota: undefined,
          });
        }
      }

      if (gtUpdateds.length < REWARD_PAGE_SIZE) {
        break;
      }
      const nextCursor = gtUpdateds[gtUpdateds.length - 1]!.id;
      if (nextCursor <= cursor) {
        throw new Error("Main SQD gtUpdateds pagination cursor did not advance");
      }
      cursor = nextCursor;
    }
  }

  return [...byId.values()].sort((left, right) => right.timestamp - left.timestamp || left.id.localeCompare(right.id));
}

async function fetchRefereesJoinTimestamps(
  referrerUserPda: string,
  signal?: AbortSignal
): Promise<Map<string, number>> {
  const joinedByReferee = new Map<string, number>();
  let cursor = "";

  for (;;) {
    const { setReferrers } = await postSqdGraphql<{ setReferrers: RawSetReferrer[] }>({
      endpoint: GMSOL_MAIN_SQD_ENDPOINT,
      query: MAIN_SQD_SET_REFERRERS_QUERY,
      variables: {
        referrerUser: referrerUserPda,
        cursor,
        limit: SET_REFERRERS_PAGE_SIZE,
      },
      signal,
    });

    for (const row of setReferrers) {
      if (!row.owner || row.timestamp === null || row.timestamp === undefined) {
        continue;
      }
      const joinedAt = parseSqdUtcSeconds(row.timestamp);
      const existing = joinedByReferee.get(row.owner);
      if (existing === undefined || joinedAt < existing) {
        joinedByReferee.set(row.owner, joinedAt);
      }
    }

    if (setReferrers.length < SET_REFERRERS_PAGE_SIZE) {
      break;
    }
    const nextCursor = setReferrers[setReferrers.length - 1]!.id;
    if (nextCursor <= cursor) {
      throw new Error("Main SQD setReferrers pagination cursor did not advance");
    }
    cursor = nextCursor;
  }

  return joinedByReferee;
}

function buildBatchLatestTradesQuery(count: number): string {
  const args = Array.from({ length: count }, (_, index) => `$u${index}: String!`).join(", ");
  const fields = Array.from(
    { length: count },
    (_, index) =>
      `t${index}: tradeEvents(limit: 1, orderBy: timestamp_DESC, where: { user_eq: $u${index} }) { timestamp }`
  ).join("\n    ");
  return `query RefereesLatestTrades(${args}) {\n    ${fields}\n  }`;
}

/**
 * Latest trade time (seconds) per referee. Read separately from the affiliate stats, only for the referees
 * the dashboard lists, so a failure here never hides rewards or referral counts.
 */
export async function fetchGmsolRefereesLatestTrades(
  refereeAddresses: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, number>> {
  const latestByReferee = new Map<string, number>();
  if (refereeAddresses.length === 0) {
    return latestByReferee;
  }

  for (let offset = 0; offset < refereeAddresses.length; offset += LAST_TRADE_BATCH_SIZE) {
    const batch = refereeAddresses.slice(offset, offset + LAST_TRADE_BATCH_SIZE);
    const variables = Object.fromEntries(batch.map((addr, index) => [`u${index}`, addr]));
    const result = await postSqdGraphql<Record<string, Array<{ timestamp: string }>>>({
      endpoint: GMSOL_MAIN_SQD_ENDPOINT,
      query: buildBatchLatestTradesQuery(batch.length),
      variables,
      signal,
    });

    batch.forEach((addr, index) => {
      const row = result[`t${index}`]?.[0];
      if (row?.timestamp) {
        latestByReferee.set(addr, parseSqdUtcSeconds(row.timestamp));
      }
    });
  }

  return latestByReferee;
}

export async function fetchGmsolAffiliateSqdStats({
  owner,
  nowMs = Date.now(),
  signal,
}: {
  owner: string;
  nowMs?: number;
  signal?: AbortSignal;
}): Promise<GmsolAffiliateSqdStats> {
  const userPda = await getGmsolUserAddress(owner);
  const nowSeconds = Math.floor(nowMs / 1000);
  const sinceIso = new Date((nowSeconds - AFFILIATE_ACTIVITY_LOOKBACK_DAYS * SECONDS_IN_DAY) * 1000).toISOString();
  const untilIso = new Date((nowSeconds + HOUR_SECONDS) * 1000).toISOString();

  const [activity, joinedByReferee] = await Promise.all([
    fetchAffiliateActivityWindow({ owner, sinceIso, untilIso, signal }),
    fetchRefereesJoinTimestamps(userPda, signal),
  ]);

  // Preserve SolanaAffiliateDashboard's invariant: every referee present in `activity` must also exist in `referees`.
  for (const record of activity) {
    const existingJoined = joinedByReferee.get(record.referee);
    if (existingJoined === undefined || record.timestamp < existingJoined) {
      if (existingJoined === undefined) {
        joinedByReferee.set(record.referee, record.timestamp);
      }
    }
  }

  const allRefereeAddresses = [...joinedByReferee.keys()];

  const activeCutoff = nowSeconds - ACTIVE_REFEREE_WINDOW_DAYS * SECONDS_IN_DAY;
  const activeSet = new Set<string>();
  for (const record of activity) {
    if (record.timestamp >= activeCutoff) {
      activeSet.add(record.referee);
    }
  }

  const referees: GmsolAffiliateSqdStats["referees"] = allRefereeAddresses.map((refereeAddress) => ({
    address: refereeAddress,
    joinedAt: joinedByReferee.get(refereeAddress)!,
  }));

  return {
    totalReferrals: referees.length,
    activeReferrals: activeSet.size,
    activity,
    referees,
  };
}
