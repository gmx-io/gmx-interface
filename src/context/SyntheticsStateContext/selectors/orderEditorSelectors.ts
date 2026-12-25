import { t } from "@lingui/macro";

import { USD_DECIMALS } from "config/factors";
import {
  estimateExecuteDecreaseOrderGasLimit,
  estimateExecuteIncreaseOrderGasLimit,
  estimateExecuteSwapOrderGasLimit,
  estimateOrderOraclePriceCount,
  getFeeItem,
} from "domain/synthetics/fees";
import { getMaxAllowedLeverage } from "domain/synthetics/markets";
import {
  DecreasePositionSwapType,
  getOrderPositionKey,
  isDecreaseOrderType,
  isIncreaseOrderType,
  isLimitOrderType,
  isLimitSwapOrderType,
  isOrderForPositionByData,
  isPositionOrder,
  isSwapOrder,
  isSwapOrderType,
  isTriggerDecreaseOrderType,
  isTwapOrder,
  OrderInfo,
  OrderType,
  PositionOrderInfo,
} from "domain/synthetics/orders";
import {
  getPositionOrderError,
  getTriggerDecreaseMarkPriceError,
} from "domain/synthetics/orders/getPositionOrderError";
import { getMarginDepositProjections, isMarginDepositOrder } from "domain/synthetics/orders/marginDeposit";
import type { OrderBatchUpdateParams } from "domain/synthetics/orders/orderBatch";
import { buildUpdateOrderBatch } from "domain/synthetics/orders/positionOrderBatches";
import { getStoredTriggerPrice } from "domain/synthetics/orders/triggerPriceInput";
import { getIsPositionInfoLoaded, PositionInfoLoaded } from "domain/synthetics/positions";
import {
  convertToTokenAmount,
  convertToUsd,
  getAmountByRatio,
  getTokenData,
  TokensRatio,
} from "domain/synthetics/tokens";
import {
  TradeMode,
  TradeType,
  getAcceptablePriceInfo,
  getDecreasePositionAmounts,
  getNextPositionValuesForDecreaseTrade,
  getSwapPathOutputAddresses,
  getTradeFees,
} from "domain/synthetics/trade";
import { getAvailableTradeQuote } from "domain/synthetics/trade/utils/common";
import { ORDER_EDITOR_RECEIVE_MODE_FLAG } from "domain/synthetics/uiFlags/uiFlags";
import { getTpSlDecreaseAmounts } from "domain/tpsl/sidecar";
import {
  FULL_POSITION_CLOSE_SIZE_DELTA_USD,
  getCappedTpSlEstimatedPnl,
  getEditedOrderSizeDeltaUsd,
  getPositionCloseSizeDeltaUsdForDisplay,
  getTpSlCollateralUsdAtPrice,
  getTpSlLiqPriceWarning,
} from "domain/tpsl/utils";
import {
  BN_ZERO,
  expandDecimals,
  formatAmount,
  formatAmountFree,
  parseValue,
  PRECISION,
  roundUpDivision,
} from "lib/numbers";
import { EMPTY_ARRAY } from "lib/objects";
import { isContractsV2_2_1 } from "sdk/configs/contracts";
import { getWrappedToken } from "sdk/configs/tokens";
import { getExecutionFee } from "sdk/utils/fees/executionFee";
import { getByKey } from "sdk/utils/objects";
import { isDelayedOrderType } from "sdk/utils/orderChanges/utils";
import { getCollateralAmountInIndexTokens } from "sdk/utils/positions";
import { getIsIncreaseOrderExecutableNow } from "sdk/utils/prices";
import type { UserReferralInfo } from "sdk/utils/referrals/types";
import {
  getIsEquivalentTokens,
  getTokensRatioByMinOutputAmountAndTriggerPrice,
  getTokensRatioByPriceInDirection,
} from "sdk/utils/tokens/utils";
import { getDecreasePositionSizeDeltaInTokens } from "sdk/utils/trade/decrease";
import { getStoredTriggerDecreaseQuote } from "sdk/utils/trade/decreaseMarginCheck";
import {
  type DecreaseReceiveOutput,
  getDecreaseReceiveOutputs,
  getSplitReceiveDecreaseSwapType,
} from "sdk/utils/trade/decreaseOutputs";

import { SyntheticsState } from "../SyntheticsStateContextProvider";
import { createSelector, createSelectorFactory } from "../utils";
import {
  selectAccount,
  selectChainId,
  selectFeeDiscountFactor,
  selectGasLimits,
  selectGasPrice,
  selectKeepLeverage,
  selectMarketsInfoData,
  selectOrdersInfoData,
  makeSelectPositionConstants,
  selectPositionsInfoData,
  selectProDiscountFactor,
  selectTokensData,
  selectUiFeeFactor,
  selectUiFlags,
  selectUserReferralInfo,
} from "./globalSelectors";
import { selectOrderChangeApplyFee } from "./orderChangesSelectors";
import {
  makeSelectOrderDecreaseRemainingPositionMarginState,
  makeSelectOrderExistingPosition,
  makeSelectOrderIncreaseNextPositionValues,
  makeSelectOrderIncreaseProjection,
  makeSelectOrderIncreaseResultingPositionMarginState,
} from "./orderSelectors";
import {
  selectIsPnlInLeverage,
  selectSavedAcceptablePriceImpactBuffer,
  selectIsSetAcceptablePriceImpactEnabled,
} from "./settingsSelectors";
import { makeSelectDecreasePositionAmounts, makeSelectFindSwapPath } from "./tradeSelectors";

const RATIO_INPUT_DECIMALS = 10;

export const selectCancellingOrdersKeys = (s: SyntheticsState) => s.orderEditor.cancellingOrdersKeys;
export const selectSetCancellingOrdersKeys = (s: SyntheticsState) => s.orderEditor.setCancellingOrdersKeys;
export const selectEditingOrderState = (s: SyntheticsState) => s.orderEditor.editingOrderState;
export const selectSetEditingOrderState = (s: SyntheticsState) => s.orderEditor.setEditingOrderState;

export const selectOrderEditorIsSubmitting = (s: SyntheticsState) => s.orderEditor.isSubmitting;
export const selectOrderEditorAcquireSubmission = (s: SyntheticsState) => s.orderEditor.acquireSubmission;
export const selectOrderEditorSizeInputValue = (s: SyntheticsState) => s.orderEditor.sizeInputValue;
export const selectOrderEditorSetSizeInputValue = (s: SyntheticsState) => s.orderEditor.setSizeInputValue;
export const selectOrderEditorTriggerPriceInputValue = (s: SyntheticsState) => s.orderEditor.triggerPriceInputValue;
export const selectOrderEditorSetTriggerPriceInputValue = (s: SyntheticsState) =>
  s.orderEditor.setTriggerPriceInputValue;
