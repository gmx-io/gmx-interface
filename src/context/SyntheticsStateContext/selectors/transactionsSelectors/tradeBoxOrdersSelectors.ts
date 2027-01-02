import { t } from "@lingui/macro";

import { UI_FEE_RECEIVER_ACCOUNT } from "config/ui";
import { createSelector } from "context/SyntheticsStateContext/utils";
import { getExternalOrderSwapMinimum } from "domain/synthetics/externalSwaps/orderSwap";
import { buildTradeboxIncreaseParams, buildTradeboxTriggerParams } from "domain/synthetics/orders/tradeboxOrderBatch";
import { getWrappedTokenAddress } from "domain/tokens/utils";
import { getContract } from "sdk/configs/contracts";
import { getAutoCancelOrdersCount } from "sdk/utils/orders";
import { OrderType } from "sdk/utils/orders/types";
import {
  buildDecreaseOrderPayload,
  buildIncreaseOrderPayload,
  buildSwapOrderPayload,
  buildTwapOrdersPayloads,
  type CommonOrderParams,
  SwapOrderParams,
} from "sdk/utils/orderTransactions";
import { applySlippageToMinOut } from "sdk/utils/trade/trade";
import { TradeMode } from "sdk/utils/trade/types";
import { getIsValidTwapParams } from "sdk/utils/twap";

import {
  selectAccount,
  selectChainId,
  selectIsAutoCancelTPSLEnabled,
  selectMaxAutoCancelOrders,
  selectSigner,
  selectSwapRouting,
  selectUserReferralInfo,
} from "../globalSelectors";
import { makeSelectOrdersByPositionKey } from "../orderSelectors";
import {
  selectTradeboxAllowedSlippage,
  selectTradeboxCollateralToken,
  selectTradeboxCollateralTokenAddress,
  selectTradeboxDecreasePositionAmounts,
  selectTradeboxExecutionFee,
  selectTradeboxFromToken,
  selectTradeboxFromTokenAddress,
  selectTradeboxIsFromTokenGmxAccount,
  selectTradeboxIncreasePositionAmounts,
  selectTradeboxMarketAddress,
  selectTradeboxMarketInfo,
  selectTradeboxSelectedPosition,
  selectTradeboxSelectedPositionKey,
  selectTradeboxSwapAmounts,
  selectTradeboxToTokenAddress,
  selectTradeboxTradeFlags,
  selectTradeboxTradeMode,
  selectTradeboxTradeRatios,
  selectTradeboxTriggerPrice,
  selectTradeboxTwapDuration,
  selectTradeboxTwapNumberOfParts,
} from "../tradeboxSelectors";

// A swap has no position market, so Solana's own swap routing also marks a gmsol TradeBox.
export const selectTradeboxIsGmsol = createSelector(
  (q) => q(selectTradeboxMarketInfo)?.tradeMath === "gmsol" || q(selectSwapRouting) !== undefined
);

// These fields disappear when a form is reduced to raw order params. Reject a stale quote rather than
// reinterpreting a Limit as a fresh Market, or an empty route as a no-swap payment.
export const selectTradeboxDraftError = createSelector((q): string | undefined => {
  if (!q(selectTradeboxIsGmsol)) return undefined;
  const { isIncrease, isTrigger, isMarket, isLimit, isSwap } = q(selectTradeboxTradeFlags);
  if (isSwap) {
    if (!isMarket && !isLimit) return t`This order type is not supported on Solana`;
    const amounts = q(selectTradeboxSwapAmounts);
    return amounts?.swapStrategy.externalSwapQuote ? t`This order type is not supported on Solana` : undefined;
  }
  if (isTrigger) {
    const position = q(selectTradeboxSelectedPosition);
    return !position || position.account !== q(selectAccount) ? t`Select a position` : undefined;
  }
  if (!isIncrease) return t`This order type is not supported on Solana`;
  const amounts = q(selectTradeboxIncreasePositionAmounts);
  if (!amounts) return undefined;
  const { swapStrategy } = amounts;
  if (swapStrategy.type === "externalSwap") return t`This order type is not supported on Solana`;
  if (
    swapStrategy.type === "internalSwap" &&
    (!swapStrategy.swapPathStats.swapPath.length || swapStrategy.amountOut <= 0n)
  )
    return t`No swap path found`;
  if (swapStrategy.type === "noSwap") {
    const payToken = q(selectTradeboxFromToken);
    const collateral = q(selectTradeboxCollateralToken);
    if (payToken && collateral && getWrappedTokenAddress(payToken) !== collateral.address) {
      return t`No swap path found`;
    }
  }
  const isMatchingMode = isMarket
    ? amounts.limitOrderType === undefined
    : q(selectTradeboxTradeMode) === TradeMode.Limit && amounts.limitOrderType === OrderType.LimitIncrease;
  return isMatchingMode ? undefined : t`This order type is not supported on Solana`;
});

