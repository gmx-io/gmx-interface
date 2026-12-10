import {
  GMSOL_BUYBACK_NETWORK,
  GMSOL_BUYBACK_SEASON_2,
  GMSOL_BUYBACK_SEASON_ID,
  GMSOL_GT_SQD_ENDPOINT,
} from "config/gmsol/gtPoints";
import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";

import type { GtBuybackHistoryPoint, GtBuybackPool } from "components/GtPoints/gtPointsTypes";

import { postSqdGraphql } from "./sqdClient";

const USD_DECIMALS = 30;
const DEFAULT_BUYBACK_VALUE_DECIMALS = 20;
const DEFAULT_GT_DECIMALS = 7;
const SECONDS_PER_DAY = 86_400;

const QUOTA_WATERMARK_ID = `${GMSOL_BUYBACK_NETWORK}-global-${GMSOL_BUYBACK_SEASON_ID}`;
const SELL_REQUEST_WATERMARK_ID = `${GMSOL_BUYBACK_NETWORK}-global`;

export type RawGtBuybackQuotaWatermark = {
  id: string;
  network: string;
  store: string;
  seasonId: string;
  processedThroughSlot: number;
  completedWatermarkSlot: number;
  isReady: boolean;
  pendingAssociationCount: number;
  totalContributionsCount: number;
  boundaryStartSlot: number;
  boundaryEndSlot: number | null;
  isSealed: boolean;
  sealedAtSlot: number | null;
  authorityCompletedThroughSlot: number;
  authorityStallReason: string | null;
  authorityStallAtSlot: number | null;
  authorityStallSourceId: string | null;
};

export type RawGtBuybackSellRequestWatermark = {
  id: string;
  network: string;
  finalizedProcessedThroughSlot: number;
  attributionCompletedThroughSlot: number;
  attributionStallReason: string | null;
  attributionStallAtSlot: number | null;
  attributionStallSourceId: number | string | null;
};

export type RawGtBuybackSellQuota = {
  id: string;
  cumulativeEarnedGt: string;
  cumulativeSellQuota: string;
  updatedAtSlot: number;
};

export type RawGtBuybackSellQuotaSnapshot = {
  id: string;
  mintSlot: number;
  cumulativeEarnedGt: string;
  cumulativeSellQuota: string;
  processedThroughSlot: number;
};

export type RawGtBuybackUserSrState = {
  id: string;
  authoritativeNonce: string;
  selledRaw: string;
  lastQuotaReferenceSlot: number | null;
  updatedAtSlot: number;
};

export type GmsolBuybackReadiness =
  | "ready"
  | "quota-not-ready"
  | "quota-stalled"
  | "sell-request-not-ready"
  | "sell-request-stalled"
  | "reference-slot-not-ready";

export type GmsolBuybackSellContext = {
  quotaWatermark: RawGtBuybackQuotaWatermark | null;
  sellRequestWatermark: RawGtBuybackSellRequestWatermark | null;
  sellQuota: RawGtBuybackSellQuota | null;
  sellQuotaSnapshot: RawGtBuybackSellQuotaSnapshot | null;
  userSrState: RawGtBuybackUserSrState | null;
  referenceSlot: number;
  referenceSlotMin: number;
  referenceSlotMax: number;
  referenceSlotReady: boolean;
  readiness: GmsolBuybackReadiness;
  earnedQuotaRaw: bigint;
  soldRaw: bigint;
  remainingQuotaRaw: bigint;
};

type RawGtBuybackPool = {
  status: string;
  reason: string | null;
  lifecycle: string;
  periodId: string;
  gtExchangeVault: string;
  completeThroughSlot: number;
  timeWindowIndex: string | number | null;
  timeWindowSeconds: string | number | null;
  cutoffTimestamp: string | null;
  maxBuybackValueRaw: string | null;
  queuedGtRaw: string | null;
  mintingCostRaw: string | null;
  estimatedBuybackPriceRaw: string | null;
  estimatedBuybackValueRaw: string | null;
  gtDecimals: number;
  usdcDecimals: number;
  valueDecimals: number;
};

