import { GMSOL_KNOWN_GT_HOLDERS, GMSOL_MAIN_SQD_ENDPOINT } from "config/gmsol/gtPoints";

import type { GtHistoryAction, GtHistoryItem, GtHolder } from "components/GtPoints/gtPointsTypes";

import { postSqdGraphql } from "./sqdClient";

const GT_REWARD_RECORDS_BATCH_SIZE = 200;
const GT_HISTORY_SCAN_BATCH_SIZE = 100;
const GT_EARNED_SCAN_BATCH_SIZE = 500;
const GT_BURN_SCAN_BATCH_SIZE = 200;
export const TOP_GT_HOLDERS_LIMIT = 1_000;

type RawGtUpdate = {
  id: string;
  timestamp: string;
  receiverDelta: string;
  kind: "Reward" | "Mint" | "Burn";
  receiver: string;
};

type RawGtRewardRecord = {
  id: string;
  sourceKind: string;
};

type RawUserGtInfo = {
  id: string;
  gt: string;
  gtRank: string;
};

export type RawGmsolStakeHistoryRecord = {
  id: string;
  action: "stake" | "unstake";
  lpMint: string;
  amount: bigint;
  timestamp: number;
};

type GtScanCursor = {
  timestamp: string;
  id: string;
};

function parseSqdUnixSeconds(timestamp: string): number {
  if (/^\d+$/.test(timestamp)) {
    const num = Number(timestamp);
    return num > 10_000_000_000 ? Math.floor(num / 1000) : num;
  }
  const parsedMs = Date.parse(timestamp);
  if (!Number.isFinite(parsedMs)) {
    throw new Error(`Invalid SQD timestamp: ${timestamp}`);
  }
  return Math.floor(parsedMs / 1000);
}

function parseAbsBigInt(raw: string): bigint {
  const value = BigInt(raw);
  return value < 0n ? -value : value;
}

function classifyGtUpdate(update: RawGtUpdate, rewardSourceById: ReadonlyMap<string, string>): GtHistoryAction {
  const sourceKind = rewardSourceById.get(update.id);
  if (sourceKind === "referral") return "referralReward";
  if (sourceKind === "custom") return "stakingReward";
  if (update.kind === "Burn") return "gtSale";
  return "tradingReward";
}

function mapRawUpdatesToHistoryItems(
  updates: readonly RawGtUpdate[],
  rewardSourceById: ReadonlyMap<string, string>
): GtHistoryItem[] {
  return updates.map((update) => {
    const action = classifyGtUpdate(update, rewardSourceById);
    const magnitude = parseAbsBigInt(update.receiverDelta);
    return {
      id: update.id,
      action,
      amount: action === "gtSale" ? -magnitude : magnitude,
      timestamp: parseSqdUnixSeconds(update.timestamp),
    };
  });
}

function getUpstreamKinds(selectedActions: readonly GtHistoryAction[]): ("Mint" | "Burn" | "Reward")[] | undefined {
  if (selectedActions.length === 0) return undefined;
  const kinds = new Set<"Mint" | "Burn" | "Reward">();
  for (const action of selectedActions) {
    if (action === "tradingReward") kinds.add("Mint");
    if (action === "gtSale") kinds.add("Burn");
    if (action === "referralReward" || action === "stakingReward") kinds.add("Reward");
  }
  return kinds.size > 0 ? [...kinds] : undefined;
}

function needsClientRewardSubtypeFilter(selectedActions: readonly GtHistoryAction[]): boolean {
  if (selectedActions.length === 0) return false;
  const hasReferral = selectedActions.includes("referralReward");
  const hasStaking = selectedActions.includes("stakingReward");
  return (hasReferral || hasStaking) && !(hasReferral && hasStaking);
}

async function fetchRewardSourceKindsByIds(ids: readonly string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;

  const query = `
    query GtRewardRecordsByIds($ids: [String!]!) {
      gtRewardRecords(where: { id_in: $ids }) {
        id
        sourceKind
      }
    }
  `;

  for (let offset = 0; offset < ids.length; offset += GT_REWARD_RECORDS_BATCH_SIZE) {
    const batchIds = ids.slice(offset, offset + GT_REWARD_RECORDS_BATCH_SIZE);
    const data = await postSqdGraphql<{ gtRewardRecords: RawGtRewardRecord[] }>({
      endpoint: GMSOL_MAIN_SQD_ENDPOINT,
      query,
      variables: { ids: batchIds },
    });
    for (const record of data.gtRewardRecords) {
      map.set(record.id, record.sourceKind);
    }
  }
  return map;
}

