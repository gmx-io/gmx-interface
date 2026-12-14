import { GMSOL_MARKETS, GMSOL_MAX_SWAP_PATH_LENGTH } from "config/gmsol/markets";
import { GMSOL_MAX_TRIGGERS_PER_INCREASE, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";
import { GMSOL_TOKENS } from "config/gmsol/tokens";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import type { MarketInfo } from "sdk/utils/markets/types";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";
import { getIsUnwrap, getIsWrap } from "sdk/utils/tokens";
import type { TokenData } from "sdk/utils/tokens/types";
import { applySlippageToMinOut, applySlippageToPrice } from "sdk/utils/trade/trade";
import { TradeMode, type DecreasePositionAmounts, type IncreasePositionAmounts } from "sdk/utils/trade/types";

import type { GmsolCreateOrder, GmsolOrderAction, GmsolSwapOrder } from "../transactions/types";

export type GmsolTradeboxErrorCode =
  | "market"
  | "math"
  | "mode"
  | "amounts"
  | "swap"
  | "receive"
  | "acceptablePrice"
  | "tokenProgram"
  | "swapPath"
  | "unwrapReceive"
  | "tpsl"
  | "tpslEdit";

export class GmsolTradeboxError extends Error {
  constructor(readonly code: GmsolTradeboxErrorCode) {
    super(`Solana order entry is unavailable: ${code}`);
    this.name = "GmsolTradeboxError";
  }
}

export type GmsolTriggerAmounts = Pick<
  DecreasePositionAmounts,
  | "triggerOrderType"
  | "triggerPrice"
  | "acceptablePrice"
  | "sizeDeltaUsd"
  | "collateralDeltaAmount"
  | "decreaseSwapType"
>;

type IncreaseInput = {
  marketInfo: MarketInfo | undefined;
  fromToken: TokenData | undefined;
  collateralToken: TokenData | undefined;
  amounts:
    | (Pick<
        IncreasePositionAmounts,
        "initialCollateralAmount" | "sizeDeltaUsd" | "limitOrderType" | "acceptablePrice" | "triggerPrice"
      > & { minOutputAmount: bigint; swapPath: readonly string[] })
    | undefined;
  tradeMode: TradeMode;
  isLong: boolean;
  allowedSlippage: number;
};

/** Shared previews stay in application units; the transaction adapter owns ABI conversion. */
export function buildGmsolIncreaseOrder({
  marketInfo,
  fromToken,
  collateralToken,
  amounts,
  tradeMode,
  isLong,
  allowedSlippage,
}: IncreaseInput): GmsolCreateOrder {
  const market = GMSOL_MARKETS.find((item) => item.marketTokenAddress === marketInfo?.marketTokenAddress);
  if (!market || !marketInfo || marketInfo.isDisabled) throw new GmsolTradeboxError("market");
  if (marketInfo.tradeMath !== "gmsol") throw new GmsolTradeboxError("math");
  if (tradeMode !== TradeMode.Market && tradeMode !== TradeMode.Limit) throw new GmsolTradeboxError("mode");
  if (!fromToken || !collateralToken || !amounts || amounts.initialCollateralAmount <= 0n || amounts.sizeDeltaUsd <= 0n)
    throw new GmsolTradeboxError("amounts");
  const payWithNativeSol = fromToken.isNative === true && fromToken.address === NATIVE_TOKEN_ADDRESS;
  if (collateralToken.address !== market.longTokenAddress && collateralToken.address !== market.shortTokenAddress)
    throw new GmsolTradeboxError("swap");
  const payToken = payWithNativeSol ? fromToken.wrappedAddress : fromToken.address;
  const swapPath = [...amounts.swapPath];
  let routedToken = payToken;
  for (const marketToken of swapPath) {
    const routeMarket = GMSOL_MARKETS.find((item) => item.marketTokenAddress === marketToken);
    if (
      !routeMarket ||
      (routedToken !== routeMarket.longTokenAddress && routedToken !== routeMarket.shortTokenAddress)
    ) {
      throw new GmsolTradeboxError("swapPath");
    }
    routedToken =
      routedToken === routeMarket.longTokenAddress ? routeMarket.shortTokenAddress : routeMarket.longTokenAddress;
  }
  if (
    !payToken ||
    (swapPath.length === 0 && payToken !== collateralToken.address) ||
    (swapPath.length > 0 && (routedToken !== collateralToken.address || amounts.minOutputAmount <= 0n))
  )
    throw new GmsolTradeboxError("swapPath");
  if (
    [market.longTokenAddress, market.shortTokenAddress].some(
      (mint) => GMSOL_TOKENS.find((token) => token.address === mint)?.tokenProgram !== SOLANA_TOKEN_PROGRAM_ID
    )
  )
    throw new GmsolTradeboxError("tokenProgram");
  if (tradeMode === TradeMode.Limit && amounts.limitOrderType !== OrderType.LimitIncrease)
    throw new GmsolTradeboxError("mode");
  return {
    kind: tradeMode === TradeMode.Market ? "MarketIncrease" : "LimitIncrease",
    market,
    collateralToken: collateralToken.address,
    indexTokenDecimals: marketInfo.indexToken.decimals,
    isLong,
    sizeDeltaUsd: amounts.sizeDeltaUsd,
    // The request escrows the payment, before execution fees/impact affect the preview.
    collateralDeltaAmount: amounts.initialCollateralAmount,
    minOutput: applySlippageToMinOut(allowedSlippage, amounts.minOutputAmount),
    acceptablePrice:
      tradeMode === TradeMode.Market
        ? applySlippageToPrice(allowedSlippage, amounts.acceptablePrice, true, isLong)
        : amounts.acceptablePrice,
    triggerPrice: tradeMode === TradeMode.Limit ? amounts.triggerPrice : undefined,
    payToken,
    payWithNativeSol,
    receiveToken: undefined,
    swapPath,
    // gmsol refunds a cancelled order's escrowed WSOL as native SOL only with this flag.
    unwrapNative: payWithNativeSol,
    validFromTs: undefined,
    decreaseSwapType: undefined,
  };
}

export function buildGmsolAttachedTrigger({
  primary,
  decrease,
  existingPositionSizeUsd,
}: {
  primary: GmsolCreateOrder;
  decrease: GmsolTriggerAmounts;
  existingPositionSizeUsd: bigint | undefined;
}): GmsolCreateOrder {
  if (
    (decrease.triggerOrderType !== OrderType.LimitDecrease &&
      decrease.triggerOrderType !== OrderType.StopLossDecrease) ||
    decrease.sizeDeltaUsd <= 0n ||
    decrease.sizeDeltaUsd > (existingPositionSizeUsd ?? 0n) + primary.sizeDeltaUsd
  )
    throw new GmsolTradeboxError("tpsl");
  return {
    ...primary,
    kind: decrease.triggerOrderType === OrderType.LimitDecrease ? "LimitDecrease" : "StopLossDecrease",
    sizeDeltaUsd: decrease.sizeDeltaUsd,
    collateralDeltaAmount: decrease.collateralDeltaAmount,
    minOutput: 0n,
    triggerPrice: decrease.triggerPrice,
    acceptablePrice: decrease.acceptablePrice,
    decreaseSwapType: getGmsolDecreaseSwapType(decrease.decreaseSwapType),
    payToken: undefined,
    payWithNativeSol: false,
    swapPath: [],
    unwrapNative: false,
  };
}

export function buildGmsolIncreaseAction({
  primary,
  triggers,
  existingPositionSizeUsd,
}: {
  primary: GmsolCreateOrder;
  triggers: GmsolCreateOrder[];
  existingPositionSizeUsd: bigint | undefined;
}): GmsolOrderAction {
  if (
    triggers.length > GMSOL_MAX_TRIGGERS_PER_INCREASE ||
    new Set(triggers.map((order) => order.kind)).size !== triggers.length ||
    (triggers.length > 0 && primary.kind === "LimitIncrease")
  )
    throw new GmsolTradeboxError("tpsl");
  return { type: "create", orders: [primary, ...triggers], atomic: triggers.length > 0, existingPositionSizeUsd };
}

/** Swap entry for the shared Swap tab: wrap/unwrap wallet SOL or a gmsol market/limit swap order. */
export function buildGmsolTradeboxSwapAction({
  fromToken,
  toToken,
  amountIn,
  amountOut,
  minOutputAmount,
  swapPath,
  tradeMode,
  allowedSlippage,
}: {
  fromToken: TokenData | undefined;
  toToken: TokenData | undefined;
  amountIn: bigint;
  /** Expected out amount; a limit swap executes at this amount. */
  amountOut: bigint;
  /** Out amount before slippage, which a market swap bounds by `allowedSlippage`. */
  minOutputAmount: bigint;
  swapPath: readonly string[];
  tradeMode: TradeMode;
  allowedSlippage: number;
}): GmsolOrderAction {
  if (tradeMode !== TradeMode.Market && tradeMode !== TradeMode.Limit) throw new GmsolTradeboxError("mode");
  if (!fromToken || !toToken || amountIn <= 0n) throw new GmsolTradeboxError("amounts");
  if (getIsWrap(fromToken, toToken)) {
    if (tradeMode !== TradeMode.Market) throw new GmsolTradeboxError("mode");
    return { type: "wrap", lamports: amountIn };
  }
  if (fromToken.isWrapped) {
    // Paying WSOL only unwraps: closing the wallet's WSOL account returns all lamports, never a partial swap.
    if (!getIsUnwrap(fromToken, toToken)) throw new GmsolTradeboxError("unwrapReceive");
    if (tradeMode !== TradeMode.Market) throw new GmsolTradeboxError("mode");
    return { type: "unwrapAll" };
  }
  if (!swapPath.length || swapPath.length > GMSOL_MAX_SWAP_PATH_LENGTH) throw new GmsolTradeboxError("swapPath");
  const market = GMSOL_MARKETS.find((item) => item.marketTokenAddress === swapPath[swapPath.length - 1]);
  if (!market) throw new GmsolTradeboxError("market");
  const payWithNativeSol = fromToken.isNative === true && fromToken.address === NATIVE_TOKEN_ADDRESS;
  const unwrapNative = toToken.isNative === true && toToken.address === NATIVE_TOKEN_ADDRESS;
  const payToken = payWithNativeSol ? fromToken.wrappedAddress ?? "" : fromToken.address;
  const outToken = unwrapNative ? toToken.wrappedAddress ?? "" : toToken.address;
  if (!payToken || !outToken) throw new GmsolTradeboxError("amounts");
  const isLimit = tradeMode === TradeMode.Limit;
  if (amountOut <= 0n) throw new GmsolTradeboxError("amounts");
  const order: GmsolSwapOrder = {
    kind: isLimit ? "LimitSwap" : "MarketSwap",
    market,
    swapPath: [...swapPath],
    payToken,
    payWithNativeSol,
    outToken,
    unwrapNative,
    amountIn,
    // A market swap bounds the output by slippage; a limit swap executes at the limit amount itself.
    minOutput: isLimit ? amountOut : applySlippageToMinOut(allowedSlippage, minOutputAmount),
  };
  if (order.minOutput <= 0n) throw new GmsolTradeboxError("amounts");
  return { type: "swap", order };
}

/** The shared TP/SL tab creates a trigger against the selected existing position. */
export function buildGmsolTradeboxTriggerAction({
  marketInfo,
  collateralToken,
  amounts,
  isLong,
}: {
  marketInfo: MarketInfo | undefined;
  collateralToken: TokenData | undefined;
  amounts: GmsolTriggerAmounts | undefined;
  isLong: boolean;
}): GmsolOrderAction {
  const market = getGmsolDecreaseMarket(marketInfo);
  if (
    !marketInfo ||
    !collateralToken ||
    !amounts ||
    amounts.sizeDeltaUsd <= 0n ||
    amounts.triggerPrice === undefined ||
    amounts.triggerPrice <= 0n
  )
    throw new GmsolTradeboxError("amounts");
  if (amounts.triggerOrderType !== OrderType.LimitDecrease && amounts.triggerOrderType !== OrderType.StopLossDecrease)
    throw new GmsolTradeboxError("mode");
  return {
    type: "create",
    atomic: false,
    existingPositionSizeUsd: undefined,
    orders: [
      {
        market,
        kind: amounts.triggerOrderType === OrderType.LimitDecrease ? "LimitDecrease" : "StopLossDecrease",
        collateralToken: collateralToken.address,
        indexTokenDecimals: marketInfo.indexToken.decimals,
        isLong,
        sizeDeltaUsd: amounts.sizeDeltaUsd,
        collateralDeltaAmount: amounts.collateralDeltaAmount,
        minOutput: 0n,
        acceptablePrice: amounts.acceptablePrice,
        triggerPrice: amounts.triggerPrice,
        payToken: undefined,
        payWithNativeSol: false,
        receiveToken: undefined,
        swapPath: [],
        unwrapNative: false,
        validFromTs: undefined,
        decreaseSwapType: getGmsolDecreaseSwapType(amounts.decreaseSwapType),
      },
    ],
  };
}

/** The listed market a decrease order on an existing position goes to, with the checks the order builder repeats. */
export function getGmsolDecreaseMarket(marketInfo: MarketInfo | undefined) {
  const market = GMSOL_MARKETS.find((item) => item.marketTokenAddress === marketInfo?.marketTokenAddress);
  if (!market || !marketInfo || marketInfo.isDisabled) throw new GmsolTradeboxError("market");
  if (marketInfo.tradeMath !== "gmsol") throw new GmsolTradeboxError("math");
  if (
    [market.longTokenAddress, market.shortTokenAddress].some(
      (mint) => GMSOL_TOKENS.find((token) => token.address === mint)?.tokenProgram !== SOLANA_TOKEN_PROGRAM_ID
    )
  )
    throw new GmsolTradeboxError("tokenProgram");
  return market;
}

export function getGmsolDecreaseSwapType(type: DecreasePositionSwapType) {
  switch (type) {
    case DecreasePositionSwapType.NoSwap:
      return "NoSwap" as const;
    case DecreasePositionSwapType.SwapPnlTokenToCollateralToken:
      return "PnlTokenToCollateralToken" as const;
    case DecreasePositionSwapType.SwapCollateralTokenToPnlToken:
      return "CollateralToPnlToken" as const;
    default:
      throw new GmsolTradeboxError("swap");
  }
}