type RawGtBuybackSrDecision = {
  id: string;
  authorityEffectiveSlot: number;
  sr: { id: string; amountRaw: string } | null;
};

export type RawGtBuybackSettlement = {
  id: string;
  store: string;
  gtExchangeVault: string;
  slot: number;
  timestamp: string;
  finalGtQuantity: string | null;
  realBuybackPrice: string | null;
  realBuybackValue: string | null;
  mintingCost: string | null;
};

export type RawGtRentSellRequest = {
  exchange: string;
  gtExchangeVault: string;
  slot: number;
  nonce: string;
  amountRaw: string;
};

function scaleToUsd30(raw: string, sourceDecimals: number): bigint {
  const amount = BigInt(raw);
  const diff = USD_DECIMALS - sourceDecimals;
  return diff >= 0 ? amount * 10n ** BigInt(diff) : amount / 10n ** BigInt(-diff);
}

/**
 * Converts a protocol unit price (`valueDecimals` USD per smallest GT unit) to 30-decimal USD per whole GT.
 */
function scaleUnitPriceToUsd30(raw: string, gtDecimals: number, valueDecimals: number): bigint {
  const unitPrice = BigInt(raw);
  const diff = USD_DECIMALS - valueDecimals + gtDecimals;
  return diff >= 0 ? unitPrice * 10n ** BigInt(diff) : unitPrice / 10n ** BigInt(-diff);
}

export function getBuybackWindowEndSeconds(
  timeWindowIndex: string | number | null,
  timeWindowSeconds: string | number | null
): number | undefined {
  if (timeWindowIndex == null || timeWindowSeconds == null || timeWindowIndex === "" || timeWindowSeconds === "") {
    return undefined;
  }
  const index = Number(timeWindowIndex);
  const seconds = Number(timeWindowSeconds);
  const end = (index + 1) * seconds;
  return Number.isSafeInteger(index) &&
    index >= 0 &&
    Number.isSafeInteger(seconds) &&
    seconds > 0 &&
    Number.isSafeInteger(end)
    ? end
    : undefined;
}

function rawIntegerToNumber(raw: string | number | null | undefined, decimals: number): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (!Number.isInteger(decimals) || decimals < 0) return null;
  const text = typeof raw === "number" ? String(raw) : raw.trim();
  if (!/^\d+$/.test(text)) return null;
  const padded = text.padStart(decimals + 1, "0");
  const splitAt = padded.length - decimals;
  const value = Number(`${padded.slice(0, splitAt)}.${padded.slice(splitAt)}`);
  return Number.isFinite(value) ? value : null;
}

const CURRENT_GT_BUYBACK_POOL_QUERY = `
  query CurrentGtBuybackPool($network: String!, $store: String!) {
    currentGtBuybackPool(network: $network, store: $store) {
      status
      reason
      lifecycle
      periodId
      gtExchangeVault
      completeThroughSlot
      timeWindowIndex
      timeWindowSeconds
      cutoffTimestamp
      maxBuybackValueRaw
      queuedGtRaw
      mintingCostRaw
      estimatedBuybackPriceRaw
      estimatedBuybackValueRaw
      gtDecimals
      usdcDecimals
      valueDecimals
    }
  }
`;

const CURRENT_OWNER_QUEUED_SR_QUERY = `
  query CurrentOwnerQueuedSr(
    $network: String!
    $store: String!
    $owner: String!
    $vault: String!
    $cutoff: Int!
    $limit: Int!
    $offset: Int!
  ) {
    srDecisions(
      where: {
        network_eq: $network
        store_eq: $store
        owner_eq: $owner
        gtExchangeVault_eq: $vault
        isAuthoritative_eq: true
        authorityEffectiveSlot_lte: $cutoff
      }
      orderBy: [authorityEffectiveSlot_ASC, id_ASC]
      limit: $limit
      offset: $offset
    ) {
      id
      authorityEffectiveSlot
      sr {
        id
        amountRaw
      }
    }
  }
`;

