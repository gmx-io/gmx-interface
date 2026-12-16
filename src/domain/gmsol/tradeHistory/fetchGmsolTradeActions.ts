import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { queryGmsolIndexer } from "domain/gmsol/indexer/queryGmsolIndexer";
import { decodeTradeEventFlags } from "domain/gmsol/indexer/tradeEvent";
import { bigMath } from "sdk/utils/bigmath";
import { gmsolUnitPriceToAppTokenPrice, gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import { HttpClient } from "sdk/utils/http/http";
import type { IHttp } from "sdk/utils/http/types";
import type { MarketInfo } from "sdk/utils/markets";
import { OrderType } from "sdk/utils/orders";
import { convertToUsd } from "sdk/utils/tokens";
import { TradeActionType, type PositionTradeAction, type TradeAction } from "sdk/utils/tradeHistory/types";

import { fetchGmsolSwapTradeActions, type GmsolCompletedSwap } from "./fetchGmsolSwapTradeActions";
import {
  fetchGmsolOrderHistoryActions,
  ORDER_HISTORY_FIELDS,
  POSITION_HISTORY_ORDER_TYPES,
  SWAP_HISTORY_ORDER_TYPES,
  type GmsolOrderCancellation,
  type GmsolOrderUpdate,
} from "./gmsolOrderHistory";
import type { GmsolPositionLifecycle } from "./gmsolPositionLifecycle";

const PAGE_SIZE = 100;
const ORDER_UPDATE_PAGE_SIZE = 20;

const POSITION_ORDER_TYPES = {
  Liquidation: OrderType.Liquidation,
  ...POSITION_HISTORY_ORDER_TYPES,
};

type GmsolOrderKind = keyof typeof POSITION_ORDER_TYPES | "AutoDeleveraging" | "MarketSwap" | "LimitSwap";

type GmsolTradeEvent = {
  id: string;
  timestamp: string;
  flags: string;
  marketToken: string;
  user: string;
  position: string;
  order: string;
  executionPrice: string;
  beforeSizeInTokens: string;
  beforeSizeInUsd: string;
  beforeCollateralAmount: string;
  afterSizeInTokens: string;
  afterSizeInUsd: string;
  afterCollateralAmount: string;
  pnlPnl: string;
  priceImpactValue: string;
  priceImpactDiff: string | null;
  feesOrderFeeForPoolAmount: string;
  feesOrderFeeForReceiverAmount: string;
  feesTotalBorrowingFeeAmount: string;
  feesFundingFeeAmount: string;
  feesClaimableFundingFeeLongTokenAmount: string;
  feesClaimableFundingFeeShortTokenAmount: string;
  feesLiquidationFeeAmount: string;
  pricesIndexMin: string;
  pricesIndexMax: string;
  pricesLongMin: string;
  pricesLongMax: string;
  pricesShortMin: string;
  pricesShortMax: string;
};

type GmsolOrderRemoved = { order: string; kind: GmsolOrderKind };
type GmsolInstructionRelation = { innerId: string; txHash: string };
type GmsolTradeHistoryResponse = {
  tradeEvents?: GmsolTradeEvent[];
  completedSwaps?: GmsolCompletedSwap[];
  orderUpdates?: GmsolOrderUpdate[];
  cancellations?: GmsolOrderCancellation[];
};
type GmsolRelatedHistoryResponse = {
  orderRemoveds?: GmsolOrderRemoved[];
  instructionRelations?: GmsolInstructionRelation[];
};
export type GmsolTradeActionPage = {
  tradeActions: TradeAction[];
  nextCursor?: string;
  isPartial?: boolean;
};

function toTimestamp(value: string): number {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new RangeError(`Invalid Solana trade timestamp: ${value}`);
  return Math.floor(timestamp / 1000);
}

function toSignedAppUsd(value: string): bigint {
  const amount = BigInt(value);
  const converted = gmsolUsdToAppUsd(bigMath.abs(amount));
  return amount < 0n ? -converted : converted;
}

function toAppTokenPrice(unitPrice: string, decimals: number): bigint {
  return gmsolUnitPriceToAppTokenPrice({ unitPrice: BigInt(unitPrice), decimals });
}

function toTradeAction(
  event: GmsolTradeEvent,
  orderKind: GmsolOrderKind,
  transactionHash: string | undefined,
  marketsInfoData: Record<string, MarketInfo>
): PositionTradeAction | undefined {
  const orderType = Object.prototype.hasOwnProperty.call(POSITION_ORDER_TYPES, orderKind)
    ? POSITION_ORDER_TYPES[orderKind as keyof typeof POSITION_ORDER_TYPES]
    : undefined;
  const marketInfo = marketsInfoData[event.marketToken];
  if (!orderType || !marketInfo) return undefined;

  const { isLong, isLongCollateral, isIncrease } = decodeTradeEventFlags(event.flags);
  const isLiquidation = orderKind === "Liquidation";
  const collateralToken = isLongCollateral ? marketInfo.longToken : marketInfo.shortToken;
  const indexToken = marketInfo.indexToken;
  const beforeSizeUsd = BigInt(event.beforeSizeInUsd);
  const afterSizeUsd = BigInt(event.afterSizeInUsd);
  const signedSizeDeltaUsd = afterSizeUsd - beforeSizeUsd;
  const signedSizeDeltaTokens = BigInt(event.afterSizeInTokens) - BigInt(event.beforeSizeInTokens);
  const collateralDeltaAmount = BigInt(event.afterCollateralAmount) - BigInt(event.beforeCollateralAmount);
  if ((isIncrease && signedSizeDeltaUsd < 0n) || (!isIncrease && signedSizeDeltaUsd > 0n)) return undefined;
  if (signedSizeDeltaUsd === 0n) {
    const isMarginAdjustment = isIncrease
      ? orderType === OrderType.MarketIncrease && collateralDeltaAmount > 0n
      : orderType === OrderType.MarketDecrease && collateralDeltaAmount < 0n;
    if (!isMarginAdjustment) return undefined;
  }

  const indexMinPrice = toAppTokenPrice(event.pricesIndexMin, indexToken.decimals);
  const indexMaxPrice = toAppTokenPrice(event.pricesIndexMax, indexToken.decimals);
  const longMinPrice = toAppTokenPrice(event.pricesLongMin, marketInfo.longToken.decimals);
  const shortMinPrice = toAppTokenPrice(event.pricesShortMin, marketInfo.shortToken.decimals);
  const collateralPriceMin = isLongCollateral ? longMinPrice : shortMinPrice;
  const orderFeeAmount = BigInt(event.feesOrderFeeForPoolAmount) + BigInt(event.feesOrderFeeForReceiverAmount);
  const paidFundingUsd = convertToUsd(
    BigInt(event.feesFundingFeeAmount),
    collateralToken.decimals,
    collateralPriceMin
  )!;
  const claimableFundingUsd =
    convertToUsd(BigInt(event.feesClaimableFundingFeeLongTokenAmount), marketInfo.longToken.decimals, longMinPrice)! +
    convertToUsd(BigInt(event.feesClaimableFundingFeeShortTokenAmount), marketInfo.shortToken.decimals, shortMinPrice)!;
  const priceImpactUsd = toSignedAppUsd(event.priceImpactValue);
  const priceImpactDiffUsd = event.priceImpactDiff == null ? undefined : toSignedAppUsd(event.priceImpactDiff);
  const basePnlUsd = signedSizeDeltaUsd < 0n ? toSignedAppUsd(event.pnlPnl) : undefined;

  return {
    type: "position",
    id: event.id,
    eventName: TradeActionType.OrderExecuted,
    account: event.user,
    marketAddress: marketInfo.marketTokenAddress,
    marketInfo,
    initialCollateralTokenAddress: collateralToken.address,
    initialCollateralToken: collateralToken,
    targetCollateralToken: collateralToken,
    indexToken,
    swapPath: [],
    positionKey: event.position,
    positionSizeInUsd: gmsolUsdToAppUsd(afterSizeUsd),
    positionSizeInTokens: BigInt(event.afterSizeInTokens),
    initialCollateralDeltaAmount: isIncrease ? collateralDeltaAmount : -collateralDeltaAmount,
    netCollateralDeltaAmount: signedSizeDeltaUsd === 0n ? undefined : collateralDeltaAmount,
    sizeDeltaUsd: gmsolUsdToAppUsd(bigMath.abs(signedSizeDeltaUsd)),
    sizeDeltaInTokens: bigMath.abs(signedSizeDeltaTokens),
    indexTokenPriceMin: indexMinPrice,
    indexTokenPriceMax: indexMaxPrice,
    acceptablePrice: 0n,
    executionPrice: toAppTokenPrice(event.executionPrice, indexToken.decimals),
    collateralTokenPriceMin: collateralPriceMin,
    collateralTokenPriceMax: isLongCollateral
      ? toAppTokenPrice(event.pricesLongMax, marketInfo.longToken.decimals)
      : toAppTokenPrice(event.pricesShortMax, marketInfo.shortToken.decimals),
    minOutputAmount: 0n,
    positionFeeAmount: orderFeeAmount,
    borrowingFeeAmount: BigInt(event.feesTotalBorrowingFeeAmount),
    fundingFeeUsd: paidFundingUsd - claimableFundingUsd,
    priceImpactUsd: priceImpactUsd - (priceImpactDiffUsd ?? 0n),
    pnlUsd: basePnlUsd,
    basePnlUsd,
    orderType,
    orderKey: event.order,
    isLong,
    shouldUnwrapNativeToken: false,
    liquidationFeeAmount: isLiquidation ? BigInt(event.feesLiquidationFeeAmount) : undefined,
    twapParams: undefined,
    timestamp: toTimestamp(event.timestamp),
    transactionHash: transactionHash ?? "",
  };
}

function createTradeEventsQuery(): string {
  return `query SolanaTradeHistory(
    $owner: String!, $store: String!, $cursor: String, $from: DateTime, $to: DateTime,
    $includePositions: Boolean!, $includeSwaps: Boolean!, $orderKinds: [String!]!, $includeOrders: Boolean!,
    $position: String, $opening: String, $end: String
  ) {
    tradeEvents(limit: ${PAGE_SIZE}, orderBy: id_DESC, where: {
      user_eq: $owner, store_eq: $store, id_lt: $cursor, timestamp_gte: $from, timestamp_lte: $to,
      position_eq: $position, id_gte: $opening, id_lte: $end
    }) @include(if: $includePositions) {
      id timestamp flags marketToken user position order executionPrice
      beforeSizeInTokens beforeSizeInUsd beforeCollateralAmount
      afterSizeInTokens afterSizeInUsd afterCollateralAmount pnlPnl priceImpactValue priceImpactDiff
      feesOrderFeeForPoolAmount feesOrderFeeForReceiverAmount feesTotalBorrowingFeeAmount
      feesFundingFeeAmount feesClaimableFundingFeeLongTokenAmount feesClaimableFundingFeeShortTokenAmount
      feesLiquidationFeeAmount pricesIndexMin pricesIndexMax pricesLongMin pricesLongMax pricesShortMin pricesShortMax
    }
    completedSwaps: orderRemoveds(limit: ${PAGE_SIZE}, orderBy: id_DESC, where: {
      owner_eq: $owner, store_eq: $store, id_lt: $cursor, timestamp_gte: $from, timestamp_lte: $to,
      kind_in: ["MarketSwap", "LimitSwap"], state_eq: "Completed"
    }) @include(if: $includeSwaps) { id order kind }
    orderUpdates: orderUpdateds(limit: ${ORDER_UPDATE_PAGE_SIZE}, orderBy: id_DESC, where: {
      owner_eq: $owner, store_eq: $store, id_lt: $cursor, timestamp_gte: $from, timestamp_lte: $to,
      paramsKind_in: $orderKinds
    }) @include(if: $includeOrders) { ${ORDER_HISTORY_FIELDS} }
    cancellations: orderRemoveds(limit: ${PAGE_SIZE}, orderBy: id_DESC, where: {
      owner_eq: $owner, store_eq: $store, id_lt: $cursor, timestamp_gte: $from, timestamp_lte: $to,
      kind_in: $orderKinds, state_eq: "Cancelled", reason_eq: "cancelled"
    }) @include(if: $includeOrders) { id timestamp order marketToken kind }
  }`;
}

function createRelatedEventsQuery(orders: string[], eventIds: string[]): string {
  const orderValues = orders.map((order) => JSON.stringify(order)).join(", ");
  const eventValues = eventIds.map((eventId) => JSON.stringify(eventId)).join(", ");
  return `query SolanaTradeHistoryRelated {
    orderRemoveds(limit: ${PAGE_SIZE}, where: { order_in: [${orderValues}] }) { order kind }
    ${
      eventIds.length
        ? `instructionRelations(limit: ${PAGE_SIZE}, where: { innerId_in: [${eventValues}], innerType_eq: "TradeEvent" }) {
      innerId txHash
    }`
        : ""
    }
  }`;
}

export async function fetchGmsolTradeActions({
  account,
  cursor: initialCursor,
  pageSize,
  fromTxTimestamp,
  toTxTimestamp,
  marketsInfoData,
  marketsDirectionsFilter,
  positionLifecycle,
  throwOnEnrichmentError = false,
  deferSignatures = false,
  api = new HttpClient(GMSOL_GRAPHQL_URL),
}: {
  account: string | null | undefined;
  cursor: string | undefined;
  pageSize: number;
  fromTxTimestamp: number | undefined;
  toTxTimestamp: number | undefined;
  marketsInfoData: Record<string, MarketInfo> | undefined;
  marketsDirectionsFilter:
    | { marketAddress: string; direction: "long" | "short" | "any" | "swap"; collateralAddress?: string }[]
    | undefined;
  api?: Pick<IHttp, "postJson">;
  throwOnEnrichmentError?: boolean;
  deferSignatures?: boolean;
  positionLifecycle?: GmsolPositionLifecycle;
}): Promise<GmsolTradeActionPage> {
  if (!account || !marketsInfoData) return { tradeActions: [], nextCursor: undefined };

  let isPartial = false;
  let cursor = initialCursor;
  let hasMore = true;
  const tradeActions: TradeAction[] = [];
  const from = fromTxTimestamp === undefined ? undefined : new Date(fromTxTimestamp * 1000).toISOString();
  const to = toTxTimestamp === undefined ? undefined : new Date(toTxTimestamp * 1000).toISOString();
  const includePositions =
    !marketsDirectionsFilter?.length || marketsDirectionsFilter.some(({ direction }) => direction !== "swap");
  const includeSwaps =
    !positionLifecycle &&
    (!marketsDirectionsFilter?.length ||
      marketsDirectionsFilter.some(({ direction }) => direction === "any" || direction === "swap"));

  const orderKinds = [
    ...(includePositions ? Object.keys(POSITION_HISTORY_ORDER_TYPES) : []),
    ...(includeSwaps ? Object.keys(SWAP_HISTORY_ORDER_TYPES) : []),
  ];

  // Bound index work per request even when the selected market has sparse history.
  const maxBatches = Math.ceil(pageSize / PAGE_SIZE);
  for (let batch = 0; batch < maxBatches && hasMore; batch++) {
    const events = await queryGmsolIndexer<GmsolTradeHistoryResponse>(api, {
      query: createTradeEventsQuery(),
      variables: {
        owner: account,
        store: GMSOL_STORE_ADDRESS,
        cursor,
        from,
        to,
        includePositions,
        includeSwaps,
        orderKinds,
        includeOrders: !positionLifecycle,
        position: positionLifecycle?.positionKey,
        opening: positionLifecycle?.openingId,
        end: positionLifecycle?.endId,
      },
    });
    if ((includePositions && !events.tradeEvents) || (includeSwaps && !events.completedSwaps)) {
      throw new Error("Missing Solana trade events");
    }
    if (!positionLifecycle && (!events.orderUpdates || !events.cancellations)) {
      throw new Error("Missing Solana order history");
    }
    const orderHistoryById = new Map(
      [...(events.orderUpdates ?? []), ...(events.cancellations ?? [])].map((event) => [event.id, event])
    );
    const candidates = [
      ...(events.tradeEvents ?? []),
      ...(events.completedSwaps ?? []),
      ...orderHistoryById.values(),
    ].sort((left, right) => (left.id > right.id ? -1 : 1));
    // A full source may have unseen records below its last ID. Merge only the
    // prefix whose ordering is known across all sources before advancing the cursor.
    const sourcePages = [
      { rows: events.tradeEvents, limit: PAGE_SIZE },
      { rows: events.completedSwaps, limit: PAGE_SIZE },
      { rows: events.orderUpdates, limit: ORDER_UPDATE_PAGE_SIZE },
      { rows: events.cancellations, limit: PAGE_SIZE },
    ];
    let mergeBoundary: string | undefined;
    for (const { rows, limit } of sourcePages) {
      const lastId = rows && rows.length >= limit ? rows.at(-1)?.id : undefined;
      if (lastId && (!mergeBoundary || lastId > mergeBoundary)) mergeBoundary = lastId;
    }
    const page = candidates.filter(({ id }) => mergeBoundary === undefined || id >= mergeBoundary).slice(0, PAGE_SIZE);
    const pageEvents = page.filter((event): event is GmsolTradeEvent => "flags" in event);
    const swaps = page.filter((event): event is GmsolCompletedSwap => "kind" in event && !("marketToken" in event));
    const orderHistory = page.flatMap(({ id }) => {
      const event = orderHistoryById.get(id);
      return event ? [event] : [];
    });
    hasMore = mergeBoundary !== undefined || candidates.length > page.length;
    const lastEventId = page.at(-1)?.id;
    if (hasMore && (!lastEventId || (cursor && lastEventId >= cursor))) {
      throw new Error("Invalid Solana trade history cursor");
    }

    const actionsById = new Map<string, TradeAction>();
    let enrichmentError: unknown;
    const [swapResult, positionResult, orderHistoryResult] = await Promise.allSettled([
      swaps.length
        ? fetchGmsolSwapTradeActions(swaps, account, GMSOL_STORE_ADDRESS, marketsInfoData, (body) =>
            queryGmsolIndexer(api, body)
          )
        : undefined,
      pageEvents.length
        ? queryGmsolIndexer<GmsolRelatedHistoryResponse>(api, {
            query: createRelatedEventsQuery(
              [...new Set(pageEvents.map((event) => event.order))],
              deferSignatures ? [] : pageEvents.map((event) => event.id)
            ),
          })
        : undefined,
      orderHistory.length
        ? fetchGmsolOrderHistoryActions({
            events: orderHistory,
            account,
            markets: marketsInfoData,
            api,
            deferSignatures,
          })
        : undefined,
    ]);
    if (swapResult.status === "rejected") {
      enrichmentError = swapResult.reason;
    } else if (swapResult.value) {
      for (const [id, action] of swapResult.value) actionsById.set(id, action);
      isPartial = isPartial || swapResult.value.size < swaps.length;
    }

    if (positionResult.status === "rejected") {
      enrichmentError = enrichmentError ?? positionResult.reason;
    } else if (positionResult.value) {
      const { orderRemoveds, instructionRelations } = positionResult.value;
      if (!orderRemoveds || (!deferSignatures && !instructionRelations)) {
        enrichmentError = enrichmentError ?? new Error("Missing Solana trade history relations");
      } else {
        const orderKinds = new Map(orderRemoveds.map(({ order, kind }) => [order, kind]));
        const transactionHashes = new Map(instructionRelations?.map(({ innerId, txHash }) => [innerId, txHash]));
        for (const event of pageEvents) {
          const orderKind = orderKinds.get(event.order);
          if (!orderKind || orderKind === "AutoDeleveraging" || !marketsInfoData[event.marketToken]) {
            isPartial = true;
            continue;
          }
          try {
            const action = toTradeAction(event, orderKind, transactionHashes.get(event.id), marketsInfoData);
            if (action) {
              if (positionLifecycle) action.positionLifecycleId = positionLifecycle.openingId;
              actionsById.set(event.id, action);
            }
          } catch (error) {
            if (!(error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError))
              throw error;
            isPartial = true;
          }
        }
      }
    }
    if (orderHistoryResult.status === "rejected") {
      enrichmentError = enrichmentError ?? orderHistoryResult.reason;
    } else if (orderHistoryResult.value) {
      for (const [id, action] of orderHistoryResult.value) actionsById.set(id, action);
      isPartial = isPartial || orderHistoryResult.value.size < orderHistory.length;
    }

    if (enrichmentError) {
      if (throwOnEnrichmentError || (!actionsById.size && !tradeActions.length)) throw enrichmentError;
      isPartial = true;
    }

    for (const { id } of page) {
      const action = actionsById.get(id);
      if (!action || !matchesFilter(action, marketsDirectionsFilter, orderHistoryById.get(id)?.marketToken)) continue;
      tradeActions.push(action);
      if (tradeActions.length === pageSize) {
        return { tradeActions, nextCursor: id !== lastEventId || hasMore ? id : undefined, isPartial };
      }
    }

    cursor = lastEventId;
  }

  return { tradeActions, nextCursor: hasMore ? cursor : undefined, isPartial };
}

function matchesFilter(
  action: TradeAction,
  filters:
    | { marketAddress: string; direction: "long" | "short" | "any" | "swap"; collateralAddress?: string }[]
    | undefined,
  orderMarketToken?: string | null
) {
  if (!filters?.length) return true;
  return filters.some(
    (filter) =>
      (filter.marketAddress === "any" ||
        (action.type === "swap"
          ? orderMarketToken === filter.marketAddress || action.swapPath.includes(filter.marketAddress)
          : filter.marketAddress === action.marketAddress)) &&
      (filter.direction === "any" ||
        filter.direction === (action.type === "swap" ? "swap" : action.isLong ? "long" : "short")) &&
      (!filter.collateralAddress || filter.collateralAddress === action.initialCollateralTokenAddress)
  );
}