async function fetchGtUpdatesCursorBatch({
  owner,
  kinds,
  cursor,
  limit,
}: {
  owner: string;
  kinds: readonly ("Mint" | "Burn" | "Reward")[] | undefined;
  cursor: GtScanCursor | undefined;
  limit: number;
}): Promise<RawGtUpdate[]> {
  const where: Record<string, unknown> = { receiver_eq: owner };
  if (kinds && kinds.length === 1) {
    where.kind_eq = kinds[0];
  } else if (kinds && kinds.length > 1) {
    where.kind_in = kinds;
  }
  if (cursor) {
    where.OR = [
      { timestamp_lt: cursor.timestamp },
      { timestamp_eq: cursor.timestamp, id_lt: cursor.id },
    ];
  }

  const query = `
    query GtUpdatesCursorBatch($where: GtUpdatedWhereInput!, $limit: Int!) {
      gtUpdateds(where: $where, orderBy: [timestamp_DESC, id_DESC], limit: $limit) {
        id
        timestamp
        receiverDelta
        kind
        receiver
      }
    }
  `;

  const data = await postSqdGraphql<{ gtUpdateds: RawGtUpdate[] }>({
    endpoint: GMSOL_MAIN_SQD_ENDPOINT,
    query,
    variables: { where, limit },
  });
  return data.gtUpdateds;
}

export async function fetchGmsolGtHistoryPage({
  owner,
  page,
  pageSize,
  actions,
}: {
  owner: string;
  page: number;
  pageSize: number;
  actions: readonly GtHistoryAction[];
}): Promise<{ items: GtHistoryItem[]; hasMore: boolean }> {
  const kinds = getUpstreamKinds(actions);

  if (needsClientRewardSubtypeFilter(actions)) {
    const skipNeeded = Math.max(0, (page - 1) * pageSize);
    const collected: GtHistoryItem[] = [];
    let skipped = 0;
    let cursor: GtScanCursor | undefined;
    let hasMore = false;
    const allowedSet = new Set(actions);

    let keepScanning = true;
    while (keepScanning) {
      const updates = await fetchGtUpdatesCursorBatch({
        owner,
        kinds,
        cursor,
        limit: GT_HISTORY_SCAN_BATCH_SIZE,
      });
      if (updates.length === 0) break;

      const rewardIds = updates.filter((u) => u.kind === "Reward").map((u) => u.id);
      const rewardMap = await fetchRewardSourceKindsByIds(rewardIds);
      const mapped = mapRawUpdatesToHistoryItems(updates, rewardMap).filter((item) => allowedSet.has(item.action));

      for (const item of mapped) {
        if (skipped < skipNeeded) {
          skipped++;
          continue;
        }
        if (collected.length < pageSize) {
          collected.push(item);
          continue;
        }
        hasMore = true;
        break;
      }

      if (hasMore || updates.length < GT_HISTORY_SCAN_BATCH_SIZE) {
        keepScanning = false;
      } else {
        const last = updates[updates.length - 1]!;
        cursor = { timestamp: last.timestamp, id: last.id };
      }
    }

    return { items: collected, hasMore };
  }

  const offset = Math.max(0, (page - 1) * pageSize);
  const where: Record<string, unknown> = { receiver_eq: owner };
  if (kinds && kinds.length === 1) {
    where.kind_eq = kinds[0];
  } else if (kinds && kinds.length > 1) {
    where.kind_in = kinds;
  }

  const query = `
    query GtUpdatesPage($where: GtUpdatedWhereInput!, $limit: Int!, $offset: Int!) {
      gtUpdateds(where: $where, orderBy: [timestamp_DESC, id_DESC], limit: $limit, offset: $offset) {
        id
        timestamp
        receiverDelta
        kind
        receiver
      }
    }
  `;

  // Fetch pageSize + 1 to detect whether another page exists without an extra count query.
  const data = await postSqdGraphql<{ gtUpdateds: RawGtUpdate[] }>({
    endpoint: GMSOL_MAIN_SQD_ENDPOINT,
    query,
    variables: { where, limit: pageSize + 1, offset },
  });

  const hasMore = data.gtUpdateds.length > pageSize;
  const pageUpdates = data.gtUpdateds.slice(0, pageSize);
  const rewardIds = pageUpdates.filter((u) => u.kind === "Reward").map((u) => u.id);
  const rewardMap = await fetchRewardSourceKindsByIds(rewardIds);

  return {
    items: mapRawUpdatesToHistoryItems(pageUpdates, rewardMap),
    hasMore,
  };
}

/**
 * Calculates whole-history GT totals by action category.
 * On chain, `user.gt.total_minted` accumulates all `mint_to` calls (`Mint` + `Reward`),
 * so subtracting all `Reward` deltas from `onChainTotalMinted` yields exact O(1) `tradingReward`
 * without scanning potentially tens of thousands of individual trade mints.
 */