export type GmsolBuybackPoolOverview = {
  pool: (GtBuybackPool & { mintingPriceUsd?: bigint }) | undefined;
  participation: { queuedGt: bigint; estProceedsUsd: bigint } | undefined;
  gtDecimals: number;
  valueDecimals: number;
};

export async function fetchGmsolBuybackPoolAndParticipation(
  owner: string | undefined
): Promise<GmsolBuybackPoolOverview> {
  const poolData = await postSqdGraphql<{ currentGtBuybackPool: RawGtBuybackPool | null }>({
    endpoint: GMSOL_GT_SQD_ENDPOINT,
    query: CURRENT_GT_BUYBACK_POOL_QUERY,
    variables: {
      network: GMSOL_BUYBACK_NETWORK,
      store: GMSOL_STORE_ADDRESS,
    },
  });

  const rawPool = poolData.currentGtBuybackPool;
  const gtDecimals = rawPool?.gtDecimals ?? DEFAULT_GT_DECIMALS;
  const valueDecimals = rawPool?.valueDecimals ?? DEFAULT_BUYBACK_VALUE_DECIMALS;

  if (!rawPool || rawPool.status !== "READY" || rawPool.lifecycle !== "OPEN") {
    return { pool: undefined, participation: undefined, gtDecimals, valueDecimals };
  }

  const nextBuybackAt = getBuybackWindowEndSeconds(rawPool.timeWindowIndex, rawPool.timeWindowSeconds);
  if (
    !rawPool.maxBuybackValueRaw ||
    !rawPool.queuedGtRaw ||
    !rawPool.estimatedBuybackPriceRaw ||
    nextBuybackAt === undefined
  ) {
    return { pool: undefined, participation: undefined, gtDecimals, valueDecimals };
  }

  const pool: GtBuybackPool & { mintingPriceUsd?: bigint } = {
    maxBuybackUsd: scaleToUsd30(rawPool.maxBuybackValueRaw, rawPool.usdcDecimals),
    queuedGt: BigInt(rawPool.queuedGtRaw),
    estPriceUsd: scaleUnitPriceToUsd30(rawPool.estimatedBuybackPriceRaw, rawPool.gtDecimals, rawPool.valueDecimals),
    nextBuybackAt,
    mintingPriceUsd: rawPool.mintingCostRaw
      ? scaleUnitPriceToUsd30(rawPool.mintingCostRaw, rawPool.gtDecimals, rawPool.valueDecimals)
      : undefined,
  };

  if (!owner) {
    return { pool, participation: undefined, gtDecimals, valueDecimals };
  }

  const decisions: RawGtBuybackSrDecision[] = [];
  const limit = 1_000;
  for (let offset = 0; ; offset += limit) {
    const res = await postSqdGraphql<{ srDecisions: RawGtBuybackSrDecision[] }>({
      endpoint: GMSOL_GT_SQD_ENDPOINT,
      query: CURRENT_OWNER_QUEUED_SR_QUERY,
      variables: {
        network: GMSOL_BUYBACK_NETWORK,
        store: GMSOL_STORE_ADDRESS,
        owner,
        vault: rawPool.gtExchangeVault,
        cutoff: rawPool.completeThroughSlot,
        limit,
        offset,
      },
    });
    decisions.push(...res.srDecisions);
    if (res.srDecisions.length < limit) break;
  }

  const hasInvalidDecision = decisions.some((d) => !d.sr || !/^\d+$/.test(d.sr.amountRaw));
  if (hasInvalidDecision) {
    return { pool, participation: undefined, gtDecimals, valueDecimals };
  }

  const userQueuedGt = decisions.reduce((sum, d) => sum + BigInt(d.sr?.amountRaw ?? "0"), 0n);
  const globalQueuedGt = BigInt(rawPool.queuedGtRaw);

  if (globalQueuedGt === 0n) {
    return {
      pool,
      participation: userQueuedGt === 0n ? { queuedGt: 0n, estProceedsUsd: 0n } : undefined,
      gtDecimals,
      valueDecimals,
    };
  }

  if (userQueuedGt > globalQueuedGt || !rawPool.estimatedBuybackValueRaw) {
    return { pool, participation: undefined, gtDecimals, valueDecimals };
  }

  const decimalDelta = rawPool.valueDecimals - rawPool.usdcDecimals;
  const valueUnit = decimalDelta >= 0 ? 10n ** BigInt(decimalDelta) : 1n;
  const estimatedTotalUsdcRaw = BigInt(rawPool.estimatedBuybackValueRaw) / valueUnit;
  const estimatedProceedsUsdcRaw = decisions.reduce(
    (sum, d) => sum + (estimatedTotalUsdcRaw * BigInt(d.sr?.amountRaw ?? "0")) / globalQueuedGt,
    0n
  );

  return {
    pool,
    participation: {
      queuedGt: userQueuedGt,
      estProceedsUsd: scaleToUsd30(estimatedProceedsUsdcRaw.toString(), rawPool.usdcDecimals),
    },
    gtDecimals,
    valueDecimals,
  };
}

