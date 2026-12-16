import { maxUint256, zeroAddress } from "viem";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { getGmsolToken, getGmsolWrappedToken } from "config/gmsol/tokenLookup";
import {
  getGmsolMarketOrderCancelableAt,
  getIsGmsolDelayedChange,
} from "domain/gmsol/orderChanges/gmsolOrderChangeState";
import type { GmsolOrderChangesState } from "domain/gmsol/orderChanges/types";
import {
  getGmsolCreateOrderTitles,
  getGmsolOrderTitle,
  getGmsolSwapOrderTitles,
} from "domain/gmsol/orderTracking/orderStatusTitles";
import {
  buildGmsolAttachedTrigger,
  buildGmsolIncreaseAction,
  buildGmsolIncreaseOrder,
  buildGmsolTradeboxSwapAction,
  GmsolTradeboxError,
  type GmsolTradeboxErrorCode,
  type GmsolTriggerAmounts,
} from "domain/gmsol/tradebox/buildTradeboxOrderAction";
import { toGmsolOrderParams, toGmsolSwapParams, toGmsolUpdateParams } from "domain/gmsol/transactions/orderInputs";
import { getGmsolPositionOrderKind, isGmsolMarketKind } from "domain/gmsol/transactions/orderKinds";
import type { GmsolOrderStep } from "domain/gmsol/transactions/sendGmsolOrderTxn";
import type { GmsolOrderAction } from "domain/gmsol/transactions/types";
import type { ClosedMarkets } from "domain/synthetics/markets/types";
import type { OrderStatusTitleData } from "domain/synthetics/orders/getOrderStatusTitle";
import {
  getOrderBatchEntryRefs,
  OrderBatchEntryList,
  OrderTxnOrigin,
  type OrderBatch,
  type OrderBatchEntryRef,
  type OrderBatchUpdateParams,
} from "domain/synthetics/orders/orderBatch";
import { getIsPositionLiquidatedBeforeTrigger } from "domain/synthetics/trade/utils/warnings";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD, isFullClosePositionOrder } from "domain/tpsl/utils";
import type { ActiveSolanaSession } from "lib/solana/activeSession";
import type { MarketsInfoData } from "sdk/utils/markets/types";
import { getIsOrderChangeEnabled } from "sdk/utils/orderChanges/utils";
import { getOrderInfo } from "sdk/utils/orders";
import { DecreasePositionSwapType, OrderType, type OrdersInfoData } from "sdk/utils/orders/types";
import type { DecreasePositionOrderParams, OrderPayoutAddresses, SwapOrderParams } from "sdk/utils/orderTransactions";
import { getPositionKey } from "sdk/utils/positions";
import type { PositionInfo, PositionsInfoData } from "sdk/utils/positions/types";
import { nowInSeconds } from "sdk/utils/time";
import type { TokensData } from "sdk/utils/tokens/types";
import { TradeMode } from "sdk/utils/trade/types";

import {
  buildGmsolCancelAction,
  buildGmsolCloseAction,
  buildGmsolDepositAction,
  buildGmsolTriggerAction,
  buildGmsolUpdateAction,
  buildGmsolWithdrawAction,
} from "./buildOrderActions";

type CreateParams = OrderBatch["createOrderParams"][number];

export type GmsolOrderStepsInput = {
  orderBatch: OrderBatch;
  session: ActiveSolanaSession | undefined;
  marketsInfoData: MarketsInfoData | undefined;
  tokensData: TokensData | undefined;
  positionsInfoData: PositionsInfoData | undefined;
  // Current account snapshot, enriched by composeGmsolOrdersInfo/getOrderInfo. Never the component's captured order.
  ordersInfoData: OrdersInfoData | undefined;
  // When the display snapshot contains retained rows, only the fresh subset can authorize their mutation.
  freshOrdersInfoData?: OrdersInfoData;
  closedMarkets: ClosedMarkets | undefined;
  // undefined while delayed order changes are off for Solana: the batch is built as before PROT-341
  orderChanges?: Pick<
    GmsolOrderChangesState,
    "isActive" | "settings" | "settingsError" | "config" | "pendingOrderChanges"
  >;
};

