import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { bigMath } from "sdk/utils/bigmath";
import { gmsolUnitPriceToAppTokenPrice, gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import { HttpClient } from "sdk/utils/http/http";
import type { IHttp } from "sdk/utils/http/types";
import type { MarketInfo } from "sdk/utils/markets";
import { OrderType } from "sdk/utils/orders";
import { convertToTokenAmount, convertToUsd } from "sdk/utils/tokens";
import { TradeActionType, type PositionTradeAction, type TradeAction } from "sdk/utils/tradeHistory/types";

import { fetchGmsolSwapTradeActions, type GmsolCompletedSwap } from "./fetchGmsolSwapTradeActions";

const PAGE_SIZE = 100;
const LONG_FLAG = 1n;
const LONG_COLLATERAL_FLAG = 2n;
const INCREASE_FLAG = 4n;

type GmsolOrderKind =
  | "Liquidation"
  | "AutoDeleveraging"
  | "MarketSwap"
  | "MarketIncrease"
  | "MarketDecrease"
  | "LimitSwap"
  | "LimitIncrease"
  | "LimitDecrease"
  | "StopLossDecrease";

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
type GraphQlResult<T> = { data?: T; errors?: { message: string }[] };
type GmsolTradeHistoryResponse = { tradeEvents?: GmsolTradeEvent[]; completedSwaps?: GmsolCompletedSwap[] };
type GmsolRelatedHistoryResponse = {
  orderRemoveds?: GmsolOrderRemoved[];
  instructionRelations?: GmsolInstructionRelation[];
};
export type GmsolTradeActionPage = { tradeActions: TradeAction[]; nextCursor: string | undefined };

const ORDER_TYPES: Partial<Record<GmsolOrderKind, OrderType>> = {
  Liquidation: OrderType.Liquidation,
  MarketIncrease: OrderType.MarketIncrease,
  MarketDecrease: OrderType.MarketDecrease,
  LimitIncrease: OrderType.LimitIncrease,
  LimitDecrease: OrderType.LimitDecrease,
  StopLossDecrease: OrderType.StopLossDecrease,
};

function toTimestamp(value: string): number {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error(`Invalid Solana trade timestamp: ${value}`);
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
  const orderType = ORDER_TYPES[orderKind];
  const marketInfo = marketsInfoData[event.marketToken];
  if (!orderType || !marketInfo) return undefined;

  const flags = BigInt(event.flags);
  const isLong = (flags & LONG_FLAG) !== 0n;
  const isLongCollateral = (flags & LONG_COLLATERAL_FLAG) !== 0n;
  const isIncrease = (flags & INCREASE_FLAG) !== 0n;
  const isLiquidation = orderKind === "Liquidation";
  const collateralToken = isLongCollateral ? marketInfo.longToken : marketInfo.shortToken;
  const indexToken = marketInfo.indexToken;
  const beforeSizeUsd = BigInt(event.beforeSizeInUsd);
  const afterSizeUsd = BigInt(event.afterSizeInUsd);
  const signedSizeDeltaUsd = afterSizeUsd - beforeSizeUsd;
  const signedSizeDeltaTokens = BigInt(event.afterSizeInTokens) - BigInt(event.beforeSizeInTokens);
  if ((isIncrease && signedSizeDeltaUsd <= 0n) || (!isIncrease && signedSizeDeltaUsd >= 0n)) return undefined;

  const indexMinPrice = toAppTokenPrice(event.pricesIndexMin, indexToken.decimals);
  const indexMaxPrice = toAppTokenPrice(event.pricesIndexMax, indexToken.decimals);
  const longMinPrice = toAppTokenPrice(event.pricesLongMin, marketInfo.longToken.decimals);
  const shortMinPrice = toAppTokenPrice(event.pricesShortMin, marketInfo.shortToken.decimals);
  const collateralPriceMin = isLongCollateral ? longMinPrice : shortMinPrice;
  const orderFeeAmount = BigInt(event.feesOrderFeeForPoolAmount) + BigInt(event.feesOrderFeeForReceiverAmount);
  const negativeFundingFeeUsd = convertToUsd(
    BigInt(event.feesFundingFeeAmount),
    collateralToken.decimals,
    collateralPriceMin
  );
  const positiveFundingFeeUsd =
    convertToUsd(BigInt(event.feesClaimableFundingFeeLongTokenAmount), marketInfo.longToken.decimals, longMinPrice)! +
    convertToUsd(BigInt(event.feesClaimableFundingFeeShortTokenAmount), marketInfo.shortToken.decimals, shortMinPrice)!;
  const fundingFeeUsd = negativeFundingFeeUsd === undefined ? undefined : negativeFundingFeeUsd - positiveFundingFeeUsd;
  const fundingFeeAmount =
    fundingFeeUsd === undefined
      ? undefined
      : convertToTokenAmount(fundingFeeUsd, collateralToken.decimals, collateralPriceMin);
  const priceImpactUsd = toSignedAppUsd(event.priceImpactValue);
  const realizedPnlUsd = isIncrease ? undefined : toSignedAppUsd(event.pnlPnl) + priceImpactUsd;
  const collateralDeltaAmount = isIncrease
    ? BigInt(event.afterCollateralAmount) - BigInt(event.beforeCollateralAmount)
    : BigInt(event.beforeCollateralAmount) - BigInt(event.afterCollateralAmount);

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
    initialCollateralDeltaAmount: collateralDeltaAmount,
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
    fundingFeeAmount:
      fundingFeeAmount === undefined || fundingFeeUsd === undefined
        ? undefined
        : fundingFeeUsd > 0n
          ? -fundingFeeAmount
          : fundingFeeAmount,
    pnlUsd: realizedPnlUsd,
    basePnlUsd: realizedPnlUsd,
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
    $includePositions: Boolean!, $includeSwaps: Boolean!
  ) {
    tradeEvents(limit: ${PAGE_SIZE}, orderBy: id_DESC, where: {
      user_eq: $owner, store_eq: $store, id_lt: $cursor, timestamp_gte: $from, timestamp_lte: $to
    }) @include(if: $includePositions) {
      id timestamp flags marketToken user position order executionPrice
      beforeSizeInTokens beforeSizeInUsd beforeCollateralAmount
      afterSizeInTokens afterSizeInUsd afterCollateralAmount pnlPnl priceImpactValue
      feesOrderFeeForPoolAmount feesOrderFeeForReceiverAmount feesTotalBorrowingFeeAmount
      feesFundingFeeAmount feesClaimableFundingFeeLongTokenAmount feesClaimableFundingFeeShortTokenAmount
      feesLiquidationFeeAmount pricesIndexMin pricesIndexMax pricesLongMin pricesLongMax pricesShortMin pricesShortMax
    }
    completedSwaps: orderRemoveds(limit: ${PAGE_SIZE}, orderBy: id_DESC, where: {
      owner_eq: $owner, store_eq: $store, id_lt: $cursor, timestamp_gte: $from, timestamp_lte: $to,
      kind_in: ["MarketSwap", "LimitSwap"], state_eq: "Completed"
    }) @include(if: $includeSwaps) { id order kind }
  }`;
}

function createRelatedEventsQuery(orders: string[], eventIds: string[]): string {
  const orderValues = orders.map((order) => JSON.stringify(order)).join(", ");
  const eventValues = eventIds.map((eventId) => JSON.stringify(eventId)).join(", ");
  return `query SolanaTradeHistoryRelated {
    orderRemoveds(limit: ${PAGE_SIZE}, where: { order_in: [${orderValues}] }) { order kind }
    instructionRelations(limit: ${PAGE_SIZE}, where: { innerId_in: [${eventValues}], innerType_eq: "TradeEvent" }) {
      innerId txHash
    }
  }`;
}

async function query<T>(
  api: Pick<IHttp, "postJson">,
  body: { query: string; variables?: Record<string, unknown> }
): Promise<T> {
  const result = await api.postJson<GraphQlResult<T>>("", body);
  if (result.errors?.length || !result.data) {
    throw new Error(result.errors?.map((error) => error.message).join("; ") || "Missing Solana trade history data");
  }
  return result.data;
}

export async function fetchGmsolTradeActions({
  account,
  cursor: initialCursor,
  pageSize,
  fromTxTimestamp,
  toTxTimestamp,
  marketsInfoData,
  marketsDirectionsFilter,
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
}): Promise<GmsolTradeActionPage> {
  if (!account || !marketsInfoData) return { tradeActions: [], nextCursor: undefined };

  let cursor = initialCursor;
  let hasMore = true;
  const tradeActions: TradeAction[] = [];
  const from = fromTxTimestamp === undefined ? undefined : new Date(fromTxTimestamp * 1000).toISOString();
  const to = toTxTimestamp === undefined ? undefined : new Date(toTxTimestamp * 1000).toISOString();
  const includePositions =
    !marketsDirectionsFilter?.length || marketsDirectionsFilter.some(({ direction }) => direction !== "swap");
  const includeSwaps =
    !marketsDirectionsFilter?.length ||
    marketsDirectionsFilter.some(({ direction }) => direction === "any" || direction === "swap");

  while (tradeActions.length < pageSize && hasMore) {
    const events = await query<GmsolTradeHistoryResponse>(api, {
      query: createTradeEventsQuery(),
      variables: { owner: account, store: GMSOL_STORE_ADDRESS, cursor, from, to, includePositions, includeSwaps },
    });
    if ((includePositions && !events.tradeEvents) || (includeSwaps && !events.completedSwaps)) {
      throw new Error("Missing Solana trade events");
    }
    const candidates = [...(events.tradeEvents ?? []), ...(events.completedSwaps ?? [])].sort((left, right) =>
      left.id > right.id ? -1 : 1
    );
    const page = candidates.slice(0, PAGE_SIZE);
    const pageEvents = page.filter((event): event is GmsolTradeEvent => "marketToken" in event);
    const swaps = page.filter((event): event is GmsolCompletedSwap => "kind" in event);
    hasMore = candidates.length >= PAGE_SIZE;
    const lastEventId = page.at(-1)?.id;
    if (hasMore && (!lastEventId || (cursor && lastEventId >= cursor))) {
      throw new Error("Invalid Solana trade history cursor");
    }

    const actionsById = swaps.length
      ? new Map<string, TradeAction>(
          await fetchGmsolSwapTradeActions(swaps, account, GMSOL_STORE_ADDRESS, marketsInfoData, (body) =>
            query(api, body)
          )
        )
      : new Map<string, TradeAction>();
    if (pageEvents.length > 0) {
      const related = await query<GmsolRelatedHistoryResponse>(api, {
        query: createRelatedEventsQuery(
          [...new Set(pageEvents.map((event) => event.order))],
          pageEvents.map((event) => event.id)
        ),
      });
      if (!related.orderRemoveds || !related.instructionRelations) {
        throw new Error("Missing Solana trade history relations");
      }
      const orderKinds = new Map(related.orderRemoveds.map(({ order, kind }) => [order, kind]));
      const transactionHashes = new Map(related.instructionRelations.map(({ innerId, txHash }) => [innerId, txHash]));
      for (const event of pageEvents) {
        const orderKind = orderKinds.get(event.order);
        if (!orderKind) throw new Error(`Missing Solana order kind for order ${event.order}`);
        const action = toTradeAction(event, orderKind, transactionHashes.get(event.id), marketsInfoData);
        if (action) actionsById.set(event.id, action);
      }
    }

    for (const { id } of page) {
      const action = actionsById.get(id);
      if (!action || !matchesFilter(action, marketsDirectionsFilter)) continue;
      tradeActions.push(action);
      if (tradeActions.length === pageSize) return { tradeActions, nextCursor: id };
    }

    cursor = lastEventId;
  }

  return { tradeActions, nextCursor: hasMore ? cursor : undefined };
}

function matchesFilter(
  action: TradeAction,
  filters:
    | { marketAddress: string; direction: "long" | "short" | "any" | "swap"; collateralAddress?: string }[]
    | undefined
) {
  if (!filters?.length) return true;
  return filters.some(
    (filter) =>
      (filter.marketAddress === "any" ||
        (action.type === "swap"
          ? action.swapPath.includes(filter.marketAddress)
          : filter.marketAddress === action.marketAddress)) &&
      (filter.direction === "any" ||
        filter.direction === (action.type === "swap" ? "swap" : action.isLong ? "long" : "short")) &&
      (!filter.collateralAddress || filter.collateralAddress === action.initialCollateralTokenAddress)
  );
}