export async function fetchGmsolGtHistoryTotals({
  owner,
  onChainTotalMinted,
}: {
  owner: string;
  onChainTotalMinted: bigint | undefined;
}): Promise<Record<GtHistoryAction, bigint>> {
  let referralReward = 0n;
  let stakingReward = 0n;
  let allRewardsTotal = 0n;
  let rewardCursor: GtScanCursor | undefined;
  let hasMoreRewards = true;

  while (hasMoreRewards) {
    const batch = await fetchGtUpdatesCursorBatch({
      owner,
      kinds: ["Reward"],
      cursor: rewardCursor,
      limit: GT_EARNED_SCAN_BATCH_SIZE,
    });
    if (batch.length === 0) break;

    const rewardMap = await fetchRewardSourceKindsByIds(batch.map((item) => item.id));
    for (const update of batch) {
      const delta = parseAbsBigInt(update.receiverDelta);
      allRewardsTotal += delta;
      const sourceKind = rewardMap.get(update.id);
      if (sourceKind === "referral") {
        referralReward += delta;
      } else if (sourceKind === "custom") {
        stakingReward += delta;
      }
    }

    hasMoreRewards = batch.length >= GT_EARNED_SCAN_BATCH_SIZE;
    if (hasMoreRewards) {
      const last = batch[batch.length - 1]!;
      rewardCursor = { timestamp: last.timestamp, id: last.id };
    }
  }

  let burnTotal = 0n;
  let burnCursor: GtScanCursor | undefined;
  let hasMoreBurns = true;
  while (hasMoreBurns) {
    const batch = await fetchGtUpdatesCursorBatch({
      owner,
      kinds: ["Burn"],
      cursor: burnCursor,
      limit: GT_BURN_SCAN_BATCH_SIZE,
    });
    if (batch.length === 0) break;
    for (const update of batch) {
      burnTotal += parseAbsBigInt(update.receiverDelta);
    }
    hasMoreBurns = batch.length >= GT_BURN_SCAN_BATCH_SIZE;
    if (hasMoreBurns) {
      const last = batch[batch.length - 1]!;
      burnCursor = { timestamp: last.timestamp, id: last.id };
    }
  }

  let tradingReward = 0n;
  if (onChainTotalMinted !== undefined) {
    tradingReward = onChainTotalMinted > allRewardsTotal ? onChainTotalMinted - allRewardsTotal : 0n;
  } else {
    let mintCursor: GtScanCursor | undefined;
    let hasMoreMints = true;
    while (hasMoreMints) {
      const batch = await fetchGtUpdatesCursorBatch({
        owner,
        kinds: ["Mint"],
        cursor: mintCursor,
        limit: GT_EARNED_SCAN_BATCH_SIZE,
      });
      if (batch.length === 0) break;
      for (const update of batch) {
        tradingReward += parseAbsBigInt(update.receiverDelta);
      }
      hasMoreMints = batch.length >= GT_EARNED_SCAN_BATCH_SIZE;
      if (hasMoreMints) {
        const last = batch[batch.length - 1]!;
        mintCursor = { timestamp: last.timestamp, id: last.id };
      }
    }
  }

  return {
    tradingReward,
    referralReward,
    stakingReward,
    gtSale: burnTotal > 0n ? -burnTotal : 0n,
  };
}

export async function fetchGmsolTopGtHolders(): Promise<GtHolder[]> {
  const query = `
    query TopGtHolders($limit: Int!) {
      userGtInfos(orderBy: gtRank_ASC, limit: $limit) {
        id
        gt
        gtRank
      }
    }
  `;

  const data = await postSqdGraphql<{ userGtInfos: RawUserGtInfo[] }>({
    endpoint: GMSOL_MAIN_SQD_ENDPOINT,
    query,
    variables: { limit: TOP_GT_HOLDERS_LIMIT },
  });

  return data.userGtInfos.map((item, index) => ({
    rank: index + 1,
    address: item.id,
    name: GMSOL_KNOWN_GT_HOLDERS[item.id],
    balance: BigInt(item.gt),
  }));
}

export async function fetchGmsolStakeHistory(owner: string): Promise<RawGmsolStakeHistoryRecord[]> {
  const query = `
    query GetStakeHistory($owner: String!) {
      stakeGmGlvs(orderBy: timestamp_DESC, where: { owner_eq: $owner }, limit: 1000) {
        id
        amount
        lpMint
        timestamp
      }
      unstakeLps(orderBy: timestamp_DESC, where: { owner_eq: $owner }, limit: 1000) {
        id
        amount
        lpMint
        timestamp
      }
    }
  `;

  const data = await postSqdGraphql<{
    stakeGmGlvs: { id: string; amount: string; lpMint: string; timestamp: string }[];
    unstakeLps: { id: string; amount: string; lpMint: string; timestamp: string }[];
  }>({
    endpoint: GMSOL_MAIN_SQD_ENDPOINT,
    query,
    variables: { owner },
  });

  return [
    ...data.stakeGmGlvs.map((item) => ({
      id: `stake:${item.id}`,
      action: "stake" as const,
      lpMint: item.lpMint,
      amount: BigInt(item.amount),
      timestamp: parseSqdUnixSeconds(item.timestamp),
    })),
    ...data.unstakeLps.map((item) => ({
      id: `unstake:${item.id}`,
      action: "unstake" as const,
      lpMint: item.lpMint,
      amount: BigInt(item.amount),
      timestamp: parseSqdUnixSeconds(item.timestamp),
    })),
  ].sort((a, b) => b.timestamp - a.timestamp);
}