export type GmsolOrderStepRefusalReason =
  | GmsolTradeboxErrorCode
  | "session"
  | "receiver"
  | "marketClosed"
  | "fields"
  | "unsupportedKind"
  | "staleOrder"
  | "orderDataUnavailable"
  | "orderChanged"
  | "callback"
  | "order"
  | "position"
  | "loading"
  | "orderChangeSettings"
  | "prepare"
  | "orderChangePending"
  | "requestNotExpired"
  | "orderChangeReplace";

export type GmsolOrderStepRefusal = {
  entry: OrderBatchEntryRef;
  reason: GmsolOrderStepRefusalReason;
  orderKey: string | undefined;
  title: OrderStatusTitleData | undefined;
};

export type GmsolOrderStepsResult = { steps: GmsolOrderStep[]; refusals: GmsolOrderStepRefusal[] };

class Refused extends Error {
  constructor(readonly reason: GmsolOrderStepRefusalReason) {
    super(reason);
  }
}

function requireInput(condition: unknown, reason: GmsolOrderStepRefusalReason): asserts condition {
  if (!condition) throw new Refused(reason);
}

function getRefusal(input: GmsolOrderStepsInput, entry: OrderBatchEntryRef, error: unknown): GmsolOrderStepRefusal {
  const { orderBatch, ordersInfoData } = input;
  const reason = error instanceof Refused ? error.reason : error instanceof GmsolTradeboxError ? error.code : "prepare";
  const orderKey =
    entry.list === OrderBatchEntryList.Cancel
      ? orderBatch.cancelOrderParams[entry.index].orderKey
      : entry.list === OrderBatchEntryList.Update
        ? orderBatch.updateOrderParams[entry.index].orderKey
        : undefined;
  const order = orderKey === undefined ? undefined : ordersInfoData?.[orderKey];
  const title = order && entry.list !== OrderBatchEntryList.Create ? getGmsolOrderTitle(order, entry.list) : undefined;
  return { entry, reason, orderKey, title };
}

function checkPayout(payout: OrderPayoutAddresses, owner: string) {
  requireInput(payout.receiver === owner, "receiver");
  requireInput(
    payout.cancellationReceiver === undefined ||
      payout.cancellationReceiver === zeroAddress ||
      payout.cancellationReceiver === owner,
    "receiver"
  );
  requireInput(payout.callbackContract === undefined || payout.callbackContract === zeroAddress, "callback");
}

function findPosition(p: {
  positions: PositionsInfoData;
  owner: string;
  market: string;
  collateral: string;
  isLong: boolean;
  targetKey: string | undefined;
}) {
  const displayKey = getPositionKey(p.owner, p.market, p.collateral, p.isLong);
  const requested = p.targetKey ?? displayKey;
  const matches = (position: PositionInfo) =>
    position.account === p.owner &&
    position.marketAddress === p.market &&
    position.collateralTokenAddress === p.collateral &&
    position.isLong === p.isLong;
  const keyed = p.positions[requested];
  if (keyed) {
    requireInput(keyed.key === requested && matches(keyed), "position");
    return keyed;
  }
  // No assumption that the API keys its snapshot by the UI display key. An ambiguous position or a
  // missing explicit existing target must not silently become an opening order.
  let position: PositionInfo | undefined;
  for (const id in p.positions) {
    const candidate = p.positions[id];
    if (!matches(candidate)) continue;
    requireInput(!position && candidate.key === id && (p.targetKey === undefined || p.targetKey === id), "position");
    position = candidate;
  }
  requireInput(position || p.targetKey === undefined || p.targetKey === displayKey, "position");
  return position;
}

function getListedToken(tokens: TokensData, address: string, reason: "receive" | "swap") {
  const token = tokens[address];
  const listed = getGmsolToken(address);
  requireInput(
    listed &&
      token &&
      token.address === address &&
      listed.decimals === token.decimals &&
      Boolean(listed.isNative) === Boolean(token.isNative) &&
      listed.wrappedAddress === token.wrappedAddress,
    reason
  );
  return token;
}

export function requiresGmsolUpdatePosition(update: OrderBatchUpdateParams) {
  return (
    (update.orderType === OrderType.LimitDecrease || update.orderType === OrderType.StopLossDecrease) &&
    update.sizeDeltaUsd !== FULL_POSITION_CLOSE_SIZE_DELTA_USD &&
    update.sizeDeltaUsd !== update.initial?.sizeDeltaUsd
  );
}

