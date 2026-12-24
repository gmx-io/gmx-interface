import { bigMath } from "sdk/utils/bigmath";
import { gmsolUnitPriceToAppTokenPrice, gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import type { MarketInfo } from "sdk/utils/markets";
import { OrderType } from "sdk/utils/orders";
import { convertToUsd } from "sdk/utils/tokens";
import { TradeActionType, type SwapTradeAction } from "sdk/utils/tradeHistory/types";

export type GmsolCompletedSwap = { id: string; order: string; kind: "MarketSwap" | "LimitSwap" };

type SwapExecution = {
  id: string;
  order: string;
  owner: string;
  store: string;
  initialCollateralToken: string;
  finalOutputToken: string;
};
type SwapEvent = {
  id: string;
  owner: string;
  timestamp: string;
  marketToken: string;
  reportParamsIsTokenInLong: string;
  reportParamsTokenInAmount: string;
  reportResultTokenOutAmount: string;
  reportResultPriceImpactValue: string;
  reportResultTokenInFeesFeeAmountForReceiver: string;
  reportResultTokenInFeesFeeAmountForPool: string;
  reportParamsPricesLongTokenPriceMin: string;
  reportParamsPricesShortTokenPriceMin: string;
};
type SwapRelation = { innerId: string; parentId: string; txHash: string };
type SwapHistoryQuery = <T>(body: { query: string; variables: Record<string, unknown> }) => Promise<T>;

export async function fetchGmsolSwapTradeActions(
  orders: GmsolCompletedSwap[],
  account: string,
  store: string,
  marketsInfoData: Record<string, MarketInfo>,
  query: SwapHistoryQuery
): Promise<Map<string, SwapTradeAction>> {
  // SQD IDs share a block and transaction prefix. The close and execution instructions have distinct IDs.
  const transactionPrefixes = orders.map(({ id }) => id.split("-").slice(0, -2).join("-"));
  const ranges = [...new Set(transactionPrefixes)].map((prefix) => {
    const separator = prefix.lastIndexOf("-");
    const txIndex = prefix.slice(separator + 1);
    const nextIndex = String(Number(txIndex) + 1).padStart(txIndex.length, "0");
    return { id_gte: `${prefix}-`, id_lt: `${prefix.slice(0, separator + 1)}${nextIndex}-` };
  });
  const { executeIncreaseOrSwapOrderV2s: executions, swapExecutedContexts: events } = await query<{
    executeIncreaseOrSwapOrderV2s: SwapExecution[];
    swapExecutedContexts: SwapEvent[];
  }>({
    query: `query SolanaSwapExecutions(
      $executionRanges: [ExecuteIncreaseOrSwapOrderV2WhereInput!]!,
      $eventRanges: [SwapExecutedContextWhereInput!]!, $limit: Int!
    ) {
      executeIncreaseOrSwapOrderV2s(limit: $limit, where: { OR: $executionRanges }) {
        id order owner store initialCollateralToken finalOutputToken
      }
      swapExecutedContexts(limit: $limit, orderBy: id_ASC, where: { OR: $eventRanges }) {
        id owner timestamp marketToken reportParamsIsTokenInLong reportParamsTokenInAmount reportResultTokenOutAmount
        reportResultPriceImpactValue reportResultTokenInFeesFeeAmountForReceiver reportResultTokenInFeesFeeAmountForPool
        reportParamsPricesLongTokenPriceMin reportParamsPricesShortTokenPriceMin
      }
    }`,
    variables: {
      executionRanges: ranges,
      eventRanges: ranges,
      limit: 500,
    },
  });

  const actions = new Map<string, SwapTradeAction>();
  if (!events.length || !executions.length) return actions;
  if (events.length === 500 || executions.length === 500) throw new Error("Incomplete Solana swap executions");

  const { instructionRelations } = await query<{ instructionRelations: SwapRelation[] }>({
    query: `query SolanaSwapRelations($ids: [String!]!, $limit: Int!) {
      instructionRelations(limit: $limit, where: { innerId_in: $ids, innerType_eq: "SwapExecuted" }) {
        innerId parentId txHash
      }
    }`,
    variables: { ids: events.map(({ id }) => id), limit: events.length },
  });
  const relationsByEvent = new Map(instructionRelations.map((relation) => [relation.innerId, relation]));
  const executionsByOrder = new Map(
    executions
      .filter(({ owner, store: executionStore }) => owner === account && executionStore === store)
      .map((execution) => [execution.order, execution])
  );
  for (const order of orders) {
    const execution = executionsByOrder.get(order.order);
    if (!execution) continue;

    const executionEvents = events.filter(
      ({ id, owner }) => owner === account && relationsByEvent.get(id)?.parentId === execution.id
    );
    const action = toSwapTradeAction(order, execution, executionEvents, marketsInfoData, account, relationsByEvent);
    if (action) actions.set(order.id, action);
  }

  return actions;
}

function toSwapTradeAction(
  order: GmsolCompletedSwap,
  execution: SwapExecution,
  events: SwapEvent[],
  markets: Record<string, MarketInfo>,
  account: string,
  relations: Map<string, SwapRelation>
): SwapTradeAction | undefined {
  const hops = events.map((event) => {
    const market = markets[event.marketToken];
    if (!market || !["true", "false"].includes(event.reportParamsIsTokenInLong)) return undefined;

    const isTokenInLong = event.reportParamsIsTokenInLong === "true";
    const tokenIn = isTokenInLong ? market.longToken : market.shortToken;
    const tokenOut = isTokenInLong ? market.shortToken : market.longToken;
    const minPrice = isTokenInLong
      ? event.reportParamsPricesLongTokenPriceMin
      : event.reportParamsPricesShortTokenPriceMin;
    const feeAmount =
      BigInt(event.reportResultTokenInFeesFeeAmountForPool) + BigInt(event.reportResultTokenInFeesFeeAmountForReceiver);
    const price = gmsolUnitPriceToAppTokenPrice({ unitPrice: BigInt(minPrice), decimals: tokenIn.decimals });
    const impact = BigInt(event.reportResultPriceImpactValue);
    const impactUsd = gmsolUsdToAppUsd(bigMath.abs(impact));

    return {
      event,
      tokenIn,
      tokenOut,
      amountIn: BigInt(event.reportParamsTokenInAmount),
      amountOut: BigInt(event.reportResultTokenOutAmount),
      feeUsd: convertToUsd(feeAmount, tokenIn.decimals, price) ?? 0n,
      impactUsd: impact < 0n ? -impactUsd : impactUsd,
    };
  });

  // The execution can also emit internal conversions. Only show an unbroken route matching its endpoints.
  const route = hops.filter((hop): hop is NonNullable<typeof hop> => hop !== undefined);
  if (route.length !== events.length) return undefined;
  const first = route[0];
  const last = route.at(-1);
  if (
    !first ||
    !last ||
    first.tokenIn.address !== execution.initialCollateralToken ||
    last.tokenOut.address !== execution.finalOutputToken ||
    !route
      .slice(1)
      .every(
        (hop, index) => hop.tokenIn.address === route[index].tokenOut.address && hop.amountIn === route[index].amountOut
      )
  )
    return undefined;

  return {
    type: "swap",
    id: first.event.id,
    account,
    eventName: TradeActionType.OrderExecuted,
    orderType: order.kind === "LimitSwap" ? OrderType.LimitSwap : OrderType.MarketSwap,
    orderKey: order.order,
    initialCollateralToken: first.tokenIn,
    initialCollateralTokenAddress: first.tokenIn.address,
    targetCollateralToken: last.tokenOut,
    initialCollateralDeltaAmount: first.amountIn,
    executionAmountOut: last.amountOut,
    minOutputAmount: 0n,
    swapPath: events.map((event) => event.marketToken),
    swapFeeUsd: route.reduce((total, hop) => total + hop.feeUsd, 0n),
    swapImpactUsd: route.reduce((total, hop) => total + hop.impactUsd, 0n),
    shouldUnwrapNativeToken: false,
    twapParams: undefined,
    timestamp: Math.floor(Date.parse(first.event.timestamp) / 1000),
    transactionHash: relations.get(first.event.id)!.txHash,
  };
}