export const selectOrderEditorTriggerRatioInputValue = (s: SyntheticsState) => s.orderEditor.triggerRatioInputValue;
export const selectOrderEditorSetTriggerRatioInputValue = (s: SyntheticsState) =>
  s.orderEditor.setTriggerRatioInputValue;
const selectOrderEditorIsReceiveSeparatedInput = (s: SyntheticsState) => s.orderEditor.isReceiveSeparated;
export const selectOrderEditorSetIsReceiveSeparated = (s: SyntheticsState) => s.orderEditor.setIsReceiveSeparated;

export const selectOrderEditorAcceptablePrice = (s: SyntheticsState) => s.orderEditor.acceptablePrice;
export const selectOrderEditorAcceptablePriceImpactBps = (s: SyntheticsState) => s.orderEditor.acceptablePriceImpactBps;
export const selectOrderEditorInitialAcceptablePriceImpactBps = (s: SyntheticsState) =>
  s.orderEditor.initialAcceptablePriceImpactBps;
export const selectOrderEditorSetAcceptablePriceImpactBps = (s: SyntheticsState) =>
  s.orderEditor.setAcceptablePriceImpactBps;

export const selectOrderEditorDefaultAllowedSwapSlippageBps = (s: SyntheticsState) =>
  s.orderEditor.defaultAllowedSwapSlippageBps;
export const selectOrderEditorSetDefaultAllowedSwapSlippageBps = (s: SyntheticsState) =>
  s.orderEditor.setDefaultAllowedSwapSlippageBps;
export const selectOrderEditorSelectedAllowedSwapSlippageBps = (s: SyntheticsState) =>
  s.orderEditor.selectedAllowedSwapSlippageBps;
export const selectOrderEditorSetSelectedAllowedSwapSlippageBps = (s: SyntheticsState) =>
  s.orderEditor.setSelectedAllowedSwapSlippageBps;
const selectOrderEditorShouldCalculateMinOutputAmount = (s: SyntheticsState) =>
  s.orderEditor.shouldCalculateMinOutputAmount;

const selectOrderEditorSwapFees = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  const uiFeeFactor = q(selectUiFeeFactor);

  if (!order) return undefined;

  if (!isSwapOrder(order)) {
    return undefined;
  }

  const initialCollateralUsd =
    convertToUsd(
      order.initialCollateralDeltaAmount,
      order.initialCollateralToken.decimals,
      order.initialCollateralToken.prices.minPrice
    ) ?? 0n;

  return getTradeFees({
    initialCollateralUsd,
    sizeInUsd: 0n,
    collateralDeltaUsd: 0n,
    sizeDeltaUsd: 0n,
    swapSteps: order.swapPathStats?.swapSteps ?? [],
    positionFeeUsd: 0n,
    swapPriceImpactDeltaUsd: order.swapPathStats?.totalSwapPriceImpactDeltaUsd ?? 0n,
    increasePositionPriceImpactDeltaUsd: 0n,
    totalPendingImpactDeltaUsd: 0n,
    proportionalPendingImpactDeltaUsd: 0n,
    decreasePositionPriceImpactDeltaUsd: 0n,
    priceImpactDiffUsd: 0n,
    borrowingFeeUsd: 0n,
    fundingFeeUsd: 0n,
    feeDiscountUsd: 0n,
    swapProfitFeeUsd: 0n,
    swapProfitUsdIn: 0n,
    // execution charges the factor snapshotted on the order, not the live one
    uiFeeFactor: order.uiFeeFactor ?? uiFeeFactor,
    externalSwapQuote: undefined,
    type: "increase",
  });
});

export const selectOrderEditorTotalSwapImpactBps = createSelector((q) => {
  const fees = q(selectOrderEditorSwapFees);
  let swapPriceImpact = fees?.swapPriceImpact?.bps ?? 0n;

  const swapFees = fees?.swapFees ?? [];

  return (
    swapPriceImpact +
    (swapFees.length
      ? swapFees.reduce((acc, fee) => {
          return acc + (fee.bps ?? 0n);
        }, 0n)
      : 0n)
  );
});

export const selectOrderEditorSizeDeltaUsd = createSelector((q) => {
  return q((s) => s.orderEditor.storedSizeUsd) ?? parseValue(q(selectOrderEditorSizeInputValue) || "0", USD_DECIMALS);
});

export const selectOrderEditorTriggerPrice = createSelector((q) => {
  const triggerPriceInputValue = q(selectOrderEditorTriggerPriceInputValue);
  const indexToken = q(selectOrderEditorIndexToken);

  if (!triggerPriceInputValue || !indexToken) return undefined;

  const storedPrice = getStoredTriggerPrice(
    q(selectOrderEditorOrder),
    triggerPriceInputValue,
    q((s) => s.orderEditor.isTriggerPriceEdited),
    q((s) => s.orderEditor.openedInitial?.triggerPrice)
  );
  if (storedPrice !== undefined) return storedPrice;

  let triggerPrice = parseValue(triggerPriceInputValue, USD_DECIMALS);

  if (triggerPrice === 0n) {
    triggerPrice = undefined;
  } else if (triggerPrice !== undefined && indexToken?.visualMultiplier) {
    triggerPrice = triggerPrice / BigInt(indexToken?.visualMultiplier ?? 1);
  }

  return triggerPrice;
});

export const selectOrderEditorOrder = createSelector((q): OrderInfo | undefined => {
  const editingOrderState = q(selectEditingOrderState);
  const order = q((state) => getByKey(selectOrdersInfoData(state), editingOrderState?.orderKey));

  return order;
});

export const selectOrderEditorPositionKey = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order) return;

  return getOrderPositionKey(order);
});

const selectOrderEditorPositionInfo = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  const key = q(selectOrderEditorPositionKey);
  const positions = q(selectPositionsInfoData);
  if (!order || !key || !positions) return undefined;

  const indexed = positions[key];
  if (!isPositionOrder(order) || order.marketInfo.tradeMath !== "gmsol") return indexed;
  if (order.account !== q(selectAccount)) return undefined;
  if (indexed?.key === key && indexed.account === order.account) return indexed;

  // Match the position's business identity even if the API snapshot is keyed by its on-chain account.
  return Object.values(positions).find((position) =>
    isOrderForPositionByData(order, {
      account: position.account,
      marketAddress: position.marketAddress,
      collateralAddress: position.collateralTokenAddress,
      isLong: position.isLong,
    })
  );
});

export const selectOrderEditorExistingPosition = createSelector((q) => {
  const positionInfo = q(selectOrderEditorPositionInfo);

  if (!getIsPositionInfoLoaded(positionInfo)) {
    return undefined;
  }

  return positionInfo;
});