const CURRENT_SELL_CONTEXT_QUERY = `
  query CurrentSellContext(
    $quotaWatermarkId: String!
    $sellRequestWatermarkId: String!
    $network: String!
    $store: String!
    $seasonId: String!
    $owner: String!
    $referrerUser: String!
    $referenceSlot: Int!
  ) {
    quotaWatermarkById(id: $quotaWatermarkId) {
      id
      network
      store
      seasonId
      processedThroughSlot
      completedWatermarkSlot
      isReady
      pendingAssociationCount
      totalContributionsCount
      boundaryStartSlot
      boundaryEndSlot
      isSealed
      sealedAtSlot
      authorityCompletedThroughSlot
      authorityStallReason
      authorityStallAtSlot
      authorityStallSourceId
    }
    sellRequestWatermarkById(id: $sellRequestWatermarkId) {
      id
      network
      finalizedProcessedThroughSlot
      attributionCompletedThroughSlot
      attributionStallReason
      attributionStallAtSlot
      attributionStallSourceId
    }
    sellQuota(
      where: {
        network_eq: $network
        store_eq: $store
        seasonId_eq: $seasonId
        referrerUser_eq: $referrerUser
      }
      limit: 1
    ) {
      id
      cumulativeEarnedGt
      cumulativeSellQuota
      updatedAtSlot
    }
    sellQuotaSnapshots(
      where: {
        network_eq: $network
        store_eq: $store
        seasonId_eq: $seasonId
        referrerUser_eq: $referrerUser
        mintSlot_lte: $referenceSlot
      }
      orderBy: [mintSlot_DESC]
      limit: 1
    ) {
      id
      mintSlot
      cumulativeEarnedGt
      cumulativeSellQuota
      processedThroughSlot
    }
    userSrStates(
      where: {
        network_eq: $network
        store_eq: $store
        seasonId_eq: $seasonId
        owner_eq: $owner
      }
      limit: 1
    ) {
      id
      authoritativeNonce
      selledRaw
      lastQuotaReferenceSlot
      updatedAtSlot
    }
  }
`;

type RawSellContextResponse = {
  quotaWatermarkById: RawGtBuybackQuotaWatermark | null;
  sellRequestWatermarkById: RawGtBuybackSellRequestWatermark | null;
  sellQuota: RawGtBuybackSellQuota[];
  sellQuotaSnapshots: RawGtBuybackSellQuotaSnapshot[];
  userSrStates: RawGtBuybackUserSrState[];
};

