import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { queryGmsolIndexer } from "domain/gmsol/indexer/queryGmsolIndexer";
import { U128_MAX, gmsolUnitPriceToAppTokenPrice, gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import type { IHttp } from "sdk/utils/http/types";
import type { MarketInfo } from "sdk/utils/markets";
import { MaxInt256, MaxUint256 } from "sdk/utils/numbers";
import { OrderType } from "sdk/utils/orders";
import type { TokenData } from "sdk/utils/tokens";
import { TradeActionType, type TradeAction } from "sdk/utils/tradeHistory/types";

export const POSITION_HISTORY_ORDER_TYPES = {
  MarketIncrease: OrderType.MarketIncrease,
  MarketDecrease: OrderType.MarketDecrease,
  LimitIncrease: OrderType.LimitIncrease,
  LimitDecrease: OrderType.LimitDecrease,
  StopLossDecrease: OrderType.StopLossDecrease,
  StopIncrease: OrderType.StopIncrease,
};

export const SWAP_HISTORY_ORDER_TYPES = { MarketSwap: OrderType.MarketSwap, LimitSwap: OrderType.LimitSwap };

export const ORDER_HISTORY_FIELDS = `id timestamp order marketToken paramsKind isCreate paramsIsLong
  paramsPosition paramsCollateralToken paramsInitialCollateralToken paramsInitialCollateralDeltaAmount
  paramsSizeDeltaValue paramsTriggerPrice paramsAcceptablePrice paramsMinOutput`;

export type GmsolOrderUpdate = {
  id: string;
  timestamp: string;
  order: string;
  marketToken: string | null;
  paramsKind: string | null;
  isCreate: "true" | "false" | null;
  paramsIsLong: "true" | "false" | null;
  paramsPosition: string | null;
  paramsCollateralToken: string | null;
  paramsInitialCollateralToken: string | null;
  paramsInitialCollateralDeltaAmount: string | null;
  paramsSizeDeltaValue: string | null;
  paramsTriggerPrice: string | null;
  paramsAcceptablePrice: string | null;
  paramsMinOutput: string | null;
};

export type GmsolOrderCancellation = {
  id: string;
  timestamp: string;
  order: string;
  marketToken: string | null;
  kind: string | null;
};

type OrderHistoryEvent = GmsolOrderUpdate | GmsolOrderCancellation;

export async function fetchGmsolOrderHistoryActions({
  events,
  account,
  markets,
  api,
  deferSignatures,
}: {
  events: OrderHistoryEvent[];
  account: string;
  markets: Record<string, MarketInfo>;
  api: Pick<IHttp, "postJson">;
  deferSignatures: boolean;
}): Promise<Map<string, TradeAction>> {
  const cancellations = events.filter((event): event is GmsolOrderCancellation => "kind" in event);
  // Each cancellation needs the last snapshot before that event, even if the order was created on an older page.
  const snapshotQueries = cancellations.map(
    ({ order, id }, index) => `snapshot${index}: orderUpdateds(limit: 1, orderBy: id_DESC, where: {
      owner_eq: $owner, store_eq: $store, order_eq: ${JSON.stringify(order)}, id_lt: ${JSON.stringify(id)}
    }) { ${ORDER_HISTORY_FIELDS} }`
  );
  const signatureVariables = deferSignatures ? {} : { ids: events.map(({ id }) => id), limit: events.length };
  const snapshotVariables = cancellations.length ? { owner: account, store: GMSOL_STORE_ADDRESS } : {};
  const declarations = [
    deferSignatures ? "" : "$ids: [String!]!, $limit: Int!",
    cancellations.length ? "$owner: String!, $store: String!" : "",
  ]
    .filter(Boolean)
    .join(", ");
  const details = declarations
    ? await queryGmsolIndexer<{
        instructionRelations?: { innerId: string; txHash: string }[];
        [snapshot: `snapshot${number}`]: GmsolOrderUpdate[] | undefined;
      }>(api, {
        query: `query SolanaOrderHistoryDetails(${declarations}) {
          ${
            deferSignatures
              ? ""
              : `instructionRelations(limit: $limit, where: {
            innerId_in: $ids, innerType_in: ["OrderUpdated", "OrderRemoved"]
          }) { innerId txHash }`
          }
          ${snapshotQueries.join("\n")}
        }`,
        variables: { ...signatureVariables, ...snapshotVariables },
      })
    : undefined;
  if (!deferSignatures && !details?.instructionRelations) throw new Error("Missing Solana order signatures");

  const snapshotsById = new Map(cancellations.map(({ id }, index) => [id, details?.[`snapshot${index}`]?.[0]]));
  const signatures = new Map(details?.instructionRelations?.map(({ innerId, txHash }) => [innerId, txHash]));
  const actions = new Map<string, TradeAction>();
  for (const event of events) {
    const isCancellation = "kind" in event;
    const snapshot = isCancellation ? snapshotsById.get(event.id) : event;
    if (!snapshot || snapshot.marketToken !== event.marketToken) continue;
    if (isCancellation && snapshot.paramsKind !== event.kind) continue;

    const eventName = isCancellation
      ? TradeActionType.OrderCancelled
      : snapshot.isCreate === "true"
        ? TradeActionType.OrderCreated
        : snapshot.isCreate === "false"
          ? TradeActionType.OrderUpdated
          : undefined;
    if (!eventName) continue;

    try {
      const action = toOrderHistoryAction(event, snapshot, eventName, account, markets, signatures.get(event.id));
      if (action) actions.set(event.id, action);
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof SyntaxError)) throw error;
    }
  }
  return actions;
}