export const selectOrderEditorCloseSizeInputState = createSelector((q) => {
  const input = q((s) => s.orderEditor.closeSizeInputState);
  const order = q(selectOrderEditorOrder);
  const usdText = input.value?.kind === "manual" && !input.value.inTokens ? input.value.text : undefined;
  if (
    (input.value && usdText === undefined) ||
    !order ||
    !isPositionOrder(order) ||
    !isTriggerDecreaseOrderType(order.orderType) ||
    order.isTwap
  ) {
    return input;
  }

  const storedSize = q((s) => s.orderEditor.openedInitial?.sizeDeltaUsd) ?? order.sizeDeltaUsd;
  const positionSize = q(selectOrderEditorExistingPosition)?.sizeInUsd;
  const usd =
    order.marketInfo.tradeMath === "gmsol" && positionSize === 0n
      ? 0n
      : getPositionCloseSizeDeltaUsdForDisplay(storedSize, positionSize);
  if (usdText !== undefined && usdText !== formatAmount(usd, USD_DECIMALS, 2)) return input;
  if (storedSize === FULL_POSITION_CLOSE_SIZE_DELTA_USD) {
    return { ...input, value: { kind: "percentage" as const, percent: 100 } };
  }

  return { ...input, value: { kind: "usd" as const, usd } };
});

// a TP/SL withdraws the collateral it stored at creation, and 2.2.1 updateOrder can't change that amount
const selectOrderEditorStoredWithdrawalPosition = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order || !isTriggerDecreaseOrderType(order.orderType) || isTwapOrder(order)) return undefined;

  const position = q(selectOrderEditorExistingPosition);
  return position?.marketInfo.tradeMath === "gmsol" ? undefined : position;
});

export const selectOrderEditorReceiveTokens = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order || !isPositionOrder(order) || !isTriggerDecreaseOrderType(order.orderType) || order.swapPath.length > 0) {
    return;
  }

  if (!isContractsV2_2_1(q(selectChainId)) || q(selectUiFlags)?.[ORDER_EDITOR_RECEIVE_MODE_FLAG]?.enabled !== true) {
    return;
  }

  const pnlToken = order.isLong ? order.marketInfo.longToken : order.marketInfo.shortToken;
  const collateralToken = order.targetCollateralToken;
  if (getIsEquivalentTokens(pnlToken, collateralToken)) return;

  // a stored withdrawal was sized for the stored mode and 2.2.1 updateOrder can't change it. Only a MaxUint256 close
  // that this edit keeps whole is a full close at execution, which returns all collateral whatever the withdrawal
  const canSwitchMode =
    order.initialCollateralDeltaAmount === 0n ||
    (order.sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD &&
      q(selectOrderEditorSizeDeltaUsd) ===
        getPositionCloseSizeDeltaUsdForDisplay(order.sizeDeltaUsd, q(selectOrderEditorExistingPosition)?.sizeInUsd));

  return { pnlToken, collateralToken, canSwitchMode };
});

// A full-close trigger can precede its position. A missing row during a refresh is not a confirmed absence.
export const selectOrderEditorIsWaitingForPosition = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (
    !order ||
    !isPositionOrder(order) ||
    !isTriggerDecreaseOrderType(order.orderType) ||
    order.sizeDeltaUsd !== FULL_POSITION_CLOSE_SIZE_DELTA_USD ||
    q(selectOrderEditorExistingPosition)
  ) {
    return false;
  }
  if (order.marketInfo.tradeMath !== "gmsol") return !q(selectOrderEditorReceiveTokens);

  const account = q(selectAccount);
  const { positionsInfoData, isLoading, isSyncing, error } = q((s) => s.globals.positionsInfo);
  if (!account || order.account !== account || !positionsInfoData || isLoading || isSyncing || error) return true;
  return (
    q(selectOrderEditorPositionInfo) !== undefined ||
    Object.values(positionsInfoData).some((p) => p.account !== account)
  );
});

export const selectOrderEditorIsReceiveSeparated = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  return (
    q(selectOrderEditorIsReceiveSeparatedInput) ?? order?.decreasePositionSwapType === DecreasePositionSwapType.NoSwap
  );
});

export const selectOrderEditorDecreasePositionSwapType = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order) return undefined;

  if (!q(selectOrderEditorReceiveTokens)?.canSwitchMode) {
    return order.decreasePositionSwapType;
  }

  return getSplitReceiveDecreaseSwapType(order.decreasePositionSwapType, q(selectOrderEditorIsReceiveSeparated));
});

export const selectOrderEditorIncreaseProjection = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order || !isIncreaseOrderType(order.orderType)) return undefined;

  return q(
    makeSelectOrderIncreaseProjection(order.key, q(selectOrderEditorTriggerPrice), q(selectOrderEditorSizeDeltaUsd))
  );
});

export const selectOrderEditorIncreaseAmounts = createSelector((q) => {
  return q(selectOrderEditorIncreaseProjection)?.increaseAmounts;
});

export const selectOrderEditorNextPositionValuesForIncrease = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order || !isIncreaseOrderType(order.orderType)) return undefined;

  return q(
    makeSelectOrderIncreaseNextPositionValues(
      order.key,
      q(selectOrderEditorTriggerPrice),
      q(selectOrderEditorSizeDeltaUsd),
      q(selectIsPnlInLeverage)
    )
  );
});

export const selectOrderEditorNextPositionValuesWithoutPnlForIncrease = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order || !isIncreaseOrderType(order.orderType)) return undefined;

  return q(
    makeSelectOrderIncreaseNextPositionValues(
      order.key,
      q(selectOrderEditorTriggerPrice),
      q(selectOrderEditorSizeDeltaUsd),
      false
    )
  );
});

export const selectOrderEditorIncreaseResultingPositionMarginState = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order || !isIncreaseOrderType(order.orderType)) return undefined;

  return q(
    makeSelectOrderIncreaseResultingPositionMarginState(
      order.key,
      q(selectOrderEditorTriggerPrice),
      q(selectOrderEditorSizeDeltaUsd)
    )
  );
});