function getReferenceSlotBounds(raw: RawSellContextResponse) {
  const watermark = raw.quotaWatermarkById;
  const userState = raw.userSrStates[0] ?? null;
  const minReferenceSlot =
    !userState || userState.authoritativeNonce === "0"
      ? (watermark?.boundaryStartSlot ?? 0)
      : Math.max(watermark?.boundaryStartSlot ?? 0, userState.lastQuotaReferenceSlot ?? 0);
  const completedThroughSlot = Math.min(
    watermark?.completedWatermarkSlot ?? 0,
    watermark?.authorityCompletedThroughSlot ?? 0,
    raw.sellRequestWatermarkById?.finalizedProcessedThroughSlot ?? 0,
    raw.sellRequestWatermarkById?.attributionCompletedThroughSlot ?? 0
  );
  const maxReferenceSlot = Math.min(
    watermark?.completedWatermarkSlot ?? 0,
    watermark?.boundaryEndSlot == null ? (watermark?.completedWatermarkSlot ?? 0) : watermark.boundaryEndSlot - 1
  );
  return { minReferenceSlot, maxReferenceSlot, completedThroughSlot };
}

function getBuybackReadiness(raw: RawSellContextResponse, referenceSlotReady: boolean): GmsolBuybackReadiness {
  const quotaWatermark = raw.quotaWatermarkById;
  const sellRequestWatermark = raw.sellRequestWatermarkById;
  if (
    quotaWatermark?.authorityStallReason ||
    quotaWatermark?.authorityStallAtSlot != null ||
    quotaWatermark?.authorityStallSourceId
  ) {
    return "quota-stalled";
  }
  if (
    sellRequestWatermark?.attributionStallReason ||
    sellRequestWatermark?.attributionStallAtSlot != null ||
    sellRequestWatermark?.attributionStallSourceId
  ) {
    return "sell-request-stalled";
  }
  if (!quotaWatermark?.isReady || quotaWatermark.pendingAssociationCount > 0) {
    return "quota-not-ready";
  }
  if (
    !sellRequestWatermark ||
    sellRequestWatermark.finalizedProcessedThroughSlot <= 0 ||
    sellRequestWatermark.attributionCompletedThroughSlot <= 0
  ) {
    return "sell-request-not-ready";
  }
  return referenceSlotReady ? "ready" : "reference-slot-not-ready";
}

function composeSellContext(raw: RawSellContextResponse, requestedReferenceSlot: number): GmsolBuybackSellContext {
  const { minReferenceSlot, maxReferenceSlot, completedThroughSlot } = getReferenceSlotBounds(raw);
  const referenceSlotReady =
    minReferenceSlot > 0 &&
    minReferenceSlot <= maxReferenceSlot &&
    completedThroughSlot >= minReferenceSlot &&
    requestedReferenceSlot >= minReferenceSlot &&
    requestedReferenceSlot <= maxReferenceSlot;

  const readiness = getBuybackReadiness(raw, referenceSlotReady);
  const sellQuota = raw.sellQuota[0] ?? null;
  const sellQuotaSnapshot = raw.sellQuotaSnapshots[0] ?? null;
  const userSrState = raw.userSrStates[0] ?? null;

  // Prefer the watermark-aligned snapshot when ready; fall back to sellQuota only when snapshot is absent (0 quota).
  const earnedQuotaRaw = BigInt(
    (referenceSlotReady ? sellQuotaSnapshot?.cumulativeSellQuota : sellQuota?.cumulativeSellQuota) ?? "0"
  );
  const soldRaw = BigInt(userSrState?.selledRaw ?? "0");
  const remainingQuotaRaw = earnedQuotaRaw > soldRaw ? earnedQuotaRaw - soldRaw : 0n;

  return {
    quotaWatermark: raw.quotaWatermarkById,
    sellRequestWatermark: raw.sellRequestWatermarkById,
    sellQuota,
    sellQuotaSnapshot,
    userSrState,
    referenceSlot: referenceSlotReady ? requestedReferenceSlot : 0,
    referenceSlotMin: minReferenceSlot,
    referenceSlotMax: maxReferenceSlot,
    referenceSlotReady,
    readiness,
    earnedQuotaRaw,
    soldRaw,
    remainingQuotaRaw,
  };
}