function buildExistingStep(input: GmsolOrderStepsInput, entry: OrderBatchEntryRef): GmsolOrderStep {
  const { orderBatch, session, ordersInfoData } = input;
  requireInput(session?.owner, "session");
  requireInput(ordersInfoData, "loading");
  const isCancel = entry.list === OrderBatchEntryList.Cancel;
  const params = isCancel ? orderBatch.cancelOrderParams[entry.index] : orderBatch.updateOrderParams[entry.index];
  const order = ordersInfoData[params.orderKey];
  requireInput(order && order.key === params.orderKey, "staleOrder");
  requireInput(!input.freshOrdersInfoData || input.freshOrdersInfoData[params.orderKey], "orderDataUnavailable");
  requireInput(!order.isTwap && order.solana?.orderAccount && order.solana.escrowTokens, "order");
  requireInput(order.solana.actionState === "pending", "staleOrder");
  requireInput(order.solana.callback === undefined, "callback");
  requireInput(order.account === session.owner && order.solana.rentReceiver === session.owner, "receiver");
  checkPayout(order, session.owner);
  checkPayout(params, session.owner);
  requireInput(orderBatch.target.orderKey === undefined || orderBatch.target.orderKey === order.key, "order");
  // until the delay is known a change could go to an instruction the store refuses
  requireInput(
    !input.orderChanges?.isActive || input.orderChanges.settings,
    input.orderChanges?.settingsError ? "orderChangeSettings" : "loading"
  );
  // one pending change per order while the delay is on; with no delay the store lets the owner close or update directly
  requireInput(
    !getIsOrderChangeEnabled(input.orderChanges?.config) || !input.orderChanges?.pendingOrderChanges[order.key],
    "orderChangePending"
  );
  if (isCancel) {
    const cancelableAt = getGmsolMarketOrderCancelableAt({ settings: input.orderChanges?.settings, order });
    requireInput(cancelableAt === undefined || BigInt(nowInSeconds()) >= cancelableAt, "requestNotExpired");
  }

  let action: GmsolOrderAction;
  if (isCancel) {
    // Closing an order only needs its accounts. This includes swap and market orders.
    action = buildGmsolCancelAction(order);
  } else {
    requireInput(!order.isSwap && getGmsolPositionOrderKind(order.orderType), "unsupportedKind");
    const listed = GMSOL_MARKETS.find((item) => item.marketTokenAddress === order.marketAddress);
    requireInput(listed, "market");
    const update = orderBatch.updateOrderParams[entry.index];
    const { marketsInfoData, tokensData } = input;
    requireInput(marketsInfoData && tokensData, "loading");
    const market = marketsInfoData[order.marketAddress];
    requireInput(
      market &&
        market.tradeMath === "gmsol" &&
        market.marketTokenAddress === order.marketAddress &&
        market.indexToken.address === listed.indexTokenAddress &&
        order.indexToken.address === listed.indexTokenAddress &&
        market.indexToken.decimals === tokensData[listed.indexTokenAddress]?.decimals &&
        market.indexToken.decimals === getGmsolToken(listed.indexTokenAddress)?.decimals,
      "market"
    );
    const current = getOrderInfo({ marketsInfoData, tokensData, wrappedNativeToken: getGmsolWrappedToken(), order });
    requireInput(current && !current.isSwap, "order");
    requireInput(
      update.orderType === order.orderType && update.indexTokenAddress === order.indexToken.address,
      "order"
    );
    // The form contains complete values, not a patch. Never restore an old size, trigger or bound
    // after an external edit, including when a full-close row is being replaced in a larger batch.
    const initial = update.initial;
    requireInput(
      initial &&
        initial.sizeDeltaUsd === current.sizeDeltaUsd &&
        initial.triggerPrice === current.triggerPrice &&
        initial.acceptablePrice === current.acceptablePrice,
      "orderChanged"
    );
    requireInput(
      update.executionFeeTopUp === 0n &&
        update.executionGasLimit === 0n &&
        update.validFromTime === 0n &&
        update.validFromTime === order.validFromTime &&
        update.autoCancel === false &&
        update.autoCancel === order.autoCancel &&
        update.minOutputAmount === order.minOutputAmount &&
        update.decreasePositionSwapType === order.decreasePositionSwapType,
      "fields"
    );
    // The audited builder decides whether an unlimited sentinel denotes an unsupported clear or
    // an unchanged bound on a size-only edit; getOrderInfo's scaled unlimited equivalents are valid.
    requireInput(update.acceptablePrice >= 0n, "acceptablePrice");
    requireInput(
      update.triggerPrice === current.triggerPrice || (update.triggerPrice > 0n && update.triggerPrice < maxUint256),
      "amounts"
    );
    const keepSize = update.sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD;
    requireInput(
      !keepSize || order.orderType === OrderType.LimitDecrease || order.orderType === OrderType.StopLossDecrease,
      "amounts"
    );
    requireInput(
      keepSize ||
        update.sizeDeltaUsd === current.sizeDeltaUsd ||
        (update.sizeDeltaUsd > 0n && update.sizeDeltaUsd < FULL_POSITION_CLOSE_SIZE_DELTA_USD),
      "amounts"
    );
    if (requiresGmsolUpdatePosition(update)) {
      requireInput(input.positionsInfoData, "loading");
      const position = findPosition({
        positions: input.positionsInfoData,
        owner: session.owner,
        market: current.marketAddress,
        collateral: current.initialCollateralTokenAddress,
        isLong: current.isLong,
        targetKey: orderBatch.target.positionKey,
      });
      requireInput(position, "position");
      requireInput(update.sizeDeltaUsd <= position.sizeInUsd, "amounts");
    }
    action = buildGmsolUpdateAction({
      order: current,
      changes: {
        sizeDeltaUsd: keepSize ? undefined : update.sizeDeltaUsd,
        triggerPrice: update.triggerPrice,
        acceptablePrice: update.acceptablePrice,
      },
    });
    if (action.type === "update") toGmsolUpdateParams(action.changes);
  }
  return {
    action,
    entries: [entry],
    titles: [getGmsolOrderTitle(order, isCancel ? "cancel" : "update")],
    trackExecution: false,
  };
}