const selectOrderEditorDecreaseProjection = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order) return undefined;

  const market = q((s) => selectMarketsInfoData(s)?.[order.marketAddress]);
  const sizeDeltaUsd = q(selectOrderEditorSizeDeltaUsd);
  const triggerPrice = q(selectOrderEditorTriggerPrice);
  const { minCollateralUsd, minPositionSizeUsd } = q(makeSelectPositionConstants(order.marketAddress));

  if (
    !market ||
    sizeDeltaUsd === undefined ||
    minCollateralUsd === undefined ||
    minPositionSizeUsd === undefined ||
    triggerPrice === undefined ||
    triggerPrice === 0n
  ) {
    return undefined;
  }

  const existingPosition = q(selectOrderEditorExistingPosition);
  const keepLeverage = isTriggerDecreaseOrderType(order.orderType) ? false : q(selectKeepLeverage);
  const acceptablePriceImpactBps = q(selectOrderEditorAcceptablePriceImpactBps);
  const savedAcceptablePriceImpactBuffer = q(selectSavedAcceptablePriceImpactBuffer);
  const userReferralInfo = q(selectUserReferralInfo);
  const uiFeeFactor = q(selectUiFeeFactor);
  const isSetAcceptablePriceImpactEnabled = q(selectIsSetAcceptablePriceImpactEnabled);

  const params = {
    marketInfo: market,
    collateralToken: order.targetCollateralToken,
    isLong: order.isLong,
    position: existingPosition,
    closeSizeUsd: sizeDeltaUsd,
    keepLeverage,
    triggerPrice,
    fixedAcceptablePriceImpactBps: acceptablePriceImpactBps,
    acceptablePriceImpactBuffer: savedAcceptablePriceImpactBuffer,
    userReferralInfo,
    proDiscountFactor: q(selectProDiscountFactor),
    feeDiscountFactor: q(selectFeeDiscountFactor),
    minCollateralUsd,
    minPositionSizeUsd,
    uiFeeFactor: order.uiFeeFactor ?? uiFeeFactor,
    triggerOrderType: order.orderType as OrderType.LimitDecrease | OrderType.StopLossDecrease | undefined,
    isSetAcceptablePriceImpactEnabled,
    forceDecreaseSwapType: q(selectOrderEditorDecreasePositionSwapType),
  };
  const storedWithdrawalPosition = q(selectOrderEditorStoredWithdrawalPosition);
  if (storedWithdrawalPosition) {
    return getStoredTriggerDecreaseQuote({
      ...params,
      collateralToken: storedWithdrawalPosition.collateralToken,
      position: storedWithdrawalPosition,
      storedCollateralDeltaAmount: order.initialCollateralDeltaAmount,
    });
  }

  return getAvailableTradeQuote(market.tradeMath, () => ({
    decreaseAmounts: getDecreasePositionAmounts(params),
    marginState: undefined,
  }));
});

export const selectOrderEditorDecreaseAmounts = createSelector(
  (q) => q(selectOrderEditorDecreaseProjection)?.decreaseAmounts
);

export const selectOrderEditorFromToken = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order) return undefined;

  const tokensData = q(selectTokensData);
  return getTokenData(tokensData, order.initialCollateralTokenAddress);
});

const selectOrderEditorToToken = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order) return undefined;

  const marketsInfoData = q(selectMarketsInfoData);
  const chainId = q(selectChainId);

  const swapPathInfo = marketsInfoData
    ? getSwapPathOutputAddresses({
        marketsInfoData: marketsInfoData,
        initialCollateralAddress: order.initialCollateralTokenAddress,
        swapPath: order.swapPath,
        wrappedNativeTokenAddress: getWrappedToken(chainId).address,
        shouldUnwrapNativeToken: order.shouldUnwrapNativeToken,
        isIncrease: isIncreaseOrderType(order.orderType),
      })
    : undefined;

  if (!swapPathInfo) return undefined;
  if (!swapPathInfo.outTokenAddress) return undefined;

  return q((s) => selectTokensData(s)?.[swapPathInfo.outTokenAddress]);
});

export const selectOrderEditorIndexToken = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order) return undefined;

  const marketsData = q(selectMarketsInfoData);
  const indexTokenAddress = marketsData?.[order.marketAddress]?.indexTokenAddress;

  if (!indexTokenAddress) return undefined;

  const tokensData = q(selectTokensData);
  const token = getTokenData(tokensData, indexTokenAddress);

  return token;
});

const selectOrderEditorMarkPrice = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  const indexToken = q(selectOrderEditorIndexToken);

  return order?.isLong ? indexToken?.prices.minPrice : indexToken?.prices.maxPrice;
});

export const selectOrderEditorMarkRatio = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order || !isSwapOrder(order) || !order.triggerRatio) return undefined;
  const fromToken = q(selectOrderEditorFromToken);
  if (!fromToken) return undefined;
  const toToken = q(selectOrderEditorToToken);
  if (!toToken) return undefined;

  return getTokensRatioByPriceInDirection({
    fromToken,
    toToken,
    largestTokenAddress: order.triggerRatio.largestToken.address,
  });
});

export const selectOrderEditorTriggerRatio = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order) return undefined;

  const markRatio = q(selectOrderEditorMarkRatio);
  if (!markRatio || !isSwapOrderType(order.orderType)) return undefined;

  const ratio = parseValue(q(selectOrderEditorTriggerRatioInputValue), USD_DECIMALS);
  if (ratio === undefined || ratio <= 0) return undefined;

  const tokensRatio: TokensRatio = {
    ratio,
    largestToken: markRatio.largestToken,
    smallestToken: markRatio.smallestToken,
  };

  return tokensRatio;
});

export const selectOrderEditorIsRatioInverted = createSelector((q) => {
  const markRatio = q(selectOrderEditorMarkRatio);
  const fromToken = q(selectOrderEditorFromToken);
  return markRatio?.largestToken.address === fromToken?.address;
});

export const selectOrderEditorMarkRatioInputValue = createSelector((q) => {
  const markRatio = q(selectOrderEditorMarkRatio);
  if (!markRatio) return undefined;

  const step = expandDecimals(1, USD_DECIMALS - RATIO_INPUT_DECIMALS);
  const ratio = q(selectOrderEditorIsRatioInverted)
    ? roundUpDivision(markRatio.ratio, step) * step
    : (markRatio.ratio / step) * step;

  return formatAmountFree(ratio, USD_DECIMALS);
});

export const selectOrderEditorMinOutputAmount = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order) return BN_ZERO;

  const fromToken = q(selectOrderEditorFromToken);
  if (!fromToken) return BN_ZERO;

  const toToken = q(selectOrderEditorToToken);
  if (!toToken) return BN_ZERO;

  let allowedSwapSlippageBps = q(selectOrderEditorSelectedAllowedSwapSlippageBps);
  const isLimitSwapOrder = isLimitSwapOrderType(order.orderType);
  const shouldCalculateMinOutputAmount = q(selectOrderEditorShouldCalculateMinOutputAmount);

  if (!isLimitSwapOrder) {
    allowedSwapSlippageBps = 0n;
  }

  const triggerRatio = q(selectOrderEditorTriggerRatio);
  const isRatioInverted = q(selectOrderEditorIsRatioInverted);

  let minOutputAmount = order.minOutputAmount;

  if (!shouldCalculateMinOutputAmount && isLimitSwapOrder) {
    return minOutputAmount;
  }

  if (triggerRatio && isSwapOrder(order)) {
    minOutputAmount = getAmountByRatio({
      fromToken,
      toToken,
      fromTokenAmount: order.initialCollateralDeltaAmount,
      ratio: triggerRatio?.ratio,
      shouldInvertRatio: !isRatioInverted,
      allowedSwapSlippageBps,
    });

    const priceImpactAmount = convertToTokenAmount(
      order.swapPathStats?.totalSwapPriceImpactDeltaUsd,
      order.targetCollateralToken.decimals,
      order.targetCollateralToken.prices.minPrice
    );

    const swapFeeAmount = convertToTokenAmount(
      order.swapPathStats?.totalSwapFeeUsd,
      order.targetCollateralToken.decimals,
      order.targetCollateralToken.prices.minPrice
    );

    if (!isLimitSwapOrder) {
      minOutputAmount = minOutputAmount + (priceImpactAmount ?? 0n) - (swapFeeAmount ?? 0n);
    }
  }

  return minOutputAmount;
});