export async function fetchGmsolBuybackSellContext({
  owner,
  referrerUser,
}: {
  owner: string;
  referrerUser: string;
}): Promise<GmsolBuybackSellContext> {
  const baseVars = {
    quotaWatermarkId: QUOTA_WATERMARK_ID,
    sellRequestWatermarkId: SELL_REQUEST_WATERMARK_ID,
    network: GMSOL_BUYBACK_NETWORK,
    store: GMSOL_STORE_ADDRESS,
    seasonId: GMSOL_BUYBACK_SEASON_ID,
    owner,
    referrerUser,
  };

  const initial = await postSqdGraphql<RawSellContextResponse>({
    endpoint: GMSOL_GT_SQD_ENDPOINT,
    query: CURRENT_SELL_CONTEXT_QUERY,
    variables: { ...baseVars, referenceSlot: 0 },
  });

  const { minReferenceSlot, maxReferenceSlot, completedThroughSlot } = getReferenceSlotBounds(initial);
  if (minReferenceSlot <= 0 || minReferenceSlot > maxReferenceSlot || completedThroughSlot < minReferenceSlot) {
    return composeSellContext(initial, 0);
  }

  const referenceSlot = Math.min(completedThroughSlot, maxReferenceSlot);
  const resolved = await postSqdGraphql<RawSellContextResponse>({
    endpoint: GMSOL_GT_SQD_ENDPOINT,
    query: CURRENT_SELL_CONTEXT_QUERY,
    variables: { ...baseVars, referenceSlot },
  });

  return composeSellContext(resolved, referenceSlot);
}

const GT_BUYBACK_SETTLEMENTS_QUERY = `
  query GtBuybackSettlements($store: String!, $timestampGte: DateTime!, $limit: Int!, $offset: Int!) {
    gtBuybackSettlements(
      where: { store_eq: $store, timestamp_gte: $timestampGte }
      orderBy: timestamp_DESC
      limit: $limit
      offset: $offset
    ) {
      id
      store
      gtExchangeVault
      slot
      timestamp
      finalGtQuantity
      realBuybackPrice
      realBuybackValue
      mintingCost
    }
  }
`;

/**
 * Maps a settlement timestamp to its UTC buyback day start (unix seconds).
 * Reports emitted at 00:00 UTC represent the previous UTC day's buyback window.
 */
export function settlementTimestampToUtcDayStart(timestamp: string): number | undefined {
  const ms = Date.parse(timestamp);
  if (!Number.isFinite(ms)) return undefined;
  const dayStartSec = Math.floor(ms / 1000 / SECONDS_PER_DAY) * SECONDS_PER_DAY;
  return dayStartSec - SECONDS_PER_DAY;
}

export function buildGmsolBuybackHistoryPoints({
  settlements,
  gtDecimals = DEFAULT_GT_DECIMALS,
  valueDecimals = DEFAULT_BUYBACK_VALUE_DECIMALS,
  seasonStartSeconds = GMSOL_BUYBACK_SEASON_2.startsAt,
  nowSeconds = Math.floor(Date.now() / 1000),
}: {
  settlements: readonly RawGtBuybackSettlement[];
  gtDecimals?: number;
  valueDecimals?: number;
  seasonStartSeconds?: number;
  nowSeconds?: number;
}): GtBuybackHistoryPoint[] {
  const startDay = Math.floor(seasonStartSeconds / SECONDS_PER_DAY) * SECONDS_PER_DAY;
  const lastCompletedDay = Math.floor(nowSeconds / SECONDS_PER_DAY) * SECONDS_PER_DAY - SECONDS_PER_DAY;
  if (lastCompletedDay < startDay || settlements.length === 0) {
    return [];
  }

  const sorted = [...settlements].sort((a, b) => {
    const diff = Date.parse(a.timestamp) - Date.parse(b.timestamp);
    return diff !== 0 ? diff : a.slot - b.slot;
  });

  const byDay = new Map<number, RawGtBuybackSettlement>();
  for (const settlement of sorted) {
    const dayStart = settlementTimestampToUtcDayStart(settlement.timestamp);
    if (dayStart !== undefined && dayStart >= startDay) {
      byDay.set(dayStart, settlement);
    }
  }

  if (byDay.size === 0) {
    return [];
  }

  const priceDecimals = valueDecimals - gtDecimals;
  const points: GtBuybackHistoryPoint[] = [];
  let totalAmountGt = 0;
  let totalValueUsdc = 0;
  let lastMintingPrice = 0;

  for (let day = startDay; day <= lastCompletedDay; day += SECONDS_PER_DAY) {
    const settlement = byDay.get(day);
    const amountGt = settlement ? (rawIntegerToNumber(settlement.finalGtQuantity, gtDecimals) ?? 0) : 0;
    const valueUsdc = settlement ? (rawIntegerToNumber(settlement.realBuybackValue, valueDecimals) ?? 0) : 0;
    const rawBuybackPrice = settlement ? rawIntegerToNumber(settlement.realBuybackPrice, priceDecimals) : null;
    const buybackPrice = amountGt > 0 && rawBuybackPrice !== null && rawBuybackPrice > 0 ? rawBuybackPrice : null;
    const mintingPrice =
      (settlement ? rawIntegerToNumber(settlement.mintingCost, priceDecimals) : null) ?? lastMintingPrice;
    if (mintingPrice > 0) {
      lastMintingPrice = mintingPrice;
    }

    totalAmountGt += amountGt;
    totalValueUsdc += valueUsdc;

    points.push({
      timestamp: day,
      amountGt,
      valueUsdc,
      buybackPrice,
      mintingPrice,
      totalAmountGt,
      totalValueUsdc,
    });
  }

  return points;
}