function getCreateContext(input: GmsolOrderStepsInput, p: CreateParams) {
  const { session, marketsInfoData, positionsInfoData, tokensData, orderBatch } = input;
  requireInput(session?.owner, "session");
  requireInput(p.receiver === session.owner, "receiver");
  requireInput("marketAddress" in p && getGmsolPositionOrderKind(p.orderType), "unsupportedKind");
  requireInput(
    p.executionFeeAmount === 0n &&
      p.executionGasLimit === 0n &&
      p.validFromTime === 0n &&
      p.autoCancel === false &&
      p.referralCode === undefined &&
      (p.uiFeeReceiver === undefined || p.uiFeeReceiver === zeroAddress),
    "fields"
  );
  requireInput(p.swapPath.length === 0 && p.externalSwapQuote === undefined, "swap");
  requireInput(
    Number.isSafeInteger(p.allowedSlippage) && p.allowedSlippage >= 0 && p.allowedSlippage <= 10_000,
    "fields"
  );
  const isMarket = p.orderType === OrderType.MarketIncrease || p.orderType === OrderType.MarketDecrease;
  requireInput(
    isMarket
      ? p.triggerPrice === undefined
      : p.allowedSlippage === 0 && p.triggerPrice !== undefined && p.triggerPrice > 0n,
    "fields"
  );
  requireInput(!isMarket || !input.closedMarkets?.[p.marketAddress], "marketClosed");
  requireInput(marketsInfoData && tokensData && positionsInfoData, "loading");
  const marketInfo = marketsInfoData[p.marketAddress];
  const listed = GMSOL_MARKETS.find((item) => item.marketTokenAddress === p.marketAddress);
  const index = listed && getGmsolToken(listed.indexTokenAddress);
  requireInput(
    marketInfo &&
      listed &&
      index &&
      marketInfo.marketTokenAddress === p.marketAddress &&
      !marketInfo.isDisabled &&
      marketInfo.longTokenAddress === listed.longTokenAddress &&
      marketInfo.shortTokenAddress === listed.shortTokenAddress &&
      p.indexTokenAddress === listed.indexTokenAddress &&
      marketInfo.indexToken.address === index.address &&
      marketInfo.indexToken.decimals === index.decimals &&
      tokensData[index.address]?.decimals === index.decimals,
    "market"
  );
  requireInput(marketInfo.tradeMath === "gmsol", "math");
  const collateralToken = getListedToken(tokensData, p.collateralTokenAddress, "swap");
  requireInput(
    collateralToken.address === listed.longTokenAddress || collateralToken.address === listed.shortTokenAddress,
    "swap"
  );
  const position = findPosition({
    positions: positionsInfoData,
    owner: session.owner,
    market: p.marketAddress,
    collateral: p.collateralTokenAddress,
    isLong: p.isLong,
    targetKey: orderBatch.target.positionKey,
  });
  if (position) {
    requireInput(
      position.collateralToken.address === p.collateralTokenAddress &&
        position.indexToken.address === p.indexTokenAddress &&
        position.indexToken.decimals === index.decimals &&
        position.marketInfo?.tradeMath === "gmsol" &&
        position.marketInfo.marketTokenAddress === p.marketAddress &&
        !position.marketInfo.isDisabled,
      "position"
    );
  }
  return { marketInfo, collateralToken, position, tokensData };
}