export const selectOrderEditorSwapTriggerPrice = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  const triggerRatio = q(selectOrderEditorTriggerRatio);
  const fromToken = q(selectOrderEditorFromToken);
  const toToken = q(selectOrderEditorToToken);

  if (!order || !isSwapOrder(order) || !triggerRatio || !fromToken || !toToken) return undefined;

  const minOutputAmount = q(selectOrderEditorMinOutputAmount);
  const readBack = getTokensRatioByMinOutputAmountAndTriggerPrice({
    fromToken,
    toToken,
    fromTokenAmount: order.initialCollateralDeltaAmount,
    toTokenAmount: minOutputAmount,
    triggerPrice: triggerRatio.ratio,
    minOutputAmount,
  });

  if (readBack.largestToken.address === triggerRatio.largestToken.address) {
    return triggerRatio.ratio;
  }

  const step = expandDecimals(1, USD_DECIMALS - RATIO_INPUT_DECIMALS);
  return ((PRECISION * PRECISION) / triggerRatio.ratio / step) * step;
});

export const selectOrderEditorPriceImpactFeeBps = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order) return undefined;

  const sizeDeltaUsd = q(selectOrderEditorSizeDeltaUsd);
  const market = q((s) => selectMarketsInfoData(s)?.[order.marketAddress]);
  const tokensData = q(selectTokensData);
  const indexToken = getTokenData(tokensData, market?.indexTokenAddress);
  const markPrice = order.isLong ? indexToken?.prices?.minPrice : indexToken?.prices?.maxPrice;
  const existingPosition = q(selectOrderEditorExistingPosition);
  const sizeDeltaInTokens =
    isDecreaseOrderType(order.orderType) && existingPosition && sizeDeltaUsd !== undefined
      ? getDecreasePositionSizeDeltaInTokens({
          sizeInUsd: existingPosition.sizeInUsd,
          sizeInTokens: existingPosition.sizeInTokens,
          sizeDeltaUsd,
          isLong: existingPosition.isLong,
        })
      : undefined;
  const canCalculatePriceImpact = !isDecreaseOrderType(order.orderType) || sizeDeltaInTokens !== undefined;

  const priceImpactFeeBps =
    market && canCalculatePriceImpact
      ? getAvailableTradeQuote(
          market.tradeMath,
          () =>
            getFeeItem(
              getAcceptablePriceInfo({
                indexPrice: markPrice!,
                isIncrease: isIncreaseOrderType(order.orderType),
                isLimit: isLimitOrderType(order.orderType),
                isLong: order.isLong,
                marketInfo: market,
                sizeDeltaUsd: sizeDeltaUsd!,
                sizeDeltaInTokens,
              }).priceImpactDeltaUsd,
              sizeDeltaUsd
            )?.bps
        )
      : undefined;

  return priceImpactFeeBps;
});

export const selectOrderEditorExecutionFee = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order) return undefined;

  const gasLimits = q(selectGasLimits);
  if (!gasLimits) return undefined;

  const tokensData = q(selectTokensData);
  if (!tokensData) return undefined;

  const gasPrice = q(selectGasPrice);
  if (gasPrice === undefined) return undefined;

  const chainId = q(selectChainId);

  let estimatedGas: bigint | undefined;

  if (isSwapOrderType(order.orderType)) {
    estimatedGas = estimateExecuteSwapOrderGasLimit(gasLimits, {
      swapsCount: order.swapPath.length,
    });
  }

  if (isIncreaseOrderType(order.orderType)) {
    estimatedGas = estimateExecuteIncreaseOrderGasLimit(gasLimits, {
      swapsCount: order.swapPath.length,
    });
  }

  if (isDecreaseOrderType(order.orderType)) {
    estimatedGas = estimateExecuteDecreaseOrderGasLimit(gasLimits, {
      decreaseSwapType: q(selectOrderEditorDecreasePositionSwapType),
      swapsCount: order.swapPath.length,
    });
  }

  if (estimatedGas === undefined) return undefined;

  const oraclePriceCount = estimateOrderOraclePriceCount(order.swapPath.length);

  return getExecutionFee(chainId, gasLimits, tokensData, estimatedGas, gasPrice, oraclePriceCount);
});

export const selectOrderEditorAdditionalExecutionFee = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  const executionFee = q(selectOrderEditorExecutionFee);
  if (!order || !executionFee) return undefined;

  const applyFee = isDelayedOrderType(order.orderType) ? q(selectOrderChangeApplyFee) ?? 0n : 0n;
  const requiredFee = executionFee.feeTokenAmount + applyFee;
  if (order.executionFee >= requiredFee) return undefined;

  const feeToken = executionFee.feeToken;
  const feeTokenAmount = requiredFee - order.executionFee;
  const feeTokenData = getTokenData(q(selectTokensData), feeToken.address);
  return {
    feeToken,
    feeTokenAmount,
    feeUsd: convertToUsd(feeTokenAmount, feeToken.decimals, feeTokenData?.prices.minPrice),
  };
});

function calcMarginDepositProjections(p: {
  order: OrderInfo | undefined;
  position: PositionInfoLoaded | undefined;
  triggerPrice: bigint | undefined;
  minCollateralUsd: bigint | undefined;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor: bigint | undefined;
  feeDiscountFactor?: bigint;
  isPnlInLeverage: boolean;
}) {
  const { order, position, triggerPrice, minCollateralUsd, userReferralInfo, isPnlInLeverage } = p;

  if (!order || !position || !isMarginDepositOrder(order)) {
    return undefined;
  }

  return getMarginDepositProjections({
    position,
    depositAmount: order.initialCollateralDeltaAmount,
    triggerPrice,
    minCollateralUsd,
    userReferralInfo,
    proDiscountFactor: p.proDiscountFactor,
    feeDiscountFactor: p.feeDiscountFactor,
    pendingFeesUsd: position.pendingBorrowingFeesUsd + position.pendingFundingFeesUsd,
    isPnlInLeverage,
  });
}