function toOrderHistoryAction(
  event: OrderHistoryEvent,
  snapshot: GmsolOrderUpdate,
  eventName: TradeActionType,
  account: string,
  markets: Record<string, MarketInfo>,
  signature: string | undefined
): TradeAction | undefined {
  const kind = snapshot.paramsKind;
  const market = event.marketToken ? markets[event.marketToken] : undefined;
  const timestamp = Math.floor(Date.parse(event.timestamp) / 1000);
  if (!kind || !market || !Number.isFinite(timestamp)) return undefined;

  const collateral = findToken(snapshot.paramsCollateralToken, market, markets);
  const initialCollateral = snapshot.paramsInitialCollateralToken
    ? findToken(snapshot.paramsInitialCollateralToken, market, markets)
    : collateral;
  const collateralAmount = snapshot.paramsInitialCollateralDeltaAmount;
  const minOutput = snapshot.paramsMinOutput;
  if (!collateral || !initialCollateral || !collateralAmount || !minOutput) return undefined;

  const common = {
    id: event.id,
    account,
    eventName,
    initialCollateralTokenAddress: initialCollateral.address,
    initialCollateralToken: initialCollateral,
    targetCollateralToken: collateral,
    initialCollateralDeltaAmount: BigInt(collateralAmount),
    minOutputAmount: BigInt(minOutput),
    orderKey: event.order,
    timestamp,
    transactionHash: signature ?? "",
    shouldUnwrapNativeToken: false,
    // The order snapshot contains the token pair but does not expose the swap path.
    swapPath: [],
    twapParams: undefined,
  };
  if (kind === "MarketSwap" || kind === "LimitSwap") {
    if (!snapshot.paramsInitialCollateralToken) return undefined;
    return { ...common, type: "swap", orderType: SWAP_HISTORY_ORDER_TYPES[kind] };
  }

  const { paramsIsLong, paramsSizeDeltaValue, paramsAcceptablePrice, paramsTriggerPrice } = snapshot;
  if (
    !Object.prototype.hasOwnProperty.call(POSITION_HISTORY_ORDER_TYPES, kind) ||
    (paramsIsLong !== "true" && paramsIsLong !== "false") ||
    !paramsSizeDeltaValue ||
    !paramsAcceptablePrice
  ) {
    return undefined;
  }

  const orderType = POSITION_HISTORY_ORDER_TYPES[kind as keyof typeof POSITION_HISTORY_ORDER_TYPES];
  const isTriggerOrder = orderType !== OrderType.MarketIncrease && orderType !== OrderType.MarketDecrease;
  if (isTriggerOrder && (!paramsTriggerPrice || BigInt(paramsTriggerPrice) === 0n)) return undefined;

  const decimals = market.indexToken.decimals;
  const acceptablePrice = BigInt(paramsAcceptablePrice);
  const sizeDelta = BigInt(paramsSizeDeltaValue);
  return {
    ...common,
    type: "position",
    orderType,
    marketAddress: market.marketTokenAddress,
    marketInfo: market,
    indexToken: market.indexToken,
    positionKey: snapshot.paramsPosition ?? undefined,
    isLong: paramsIsLong === "true",
    sizeDeltaUsd: isTriggerOrder && sizeDelta === U128_MAX ? MaxUint256 : gmsolUsdToAppUsd(sizeDelta),
    acceptablePrice:
      acceptablePrice === U128_MAX
        ? MaxInt256
        : gmsolUnitPriceToAppTokenPrice({ unitPrice: acceptablePrice, decimals }),
    triggerPrice: paramsTriggerPrice
      ? gmsolUnitPriceToAppTokenPrice({ unitPrice: BigInt(paramsTriggerPrice), decimals })
      : undefined,
  };
}

function findToken(
  address: string | null,
  market: MarketInfo,
  markets: Record<string, MarketInfo>
): TokenData | undefined {
  if (!address) return undefined;
  return (
    [market.longToken, market.shortToken].find((token) => token.address === address) ??
    Object.values(markets)
      .flatMap(({ longToken, shortToken }) => [longToken, shortToken])
      .find((token) => token.address === address)
  );
}