function getTriggerAmounts(p: DecreasePositionOrderParams, positionSizeUsd: bigint): GmsolTriggerAmounts {
  requireInput(
    p.orderType === OrderType.LimitDecrease || p.orderType === OrderType.StopLossDecrease,
    "unsupportedKind"
  );
  requireInput(p.minOutputUsd === 0n && p.receiveTokenAddress === p.collateralTokenAddress, "receive");
  const sizeDeltaUsd = p.sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD ? positionSizeUsd : p.sizeDeltaUsd;
  // Never rely on the program capping an oversized requested decrease at execution.
  requireInput(sizeDeltaUsd > 0n && sizeDeltaUsd <= positionSizeUsd, "amounts");
  return {
    sizeDeltaUsd,
    collateralDeltaAmount: p.collateralDeltaAmount,
    acceptablePrice: p.acceptablePrice,
    triggerPrice: p.triggerPrice,
    triggerOrderType: p.orderType,
    decreaseSwapType: p.decreasePositionSwapType,
  };
}

function buildSingleCreate(input: GmsolOrderStepsInput, entry: OrderBatchEntryRef): GmsolOrderStep {
  const { orderBatch: batch } = input;
  const p = batch.createOrderParams[entry.index];
  const { marketInfo, collateralToken, position, tokensData } = getCreateContext(input, p);
  requireInput(position, "position");
  requireInput("marketAddress" in p, "unsupportedKind");
  let action: GmsolOrderAction;
  const payToken = "payTokenAddress" in p ? getListedToken(tokensData, p.payTokenAddress, "swap") : undefined;
  if (batch.origin === OrderTxnOrigin.EditCollateral) {
    requireInput(
      p.sizeDeltaUsd === 0n && p.sizeDeltaInTokens === 0n && p.acceptablePrice === position.markPrice,
      "amounts"
    );
    if ("payTokenAddress" in p) {
      requireInput(
        p.orderType === OrderType.MarketIncrease &&
          payToken?.address === p.payTokenAddress &&
          p.payTokenAmount === p.collateralDeltaAmount,
        "fields"
      );
      action = buildGmsolDepositAction({
        position,
        payToken,
        amount: p.payTokenAmount,
        allowedSlippage: p.allowedSlippage,
      });
    } else {
      requireInput(
        p.orderType === OrderType.MarketDecrease &&
          p.minOutputUsd === 0n &&
          p.decreasePositionSwapType === DecreasePositionSwapType.NoSwap,
        "fields"
      );
      const receiveToken = getListedToken(tokensData, p.receiveTokenAddress, "receive");
      action = buildGmsolWithdrawAction({
        position,
        receiveToken,
        amount: p.collateralDeltaAmount,
        allowedSlippage: p.allowedSlippage,
      });
    }
  } else {
    requireInput("receiveTokenAddress" in p, "unsupportedKind");
    if (batch.origin === OrderTxnOrigin.Close) {
      requireInput(p.orderType === OrderType.MarketDecrease && p.minOutputUsd === 0n, "fields");
      const receiveToken = getListedToken(tokensData, p.receiveTokenAddress, "receive");
      action = buildGmsolCloseAction({
        position,
        receiveToken,
        allowedSlippage: p.allowedSlippage,
        decreaseAmounts: {
          sizeDeltaUsd: p.sizeDeltaUsd,
          collateralDeltaAmount: p.collateralDeltaAmount,
          acceptablePrice: p.acceptablePrice,
          decreaseSwapType: p.decreasePositionSwapType,
        },
      });
    } else {
      action = buildGmsolTriggerAction(position, getTriggerAmounts(p, position.sizeInUsd));
    }
  }
  return createStep({ action, entries: [entry], marketInfo, collateralToken, payToken });
}