/** Undefined for anything but a margin deposit. */
export const selectOrderEditorMarginDepositProjections = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  return calcMarginDepositProjections({
    order,
    position: q(selectOrderEditorExistingPosition),
    triggerPrice: q(selectOrderEditorTriggerPrice),
    minCollateralUsd: q(makeSelectPositionConstants(order?.marketAddress)).minCollateralUsd,
    userReferralInfo: q(selectUserReferralInfo),
    proDiscountFactor: q(selectProDiscountFactor),
    feeDiscountFactor: q(selectFeeDiscountFactor),
    isPnlInLeverage: q(selectIsPnlInLeverage),
  });
});

const makeSelectOrderEditorMarginDepositProjections = createSelectorFactory((orderKey: string, triggerPrice: bigint) =>
  createSelector((q) => {
    const order = q((state) => getByKey(selectOrdersInfoData(state), orderKey));
    return calcMarginDepositProjections({
      order,
      position: q(makeSelectOrderExistingPosition(orderKey)),
      triggerPrice,
      minCollateralUsd: q(makeSelectPositionConstants(order?.marketAddress)).minCollateralUsd,
      userReferralInfo: q(selectUserReferralInfo),
      proDiscountFactor: q(selectProDiscountFactor),
      feeDiscountFactor: q(selectFeeDiscountFactor),
      isPnlInLeverage: q(selectIsPnlInLeverage),
    });
  })
);

export const selectOrderEditorFindSwapPath = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order) throw new Error("selectOrderEditorSwapRoutes: Order is not defined");

  const toToken = q(selectOrderEditorToToken);
  const selectFindSwapPath = makeSelectFindSwapPath(
    order.initialCollateralTokenAddress,
    toToken?.address,
    undefined,
    isIncreaseOrderType(order.orderType) ? order.swapPath : undefined
  );

  return q(selectFindSwapPath);
});

export const selectOrderEditorMaxAllowedLeverage = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  const marketInfo = q((s) => (order ? selectMarketsInfoData(s)?.[order.marketAddress] : undefined));

  return getMaxAllowedLeverage({
    marketAddress: marketInfo?.marketTokenAddress,
    minCollateralFactor: marketInfo?.minCollateralFactor,
    minCollateralFactorForLiquidation: marketInfo?.minCollateralFactorForLiquidation,
    positionFeeFactorForBalanceWasNotImproved: marketInfo?.positionFeeFactorForBalanceWasNotImproved,
  });
});

const makeSelectOrderEditorMaxAllowedLeverage = createSelectorFactory((orderKey: string) =>
  createSelector((q) => {
    const order = q((state) => getByKey(selectOrdersInfoData(state), orderKey));
    const marketInfo = q((s) => (order ? selectMarketsInfoData(s)?.[order.marketAddress] : undefined));

    return getMaxAllowedLeverage({
      marketAddress: marketInfo?.marketTokenAddress,
      minCollateralFactor: marketInfo?.minCollateralFactor,
      minCollateralFactorForLiquidation: marketInfo?.minCollateralFactorForLiquidation,
      positionFeeFactorForBalanceWasNotImproved: marketInfo?.positionFeeFactorForBalanceWasNotImproved,
    });
  })
);

export const selectOrderEditorIsIncreaseExecutableNow = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order || !isIncreaseOrderType(order.orderType)) {
    return false;
  }

  const indexToken = q(selectOrderEditorIndexToken);

  if (!indexToken) {
    return false;
  }

  return getIsIncreaseOrderExecutableNow({
    orderType: order.orderType,
    isLong: order.isLong,
    triggerPrice: q(selectOrderEditorTriggerPrice),
    indexTokenPrices: indexToken.prices,
  });
});

export const selectOrderEditorIsQuoteUnavailable = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  if (!order || isSwapOrderType(order.orderType) || (order as PositionOrderInfo).marketInfo?.tradeMath !== "gmsol") {
    return false;
  }
  return isIncreaseOrderType(order.orderType)
    ? q(selectOrderEditorIncreaseAmounts) === undefined
    : q(selectOrderEditorDecreaseAmounts) === undefined;
});

export const selectOrderEditorUpdateSizeDeltaUsd = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  const inputSizeUsd = q(selectOrderEditorSizeDeltaUsd);
  if (!order || order.isTwap || order.isSwap || inputSizeUsd === undefined) {
    return inputSizeUsd;
  }

  const input = q((s) => s.orderEditor.closeSizeInputState?.value);
  return getEditedOrderSizeDeltaUsd({
    order,
    inputSizeUsd,
    positionSizeUsd: q(selectOrderEditorExistingPosition)?.sizeInUsd,
    isMaxSelected: input?.kind === "percentage" && input.percent === 100,
  });
});

export const makeSelectOrderEditorOrderBatch = createSelectorFactory(
  (closeSizeUsd: bigint, isEvmNetwork: boolean, isWalletReady: boolean, initial: OrderBatchUpdateParams["initial"]) =>
    createSelector((q) => {
      const order = q(selectOrderEditorOrder);
      if (
        !isWalletReady ||
        !order ||
        !q(selectMarketsInfoData) ||
        !q(selectTokensData) ||
        (isTriggerDecreaseOrderType(order.orderType) && closeSizeUsd !== q(selectOrderEditorSizeDeltaUsd)) ||
        (isPositionOrder(order) &&
          order.marketInfo.tradeMath === "gmsol" &&
          q(selectOrderEditorIsWaitingForPosition)) ||
        q(selectOrderEditorIsQuoteUnavailable)
      ) {
        return undefined;
      }

      return buildUpdateOrderBatch({
        chainId: q(selectChainId),
        order,
        initial,
        existingPosition: q(selectOrderEditorExistingPosition),
        sizeDeltaUsd: q(selectOrderEditorUpdateSizeDeltaUsd),
        triggerPrice: q(selectOrderEditorTriggerPrice),
        swapTriggerPrice: q(selectOrderEditorSwapTriggerPrice),
        acceptablePrice: q(selectOrderEditorAcceptablePrice),
        minOutputAmount: q(selectOrderEditorMinOutputAmount),
        decreasePositionSwapType: q(selectOrderEditorDecreasePositionSwapType),
        executionFeeTopUp: q(selectOrderEditorAdditionalExecutionFee)?.feeTokenAmount ?? 0n,
        executionGasLimit: q(selectOrderEditorExecutionFee)?.gasLimit,
        isMarginDeposit: isMarginDepositOrder(order),
        isEvmNetwork,
      });
    })
);