export const selectTradeboxMinCollateralOutput = createSelector((q): bigint | undefined => {
  if (!q(selectTradeboxIsGmsol) || !q(selectTradeboxTradeFlags).isMarket) return undefined;
  const strategy = q(selectTradeboxIncreasePositionAmounts)?.swapStrategy;
  if (strategy?.type !== "internalSwap" || !strategy.swapPathStats.swapPath.length || strategy.amountOut <= 0n) {
    return undefined;
  }
  return applySlippageToMinOut(q(selectTradeboxAllowedSlippage), strategy.amountOut);
});

export const selectTradeboxPrimaryOrder = createSelector((q) => {
  if (q(selectTradeboxDraftError)) return undefined;
  const { isSwap, isIncrease } = q(selectTradeboxTradeFlags);

  if (isSwap) {
    return q(selectTradeboxSwapOrderPayload);
  }

  if (isIncrease) {
    return q(selectTradeboxIncreaseOrderParams);
  }

  return q(selectTradeboxDecreaseOrderParams);
});

const selectCommonOrderParams = createSelector((q): CommonOrderParams | undefined => {
  const isGmsol = q(selectTradeboxIsGmsol);
  const executionFee = isGmsol ? undefined : q(selectTradeboxExecutionFee);
  const receiver = isGmsol ? q(selectAccount) : q(selectSigner)?.address;
  if (isGmsol ? !receiver : !executionFee) {
    return undefined;
  }

  return {
    receiver,
    chainId: q(selectChainId),
    externalSwapRefundReceiver: q(selectTradeboxIsFromTokenGmxAccount)
      ? getContract(q(selectChainId), "MultichainVault")
      : undefined,
    executionFeeAmount: executionFee?.feeTokenAmount ?? 0n,
    executionGasLimit: executionFee?.gasLimit ?? 0n,
    referralCode: isGmsol ? undefined : q(selectUserReferralInfo)?.referralCodeForTxn,
    allowedSlippage: q(selectTradeboxTradeFlags).isMarket ? q(selectTradeboxAllowedSlippage) : 0,
    autoCancel: false,
    uiFeeReceiver: isGmsol ? undefined : UI_FEE_RECEIVER_ACCOUNT,
    validFromTime: 0n,
  };
});

const selectTradeboxSwapOrderPayload = createSelector((q) => {
  const commonParams = q(selectCommonOrderParams);
  const fromTokenAddress = q(selectTradeboxFromTokenAddress);

  const toTokenAddress = q(selectTradeboxToTokenAddress);
  const swapAmounts = q(selectTradeboxSwapAmounts);
  const { triggerRatio } = q(selectTradeboxTradeRatios);
  const { isLimit, isTwap } = q(selectTradeboxTradeFlags);
  const duration = q(selectTradeboxTwapDuration);
  const numberOfParts = q(selectTradeboxTwapNumberOfParts);

  if (!commonParams || !fromTokenAddress || !toTokenAddress || !swapAmounts) {
    return undefined;
  }

  const orderType = isLimit ? OrderType.LimitSwap : OrderType.MarketSwap;

  const swapOrderParams: SwapOrderParams = {
    ...commonParams,
    payTokenAddress: fromTokenAddress,
    payTokenAmount: swapAmounts.amountIn,
    receiveTokenAddress: toTokenAddress,
    minOutputAmount: swapAmounts.minOutputAmount,
    expectedOutputAmount: swapAmounts.amountOut,
    swapPath: swapAmounts.swapStrategy.swapPathStats?.swapPath ?? [],
    triggerRatio: triggerRatio?.ratio ?? undefined,
    externalSwapQuote: swapAmounts.swapStrategy.externalSwapQuote,
    externalSwapMinOutputAmount: swapAmounts.swapStrategy.externalSwapQuote
      ? getExternalOrderSwapMinimum(commonParams.chainId, swapAmounts.swapStrategy.externalSwapQuote)
      : undefined,
    orderType,
  };

  // gmsol has no ExchangeRouter encoding: the Solana sender builds its own transactions from the params.
  if (q(selectTradeboxIsGmsol)) return { params: swapOrderParams, evmPayloads: undefined };

  if (isTwap) {
    if (!getIsValidTwapParams(duration, numberOfParts)) {
      return undefined;
    }

    return {
      params: swapOrderParams,
      evmPayloads: buildTwapOrdersPayloads(swapOrderParams, { duration, numberOfParts }),
    };
  }

  return { params: swapOrderParams, evmPayloads: [buildSwapOrderPayload(swapOrderParams)] };
});