function createStep(
  p: Parameters<typeof getGmsolCreateOrderTitles>[1] & { action: GmsolOrderAction; entries: OrderBatchEntryRef[] }
): GmsolOrderStep {
  const { action, entries } = p;
  requireInput(action.type === "create", "prepare");
  for (const order of action.orders) toGmsolOrderParams(order);
  return {
    action,
    entries,
    titles: getGmsolCreateOrderTitles(action, p),
    trackExecution: action.orders.some((order) => isGmsolMarketKind(order.kind)),
  };
}

function isSwapParams(p: CreateParams): p is SwapOrderParams {
  return p.orderType === OrderType.MarketSwap || p.orderType === OrderType.LimitSwap;
}

/** A TradeBox swap is one standalone step: a gmsol swap order, or a wallet-only SOL wrap or WSOL unwrap. */
function buildTradeboxSwap(input: GmsolOrderStepsInput, entry: OrderBatchEntryRef): GmsolOrderStep {
  const { session, tokensData, orderBatch } = input;
  const p = orderBatch.createOrderParams[entry.index];
  requireInput(isSwapParams(p) && !("marketAddress" in p), "unsupportedKind");
  requireInput(session?.owner, "session");
  requireInput(p.receiver === session.owner, "receiver");
  requireInput(
    p.executionFeeAmount === 0n &&
      p.executionGasLimit === 0n &&
      p.validFromTime === 0n &&
      p.autoCancel === false &&
      p.referralCode === undefined &&
      (p.uiFeeReceiver === undefined || p.uiFeeReceiver === zeroAddress),
    "fields"
  );
  requireInput(p.externalSwapQuote === undefined, "swap");
  const isMarket = p.orderType === OrderType.MarketSwap;
  requireInput(
    Number.isSafeInteger(p.allowedSlippage) &&
      p.allowedSlippage >= 0 &&
      p.allowedSlippage <= 10_000 &&
      (isMarket || p.allowedSlippage === 0),
    "fields"
  );
  requireInput(!isMarket || p.swapPath.every((market) => !input.closedMarkets?.[market]), "marketClosed");
  requireInput(tokensData, "loading");
  const fromToken = getListedToken(tokensData, p.payTokenAddress, "swap");
  const toToken = getListedToken(tokensData, p.receiveTokenAddress, "receive");
  const action = buildGmsolTradeboxSwapAction({
    fromToken,
    toToken,
    amountIn: p.payTokenAmount,
    amountOut: p.expectedOutputAmount ?? 0n,
    minOutputAmount: p.minOutputAmount,
    swapPath: p.swapPath,
    tradeMode: isMarket ? TradeMode.Market : TradeMode.Limit,
    allowedSlippage: p.allowedSlippage,
  });
  if (action.type === "swap") toGmsolSwapParams(action.order);
  return {
    action,
    entries: [entry],
    titles: getGmsolSwapOrderTitles(action, { fromToken, toToken, expectedOutputAmount: p.expectedOutputAmount }),
    // Wrapping creates no order, so there is no keeper execution to follow.
    trackExecution: action.type === "swap" && action.order.kind === "MarketSwap",
  };
}