export const selectOrderEditorPositionOrderError = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order || isSwapOrderType(order.orderType)) {
    return;
  }

  if (q(selectOrderEditorIsQuoteUnavailable)) {
    return t`Unable to calculate this order`;
  }

  const positionOrder = order as PositionOrderInfo;

  const markPrice = q(selectOrderEditorMarkPrice);
  const sizeDeltaUsd = q(selectOrderEditorSizeDeltaUsd);
  const triggerPrice = q(selectOrderEditorTriggerPrice);
  const acceptablePrice = q(selectOrderEditorAcceptablePrice);
  const existingPosition = q(selectOrderEditorExistingPosition);
  const nextPositionValuesForIncrease = q(selectOrderEditorNextPositionValuesWithoutPnlForIncrease);
  const maxAllowedLeverage = q(selectOrderEditorMaxAllowedLeverage);
  const marginDepositProjections = q(selectOrderEditorMarginDepositProjections);
  let unpaidCostUsd: bigint | undefined;
  // with an editable receive mode the projection settles the mode that will be signed, as in the max leverage check
  if (q(selectOrderEditorReceiveTokens)) {
    const decreaseProjection = q(selectOrderEditorDecreaseProjection);
    unpaidCostUsd = decreaseProjection?.marginState ? decreaseProjection.decreaseAmounts.unpaidCostUsd : undefined;
  } else {
    unpaidCostUsd = q(
      makeSelectOrderDecreaseRemainingPositionMarginState(order.key, triggerPrice, sizeDeltaUsd)
    )?.unpaidCostUsd;
  }

  return getPositionOrderError({
    positionOrder,
    hasSizeChange: !order.isTwap && q(selectOrderEditorUpdateSizeDeltaUsd) !== positionOrder.sizeDeltaUsd,
    markPrice,
    sizeDeltaUsd,
    triggerPrice,
    acceptablePrice,
    existingPosition,
    nextPositionValuesForIncrease,
    maxAllowedLeverage,
    resultingPositionMarginState: q(selectOrderEditorIncreaseResultingPositionMarginState),
    isResultingPositionCheckBlocking: q(selectOrderEditorIsIncreaseExecutableNow),
    marginDepositNextLiqPrice: marginDepositProjections?.nextLiqPrice,
    isCostUnpayable: (unpaidCostUsd ?? 0n) > 0n,
    decreasePositionSwapType: q(selectOrderEditorDecreasePositionSwapType),
  });
});

export const selectOrderEditorTpSlLiqPriceWarning = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order || !isTriggerDecreaseOrderType(order.orderType)) {
    return undefined;
  }

  const triggerPrice = q(selectOrderEditorTriggerPrice);
  const existingPosition = q(selectOrderEditorExistingPosition);

  return getTpSlLiqPriceWarning({
    triggerPrice,
    liquidationPrice: existingPosition?.liquidationPrice,
    isLong: Boolean(existingPosition?.isLong),
  });
});

export const selectOrderEditorTpSlEstimatedPnl = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (!order || !isTriggerDecreaseOrderType(order.orderType)) {
    return undefined;
  }

  const position = q(selectOrderEditorExistingPosition);
  const sizeDeltaUsd = q(selectOrderEditorSizeDeltaUsd);
  const triggerPrice = q(selectOrderEditorTriggerPrice);
  const markPrice = q(selectOrderEditorMarkPrice);

  if (
    !position ||
    sizeDeltaUsd === undefined ||
    sizeDeltaUsd <= 0n ||
    sizeDeltaUsd > position.sizeInUsd ||
    triggerPrice === undefined ||
    markPrice === undefined ||
    getTriggerDecreaseMarkPriceError({ orderType: order.orderType, isLong: order.isLong, triggerPrice, markPrice })
  ) {
    return undefined;
  }

  const { minCollateralUsd, minPositionSizeUsd } = q(makeSelectPositionConstants(order.marketAddress));

  const decreaseAmounts = getAvailableTradeQuote(position.marketInfo.tradeMath, () =>
    getTpSlDecreaseAmounts({
      position,
      closeSizeUsd: sizeDeltaUsd,
      triggerPrice,
      triggerOrderType: order.orderType as OrderType.LimitDecrease | OrderType.StopLossDecrease,
      keepLeverage: false,
      isLimit: false,
      limitPrice: undefined,
      minCollateralUsd,
      minPositionSizeUsd,
      uiFeeFactor: order.uiFeeFactor ?? q(selectUiFeeFactor),
      userReferralInfo: q(selectUserReferralInfo),
      isSetAcceptablePriceImpactEnabled: q(selectIsSetAcceptablePriceImpactEnabled),
      proDiscountFactor: q(selectProDiscountFactor),
      feeDiscountFactor: q(selectFeeDiscountFactor),
    })
  );

  if (!decreaseAmounts) {
    return undefined;
  }

  return getCappedTpSlEstimatedPnl({
    estimatedPnl: { pnlUsd: decreaseAmounts.realizedPnl, pnlPercentage: decreaseAmounts.realizedPnlPercentage },
    collateralUsd: getTpSlCollateralUsdAtPrice({
      collateralUsd: position.collateralUsd,
      collateralAmountInIndexTokens: getCollateralAmountInIndexTokens({
        collateralToken: position.collateralToken,
        indexToken: position.indexToken,
        collateralAmount: position.collateralAmount,
        isLong: position.isLong,
      }),
      indexTokenDecimals: position.indexToken.decimals,
      price: triggerPrice,
    }),
    triggerPrice,
    liquidationPrice: position.liquidationPrice,
    isLong: position.isLong,
  });
});

export const selectOrderEditorIsRemainingPositionAboveMaxLeverage = createSelector((q) => {
  const order = q(selectOrderEditorOrder);

  if (
    !order ||
    !isTriggerDecreaseOrderType(order.orderType) ||
    order.isTwap ||
    q(selectOrderEditorTpSlLiqPriceWarning)
  ) {
    return false;
  }

  const marginState = q(selectOrderEditorReceiveTokens)
    ? q(selectOrderEditorDecreaseProjection)?.marginState
    : q(
        makeSelectOrderDecreaseRemainingPositionMarginState(
          order.key,
          q(selectOrderEditorTriggerPrice),
          q(selectOrderEditorSizeDeltaUsd)
        )
      );

  return marginState?.isLiquidatable === true;
});