export async function fetchGmsolBuybackHistoryPoints({
  gtDecimals = DEFAULT_GT_DECIMALS,
  valueDecimals = DEFAULT_BUYBACK_VALUE_DECIMALS,
}: {
  gtDecimals?: number;
  valueDecimals?: number;
} = {}): Promise<GtBuybackHistoryPoint[]> {
  const limit = 1_000;
  const settlements: RawGtBuybackSettlement[] = [];
  for (let offset = 0; ; offset += limit) {
    const data = await postSqdGraphql<{ gtBuybackSettlements: RawGtBuybackSettlement[] }>({
      endpoint: GMSOL_GT_SQD_ENDPOINT,
      query: GT_BUYBACK_SETTLEMENTS_QUERY,
      variables: {
        store: GMSOL_STORE_ADDRESS,
        timestampGte: GMSOL_BUYBACK_SEASON_2.startedAtIso,
        limit,
        offset,
      },
    });
    settlements.push(...data.gtBuybackSettlements);
    if (data.gtBuybackSettlements.length < limit) break;
  }

  return buildGmsolBuybackHistoryPoints({ settlements, gtDecimals, valueDecimals });
}

const GT_RENT_SELL_REQUESTS_QUERY = `
  query GtRequestAccounts(
    $network: String!
    $store: String!
    $owner: String!
    $seasonId: String!
    $limit: Int!
    $offset: Int!
  ) {
    srs(
      where: {
        network_eq: $network
        store_eq: $store
        owner_eq: $owner
        seasonId_eq: $seasonId
        protocolValid_eq: true
      }
      orderBy: [slot_DESC, id_DESC]
      limit: $limit
      offset: $offset
    ) {
      exchange
      gtExchangeVault
      slot
      nonce
      amountRaw
    }
  }
`;

export async function fetchGmsolRentSellRequests(owner: string): Promise<RawGtRentSellRequest[]> {
  const limit = 1_000;
  const requests: RawGtRentSellRequest[] = [];
  for (let offset = 0; ; offset += limit) {
    const data = await postSqdGraphql<{ srs: RawGtRentSellRequest[] }>({
      endpoint: GMSOL_GT_SQD_ENDPOINT,
      query: GT_RENT_SELL_REQUESTS_QUERY,
      variables: {
        network: GMSOL_BUYBACK_NETWORK,
        store: GMSOL_STORE_ADDRESS,
        owner,
        seasonId: GMSOL_BUYBACK_SEASON_ID,
        limit,
        offset,
      },
    });
    requests.push(...data.srs);
    if (data.srs.length < limit) return requests;
  }
}