function buildTradeboxIncrease(input: GmsolOrderStepsInput, entries: OrderBatchEntryRef[]): GmsolOrderStep {
  const [p, ...sidecars] = input.orderBatch.createOrderParams;
  const { marketInfo, collateralToken, position, tokensData } = getCreateContext(input, p);
  requireInput(
    "marketAddress" in p &&
      "payTokenAddress" in p &&
      (p.orderType === OrderType.MarketIncrease || p.orderType === OrderType.LimitIncrease),
    "unsupportedKind"
  );
  const payToken = getListedToken(tokensData, p.payTokenAddress, "swap");
  const primary = buildGmsolIncreaseOrder({
    marketInfo,
    collateralToken,
    fromToken: payToken,
    isLong: p.isLong,
    tradeMode: p.orderType === OrderType.MarketIncrease ? TradeMode.Market : TradeMode.Limit,
    allowedSlippage: p.allowedSlippage,
    amounts: {
      initialCollateralAmount: p.payTokenAmount,
      sizeDeltaUsd: p.sizeDeltaUsd,
      acceptablePrice: p.acceptablePrice,
      triggerPrice: p.triggerPrice,
      limitOrderType: p.orderType === OrderType.LimitIncrease ? p.orderType : undefined,
      swapStrategy: { type: "noSwap" },
    },
  });
  // Match selectTradeboxExistingPositionForPreview: a limit beyond liquidation opens a new position.
  const beyondLiquidation =
    p.orderType === OrderType.LimitIncrease &&
    getIsPositionLiquidatedBeforeTrigger({
      liqPrice: position?.liquidationPrice,
      triggerPrice: p.triggerPrice,
      isLong: p.isLong,
    });
  const existingPositionSizeUsd = beyondLiquidation ? undefined : position?.sizeInUsd;
  const triggers = sidecars.map((sidecar) => {
    getCreateContext(input, sidecar);
    requireInput(
      "marketAddress" in sidecar &&
        "receiveTokenAddress" in sidecar &&
        sidecar.marketAddress === p.marketAddress &&
        sidecar.collateralTokenAddress === p.collateralTokenAddress &&
        sidecar.isLong === p.isLong,
      "tpsl"
    );
    return buildGmsolAttachedTrigger({
      primary,
      existingPositionSizeUsd,
      decrease: getTriggerAmounts(sidecar, p.sizeDeltaUsd + (existingPositionSizeUsd ?? 0n)),
    });
  });
  const action = buildGmsolIncreaseAction({ primary, triggers, existingPositionSizeUsd });
  return createStep({ action, entries, marketInfo, collateralToken, payToken });
}

/** TP/SL modal rows are take-profit then stop-loss. The three neutral lists retain indices, not cross-list ordering. */
function pairTriggerSteps(input: GmsolOrderStepsInput, steps: GmsolOrderStep[]): GmsolOrderStep[] {
  const { orderBatch: batch, positionsInfoData, ordersInfoData } = input;
  const key = batch.target.positionKey;
  const position = key && positionsInfoData?.[key];
  requireInput(position && position.account === input.session?.owner, "position");
  const byKind = new Map<OrderType, { change?: GmsolOrderStep; cancel?: GmsolOrderStep }>();
  for (const step of steps) {
    const [ref] = step.entries;
    let kind: OrderType;
    if (step.action.type === "create") kind = batch.createOrderParams[ref.index].orderType;
    else {
      const p =
        ref.list === OrderBatchEntryList.Update
          ? batch.updateOrderParams[ref.index]
          : batch.cancelOrderParams[ref.index];
      const order = ordersInfoData?.[p.orderKey];
      requireInput(
        order &&
          !order.isTwap &&
          !order.isSwap &&
          order.marketAddress === position.marketAddress &&
          order.initialCollateralTokenAddress === position.collateralTokenAddress &&
          order.isLong === position.isLong &&
          (order.solana?.positionAccount === undefined || order.solana.positionAccount === position.contractKey) &&
          isFullClosePositionOrder(order, position.sizeInUsd),
        "tpsl"
      );
      kind = order.orderType;
    }
    requireInput(kind === OrderType.LimitDecrease || kind === OrderType.StopLossDecrease, "tpsl");
    const row = byKind.get(kind) ?? {};
    if (step.action.type === "cancel") {
      requireInput(!row.cancel, "tpsl");
      row.cancel = step;
    } else {
      requireInput(!row.change, "tpsl");
      row.change = step;
    }
    byKind.set(kind, row);
  }
  const ordered: GmsolOrderStep[] = [];
  for (const kind of [OrderType.LimitDecrease, OrderType.StopLossDecrease]) {
    const row = byKind.get(kind);
    if (!row) continue;
    requireInput(row.change, "tpsl");
    ordered.push(row.change);
    if (row.cancel) {
      // the new order is created at once while the replaced one can still fill until its cancel takes effect
      requireInput(!getIsGmsolDelayedChange(input.orderChanges?.config, kind), "orderChangeReplace");
      requireInput(
        row.change.action.type === "create" && row.change.action.orders[0].sizeDeltaUsd === position.sizeInUsd,
        "tpsl"
      );
      const create = batch.createOrderParams[row.change.entries[0].index];
      const replaced = ordersInfoData?.[batch.cancelOrderParams[row.cancel.entries[0].index].orderKey];
      requireInput(
        replaced &&
          "decreasePositionSwapType" in create &&
          create.decreasePositionSwapType !== replaced.decreasePositionSwapType,
        "tpsl"
      );
      ordered.push(row.cancel);
    }
  }
  return ordered;
}