export const selectOrderEditorStoredWithdrawalWarning = createSelector((q) => {
  const order = q(selectOrderEditorOrder);
  const position = q(selectOrderEditorStoredWithdrawalPosition);
  const sizeDeltaUsd = q(selectOrderEditorSizeDeltaUsd);

  if (
    !order ||
    !position ||
    order.initialCollateralDeltaAmount <= 0n ||
    sizeDeltaUsd === getPositionCloseSizeDeltaUsdForDisplay(order.sizeDeltaUsd, position.sizeInUsd)
  ) {
    return undefined;
  }

  const projection = q(selectOrderEditorDecreaseProjection);
  const { minCollateralUsd } = q(makeSelectPositionConstants(order.marketAddress));
  const withdrawalAmount = projection?.marginState?.collateralDeltaAmount;

  if (!projection || withdrawalAmount === undefined || withdrawalAmount <= 0n || minCollateralUsd === undefined) {
    return undefined;
  }

  const { decreaseAmounts } = projection;
  const nextPositionValues = getNextPositionValuesForDecreaseTrade({
    existingPosition: position,
    marketInfo: position.marketInfo,
    collateralToken: position.collateralToken,
    sizeDeltaUsd: decreaseAmounts.sizeDeltaUsd,
    sizeDeltaInTokens: decreaseAmounts.sizeDeltaInTokens,
    estimatedPnl: decreaseAmounts.estimatedPnl,
    realizedPnl: decreaseAmounts.realizedPnl,
    collateralDeltaUsd: decreaseAmounts.collateralDeltaUsd,
    collateralDeltaAmount: decreaseAmounts.collateralDeltaAmount,
    payedRemainingCollateralUsd: decreaseAmounts.payedRemainingCollateralUsd,
    payedRemainingCollateralAmount: decreaseAmounts.payedRemainingCollateralAmount,
    proportionalPendingImpactDeltaUsd: decreaseAmounts.proportionalPendingImpactDeltaUsd,
    showPnlInLeverage: q(selectIsPnlInLeverage),
    isLong: position.isLong,
    minCollateralUsd,
    userReferralInfo: q(selectUserReferralInfo),
    feeDiscountFactor: q(selectFeeDiscountFactor),
    // the validated withdrawal already has the impact diff taken off, as the contract does once
    priceImpactDiffUsd: 0n,
    collateralPrice: decreaseAmounts.collateralPrice,
  });

  return {
    withdrawalAmount,
    collateralToken: position.collateralToken,
    nextLeverage: nextPositionValues.nextLeverage,
  };
});

export const selectOrderEditorReceiveOutputs = createSelector((q): DecreaseReceiveOutput[] => {
  const order = q(selectOrderEditorOrder);
  // the quote is in the collateral token, so it can't show what a swap path pays out
  if (!order || order.swapPath.length > 0 || !q(selectOrderEditorExistingPosition)) return EMPTY_ARRAY;
  if (!q(selectOrderEditorStoredWithdrawalPosition) && !q(selectOrderEditorReceiveTokens)) return EMPTY_ARRAY;

  return getDecreaseReceiveOutputs({
    decreaseAmounts: q(selectOrderEditorDecreaseAmounts),
    tokensData: q(selectTokensData),
    shouldUnwrapNativeToken: order.srcChainId === 0n && order.shouldUnwrapNativeToken,
  });
});

export const makeSelectOrderEditorPositionOrderError = createSelectorFactory(
  (orderKey: string, triggerPrice: bigint) => {
    const selectExistingPosition = makeSelectOrderExistingPosition(orderKey);
    const selectMaxAllowedLeverage = makeSelectOrderEditorMaxAllowedLeverage(orderKey);
    const selectMarginDepositProjections = makeSelectOrderEditorMarginDepositProjections(orderKey, triggerPrice);

    return createSelector((q) => {
      const order = q((state) => getByKey(selectOrdersInfoData(state), orderKey));

      if (!order || isSwapOrderType(order.orderType)) {
        return;
      }

      const positionOrder = order as PositionOrderInfo;

      const indexToken = q((state) => getByKey(selectMarketsInfoData(state), order.marketAddress)?.indexToken);
      const markPrice = positionOrder.isLong ? indexToken?.prices?.minPrice : indexToken?.prices?.maxPrice;

      const existingPosition = q(selectExistingPosition);

      // Clamp sizeDeltaUsd to the current position size.
      // When a position is partially closed, existing decrease orders may still
      // reference the old (larger) size. Chart-drag updates only change the
      // trigger price, so we should not block them with "Max close amount exceeded".
      const sizeDeltaUsd =
        existingPosition && order.sizeDeltaUsd > existingPosition.sizeInUsd
          ? existingPosition.sizeInUsd
          : order.sizeDeltaUsd;

      const acceptablePrice = undefined;

      const maxAllowedLeverage = q(selectMaxAllowedLeverage);
      const marginDepositProjections = q(selectMarginDepositProjections);

      const isIncrease = isIncreaseOrderType(order.orderType) && !order.isTwap;

      if (positionOrder.marketInfo?.tradeMath === "gmsol") {
        const amounts = isIncrease
          ? q(makeSelectOrderIncreaseProjection(orderKey, triggerPrice, order.sizeDeltaUsd))?.increaseAmounts
          : q(
              makeSelectDecreasePositionAmounts({
                marketAddress: order.marketAddress,
                positionKey: getOrderPositionKey(positionOrder),
                collateralTokenAddress: positionOrder.targetCollateralToken.address,
                tradeMode: TradeMode.Trigger,
                tradeType: order.isLong ? TradeType.Long : TradeType.Short,
                triggerPrice,
                closeSizeUsd: sizeDeltaUsd,
                keepLeverage: false,
                fixedAcceptablePriceImpactBps: undefined,
                receiveTokenAddress: positionOrder.targetCollateralToken.address,
              })
            );
        if (!amounts) {
          return t`Unable to calculate this order`;
        }
      }

      const nextPositionValuesForIncrease = isIncrease
        ? q(makeSelectOrderIncreaseNextPositionValues(orderKey, triggerPrice, order.sizeDeltaUsd, false))
        : undefined;
      const resultingPositionMarginState = isIncrease
        ? q(makeSelectOrderIncreaseResultingPositionMarginState(orderKey, triggerPrice, order.sizeDeltaUsd))
        : undefined;
      const decreaseMarginState = q(
        makeSelectOrderDecreaseRemainingPositionMarginState(orderKey, triggerPrice, sizeDeltaUsd)
      );
      const isIncreaseExecutableNow =
        isIncrease && indexToken
          ? getIsIncreaseOrderExecutableNow({
              orderType: order.orderType,
              isLong: order.isLong,
              triggerPrice,
              indexTokenPrices: indexToken.prices,
            })
          : false;

      return getPositionOrderError({
        positionOrder,
        markPrice,
        sizeDeltaUsd,
        triggerPrice,
        acceptablePrice,
        existingPosition,
        nextPositionValuesForIncrease,
        maxAllowedLeverage,
        resultingPositionMarginState,
        isResultingPositionCheckBlocking: isIncreaseExecutableNow,
        marginDepositNextLiqPrice: marginDepositProjections?.nextLiqPrice,
        isCostUnpayable: (decreaseMarginState?.unpaidCostUsd ?? 0n) > 0n,
      });
    });
  }
);