const selectTradeboxIncreaseOrderParams = createSelector((q) => {
  const commonParams = q(selectCommonOrderParams);
  const fromTokenAddress = q(selectTradeboxFromTokenAddress);
  const indexTokenAddress = q(selectTradeboxToTokenAddress);
  const marketAddress = q(selectTradeboxMarketAddress);
  const collateralTokenAddress = q(selectTradeboxCollateralTokenAddress);
  const increaseAmounts = q(selectTradeboxIncreasePositionAmounts);
  const { isLimit, isLong, isTwap } = q(selectTradeboxTradeFlags);
  const marketInfo = q(selectTradeboxMarketInfo);
  const isGmsol = marketInfo?.tradeMath === "gmsol";
  const triggerPrice = q(selectTradeboxTriggerPrice);
  const duration = q(selectTradeboxTwapDuration);
  const numberOfParts = q(selectTradeboxTwapNumberOfParts);

  if (
    !commonParams ||
    !marketInfo ||
    !fromTokenAddress ||
    !marketAddress ||
    !indexTokenAddress ||
    !collateralTokenAddress ||
    !increaseAmounts
  ) {
    return undefined;
  }

  const params = buildTradeboxIncreaseParams({
    commonParams,
    marketAddress,
    indexTokenAddress,
    collateralTokenAddress,
    fromTokenAddress,
    increaseAmounts,
    isLong,
    isLimit,
    triggerPrice: isGmsol ? increaseAmounts.triggerPrice : triggerPrice,
  });
  if (isGmsol) {
    // Limit entries execute against future prices, so the current quote does not set their collateral floor.
    const minCollateralOutput = q(selectTradeboxMinCollateralOutput);
    return { params: { ...params, minCollateralOutput }, evmPayloads: undefined };
  }

  if (isTwap) {
    if (!getIsValidTwapParams(duration, numberOfParts)) {
      return undefined;
    }

    return { params, evmPayloads: buildTwapOrdersPayloads(params, { duration, numberOfParts }) };
  }

  return { params, evmPayloads: [buildIncreaseOrderPayload(params)] };
});

const selectTradeboxDecreaseOrderParams = createSelector((q) => {
  const commonParams = q(selectCommonOrderParams);
  const marketInfo = q(selectTradeboxMarketInfo);
  const collateralTokenAddress: string | undefined = q(selectTradeboxCollateralTokenAddress);
  const decreaseAmounts = q(selectTradeboxDecreasePositionAmounts);
  const { isLong, isTwap } = q(selectTradeboxTradeFlags);

  if (
    !commonParams ||
    !marketInfo ||
    !collateralTokenAddress ||
    !decreaseAmounts ||
    !decreaseAmounts.triggerOrderType
  ) {
    return undefined;
  }

  const isGmsol = marketInfo.tradeMath === "gmsol";
  const autoCancel =
    !isGmsol &&
    !isTwap &&
    q(selectIsAutoCancelTPSLEnabled) &&
    Number(q(selectMaxAutoCancelOrders) ?? 0n) >
      getAutoCancelOrdersCount(q(makeSelectOrdersByPositionKey(q(selectTradeboxSelectedPositionKey))));
  const params = buildTradeboxTriggerParams({
    tradeMath: marketInfo.tradeMath,
    commonParams,
    marketAddress: marketInfo.marketTokenAddress,
    indexTokenAddress: marketInfo.indexToken.address,
    collateralTokenAddress,
    decreaseAmounts,
    isLong,
    autoCancel,
  });
  if (!params) return undefined;
  return { params, evmPayloads: isGmsol ? undefined : [buildDecreaseOrderPayload(params)] };
});