// Snapshot once, preserving shared token/market references across titles. An input refresh or a consumer mutation must
// not change a validated intent (or the title associated with it). Never freeze an object borrowed from the app store.
function snapshotResult(value: GmsolOrderStepsResult): GmsolOrderStepsResult {
  const snapshot = structuredClone(value);
  const freeze = (object: object) => {
    if (Object.isFrozen(object)) return;
    Object.freeze(object);
    for (const child of Object.values(object)) if (child !== null && typeof child === "object") freeze(child);
  };
  freeze(snapshot);
  return snapshot;
}

export function buildGmsolOrderSteps(input: GmsolOrderStepsInput): GmsolOrderStepsResult {
  return snapshotResult(previewGmsolOrderSteps(input));
}

/** Synchronous validation only: title data still references the current store snapshot. */
export function previewGmsolOrderSteps(input: GmsolOrderStepsInput): GmsolOrderStepsResult {
  const { orderBatch: batch } = input;
  const entries = getOrderBatchEntryRefs(batch);
  const steps: GmsolOrderStep[] = [];
  const refusals: GmsolOrderStepRefusal[] = [];
  const creates = batch.createOrderParams.length;
  const updates = batch.updateOrderParams.length;
  const cancels = batch.cancelOrderParams.length;
  if (!entries.length) return { steps, refusals };
  const refusedBatch = (error: unknown) => ({
    steps: [],
    refusals: entries.map((entry) => getRefusal(input, entry, error)),
  });
  const partialCancel = batch.origin === OrderTxnOrigin.Cancel && !creates && !updates;
  try {
    requireInput(batch.evmTxnParams === undefined, "fields");
    if (batch.origin !== OrderTxnOrigin.Cancel && batch.origin !== OrderTxnOrigin.Update) {
      requireInput(batch.target.orderKey === undefined, "order");
    }
    switch (batch.origin) {
      case OrderTxnOrigin.Cancel:
        requireInput(partialCancel, "fields");
        break;
      case OrderTxnOrigin.Update:
        requireInput(updates === 1 && !creates && !cancels, "fields");
        break;
      case OrderTxnOrigin.Close:
      case OrderTxnOrigin.EditCollateral:
        requireInput(creates === 1 && !updates && !cancels && batch.target.positionKey, "position");
        break;
      case OrderTxnOrigin.Tradebox:
        requireInput(creates && !updates && !cancels, "tpslEdit");
        if (isSwapParams(batch.createOrderParams[0])) {
          requireInput(creates === 1 && batch.target.positionKey === undefined, "fields");
          return { steps: [buildTradeboxSwap(input, entries[0])], refusals };
        }
        if ("payTokenAddress" in batch.createOrderParams[0]) {
          return { steps: [buildTradeboxIncrease(input, entries)], refusals };
        }
        requireInput(creates === 1, "tpsl");
        requireInput(batch.target.positionKey, "position");
        break;
      case OrderTxnOrigin.Triggers:
        requireInput(batch.target.positionKey, "position");
        break;
      default:
        throw new Refused("mode");
    }
  } catch (error) {
    return refusedBatch(error);
  }

  const touched = new Set<string>();
  for (const entry of entries) {
    try {
      if (entry.list === OrderBatchEntryList.Create) steps.push(buildSingleCreate(input, entry));
      else {
        const step = buildExistingStep(input, entry);
        if (step.action.type === "update" || step.action.type === "cancel") {
          requireInput(!touched.has(step.action.order.address), "order");
          touched.add(step.action.order.address);
        }
        steps.push(step);
      }
    } catch (error) {
      if (!partialCancel) return refusedBatch(error);
      refusals.push(getRefusal(input, entry, error));
    }
  }
  if (batch.origin === OrderTxnOrigin.Triggers) {
    try {
      return { steps: pairTriggerSteps(input, steps), refusals };
    } catch (error) {
      return refusedBatch(error);
    }
  }
  return { steps, refusals };
}
