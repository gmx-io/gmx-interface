import { t } from "@lingui/macro";
import { QueryFunction } from "@taskworld.com/rereselect";

import { BASIS_POINTS_DIVISOR_BIGINT, USD_DECIMALS } from "config/factors";
import { getIsUsdgToken, getUsdgConversionTokenAddress } from "config/usdgPools";
import { estimateExecuteDecreaseOrderGasLimit, estimateOrderOraclePriceCount } from "domain/synthetics/fees";
import { DecreasePositionSwapType, OrderType } from "domain/synthetics/orders";
import {
  getIsPositionInfoLoaded,
  getMinCollateralFactorForPosition,
  willPositionCollateralBeSufficientForPosition,
} from "domain/synthetics/positions";
import {
  findAllReachableTokens,
  getMarkPrice,
  getNextPositionValuesForDecreaseTrade,
  getTradeFees,
  getTriggerDecreaseOrderType,
} from "domain/synthetics/trade";
import { getOptimalDecreaseAndSwapAmounts } from "domain/synthetics/trade";
import { OrderOption } from "domain/synthetics/trade/usePositionSellerState";
import { getAvailableTradeQuote } from "domain/synthetics/trade/utils/common";
import { getDecreaseError } from "domain/synthetics/trade/utils/validation";
import { getWrappedTokenAddress } from "domain/tokens/utils";
import { parseValue } from "lib/numbers";
import { EMPTY_ARRAY, getByKey } from "lib/objects";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { getExecutionFee } from "sdk/utils/fees/executionFee";
import { getIsEquivalentTokens } from "sdk/utils/tokens";
import { createTradeFlags } from "sdk/utils/trade";
import { getDecreaseResultingPositionMarginState } from "sdk/utils/trade/decreaseMarginCheck";
import { getDecreaseReceiveOutputs } from "sdk/utils/trade/decreaseOutputs";
import { DecreasePositionAmounts, TradeMode, TradeType } from "sdk/utils/trade/types";

import { SyntheticsState } from "../SyntheticsStateContextProvider";
import { createSelector } from "../utils";
import {
  selectChainId,
  selectClosingPositionKey,
  selectGasLimits,
  selectGasPrice,
  selectMarketsInfoData,
  makeSelectPositionConstants,
  selectPositionsInfoData,
  selectProDiscountFactor,
  selectFeeDiscountFactor,
  selectTokensData,
  selectUiFeeFactor,
  selectUserReferralInfo,
} from "./globalSelectors";
import {
  selectIsPnlInLeverage,
  selectIsSetAcceptablePriceImpactEnabled,
  selectSavedAcceptablePriceImpactBuffer,
} from "./settingsSelectors";
import {
  makeSelectDecreasePositionAmounts,
  makeSelectFindSwapPath,
  makeSelectMaxLiquidityPath,
} from "./tradeSelectors";

export const selectPositionSeller = (state: SyntheticsState) => state.positionSeller;
const selectPositionSellerOrderOption = (state: SyntheticsState) => state.positionSeller.orderOption;
const selectPositionSellerTriggerPriceInputValue = (state: SyntheticsState) =>
  state.positionSeller.triggerPriceInputValue;
const selectPositionSellerKeepLeverageRaw = (state: SyntheticsState) => state.positionSeller.keepLeverage;
const selectPositionSellerSelectedTriggerAcceptablePriceImpactBps = (state: SyntheticsState) =>
  state.positionSeller.selectedTriggerAcceptablePriceImpactBps;
const selectPositionSellerCloseUsdInputValue = (state: SyntheticsState) => state.positionSeller.closeUsdInputValue;
const selectPositionSellerReceiveTokenAddress = (state: SyntheticsState) => state.positionSeller.receiveTokenAddress;
const selectPositionSellerReceiveTokenAddressChanged = (state: SyntheticsState) =>
  state.positionSeller.isReceiveTokenChanged;
const selectPositionSellerIsReceiveSeparated = (state: SyntheticsState) => state.positionSeller.isReceiveSeparated;
const selectPositionSellerNumberOfParts = (state: SyntheticsState) => state.positionSeller.numberOfParts;
export const selectPositionSellerPosition = createSelector((q) => {
  const positionKey = q(selectClosingPositionKey);
  return q((s) => (positionKey ? selectPositionsInfoData(s)?.[positionKey] : undefined));
});

export const selectPositionSellerSetDefaultReceiveToken = (state: SyntheticsState) =>
  state.positionSeller.setDefaultReceiveToken;
const selectPositionSellerDefaultReceiveToken = (state: SyntheticsState) => state.positionSeller.defaultReceiveToken;

export const selectPositionSellerNextPositionValuesForDecrease = createSelector((q) => {
  const decreaseAmounts = q(selectPositionSellerDecreaseAmounts);
  const position = q(selectPositionSellerPosition);
  const { minCollateralUsd } = q(makeSelectPositionConstants(position?.marketAddress));
  const isPnlInLeverage = q(selectIsPnlInLeverage);
  const userReferralInfo = q(selectUserReferralInfo);
  const closeSizeUsd = parseValue(q(selectPositionSellerCloseUsdInputValue) || "0", USD_DECIMALS) ?? 0n;

  if (!decreaseAmounts || !position?.marketInfo || minCollateralUsd === undefined || closeSizeUsd <= 0n) {
    return undefined;
  }

  if (decreaseAmounts.acceptablePrice === undefined) return undefined;

  return getNextPositionValuesForDecreaseTrade({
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
    showPnlInLeverage: isPnlInLeverage,
    isLong: position.isLong,
    minCollateralUsd,
    userReferralInfo,
    proDiscountFactor: q(selectProDiscountFactor),
    feeDiscountFactor: q(selectFeeDiscountFactor),
    priceImpactDiffUsd:
      q(selectPositionSellerOrderOption) === OrderOption.Market ? decreaseAmounts.priceImpactDiffUsd : undefined,
  });
});

function getRemainingPositionMarginState(
  q: QueryFunction<SyntheticsState>,
  decreaseAmounts: DecreasePositionAmounts | undefined
) {
  if (q(selectPositionSellerOrderOption) !== OrderOption.Market) return undefined;

  const position = q(selectPositionSellerPosition);
  const { minCollateralUsd, minPositionSizeUsd } = q(makeSelectPositionConstants(position?.marketAddress));

  if (
    !getIsPositionInfoLoaded(position) ||
    !decreaseAmounts ||
    decreaseAmounts.sizeDeltaUsd <= 0n ||
    minCollateralUsd === undefined ||
    minPositionSizeUsd === undefined
  ) {
    return undefined;
  }

  return getDecreaseResultingPositionMarginState({
    marketInfo: position.marketInfo,
    collateralToken: position.collateralToken,
    isLong: position.isLong,
    position,
    sizeDeltaUsd: decreaseAmounts.sizeDeltaUsd,
    sizeDeltaInTokens: decreaseAmounts.sizeDeltaInTokens,
    collateralDeltaAmount: decreaseAmounts.collateralDeltaAmount,
    payedRemainingCollateralAmount: decreaseAmounts.payedRemainingCollateralAmount,
    priceImpactDiffUsd: decreaseAmounts.priceImpactDiffUsd,
    minCollateralUsd,
    minPositionSizeUsd,
    userReferralInfo: q(selectUserReferralInfo),
    proDiscountFactor: q(selectProDiscountFactor),
    feeDiscountFactor: q(selectFeeDiscountFactor),
  });
}

export const selectPositionSellerRemainingPositionMarginState = createSelector((q) =>
  getRemainingPositionMarginState(q, q(selectPositionSellerDecreaseAmounts))
);

const selectPositionSellerDecreaseAmountArgs = createSelector((q) => {
  const position = q(selectPositionSellerPosition);

  if (!position) return undefined;

  const selectedTriggerAcceptablePriceImpactBps = q(selectPositionSellerSelectedTriggerAcceptablePriceImpactBps);
  const positionKey = q(selectClosingPositionKey);
  const orderOption = q(selectPositionSellerOrderOption);
  const tradeType = position.isLong ? TradeType.Long : TradeType.Short;
  const collateralTokenAddress = position.collateralTokenAddress;
  const marketAddress = position.market.marketTokenAddress;
  const triggerPrice = q(selectPositionSellerTriggerPrice);
  const closeSizeInputValue = q(selectPositionSellerCloseUsdInputValue);
  const receiveTokenAddress = q(selectPositionSellerReceiveToken)?.address;

  const closeSizeUsd = parseValue(closeSizeInputValue || "0", USD_DECIMALS) ?? 0n;
  const isPnlInLeverage = q(selectIsPnlInLeverage);

  return {
    collateralTokenAddress,
    fixedAcceptablePriceImpactBps: selectedTriggerAcceptablePriceImpactBps,
    marketAddress,
    positionKey,
    tradeMode: orderOption === OrderOption.Twap ? TradeMode.Twap : TradeMode.Market,
    tradeType,
    triggerPrice,
    closeSizeUsd,
    isPnlInLeverage,
    receiveTokenAddress,
  };
});

export const selectPositionSellerDecreaseAmountsWithKeepLeverage = createSelector((q) => {
  if (q(selectPositionSellerOrderOption) === OrderOption.Market) {
    return q(selectPositionSellerOptimalDecreaseWithKeepLeverage)?.decreaseAmounts;
  }

  const decreaseAmountArgs = q(selectPositionSellerDecreaseAmountArgs);

  if (!decreaseAmountArgs) return undefined;

  return q(makeSelectDecreasePositionAmounts({ ...decreaseAmountArgs, keepLeverage: true }));
});

export const selectPositionSellerSplitReceiveDecreaseAmounts = createSelector((q) => {
  const decreaseAmountArgs = q(selectPositionSellerDecreaseAmountArgs);

  if (!decreaseAmountArgs) return undefined;

  const keepLeverageRaw = q(selectPositionSellerKeepLeverageRaw);
  const keepLeverageDisabledByCollateral = q(selectPositionSellerLeverageDisabledByCollateral);
  const keepLeverage = keepLeverageDisabledByCollateral ? false : keepLeverageRaw;

  if (q(selectPositionSellerPosition)?.marketInfo?.tradeMath === "gmsol") {
    return q(selectPositionSellerIsReceiveSeparated)
      ? q(selectPositionSellerDecreaseAmounts)
      : getOptimalDecrease(q, keepLeverage ?? false, true)?.decreaseAmounts;
  }

  const selector = makeSelectDecreasePositionAmounts({
    ...decreaseAmountArgs,
    keepLeverage,
    forceDecreaseSwapType: DecreasePositionSwapType.NoSwap,
  });

  return q(selector);
});

export const selectPositionSellerKeepLeverage = createSelector((q) => {
  const position = q(selectPositionSellerPosition);

  if (!position) return false;

  const keepLeverage = q(selectPositionSellerKeepLeverageRaw);

  if (!keepLeverage) return false;

  const disabledByCollateral = q(selectPositionSellerLeverageDisabledByCollateral);

  return !disabledByCollateral;
});

export const selectPositionSellerLeverageDisabledByCollateral = createSelector((q) => {
  const position = q(selectPositionSellerPosition);

  if (!getIsPositionInfoLoaded(position)) return false;

  const decreaseAmountsWithKeepLeverage = q(selectPositionSellerDecreaseAmountsWithKeepLeverage);

  if (!decreaseAmountsWithKeepLeverage) return false;

  if (decreaseAmountsWithKeepLeverage.sizeDeltaUsd >= position.sizeInUsd) return false;

  if (
    q(selectPositionSellerOrderOption) === OrderOption.Market &&
    decreaseAmountsWithKeepLeverage.sizeDeltaUsd > 0n &&
    decreaseAmountsWithKeepLeverage.collateralDeltaAmount <= 0n
  ) {
    return true;
  }

  const minCollateralFactor = getMinCollateralFactorForPosition(
    position,
    -decreaseAmountsWithKeepLeverage.sizeDeltaUsd
  );

  if (minCollateralFactor === undefined) return false;

  const willCollateralBeSufficient = willPositionCollateralBeSufficientForPosition(
    position,
    decreaseAmountsWithKeepLeverage.collateralDeltaAmount,
    decreaseAmountsWithKeepLeverage.realizedPnl,
    minCollateralFactor,
    -decreaseAmountsWithKeepLeverage.sizeDeltaUsd
  );

  if (!willCollateralBeSufficient) return true;

  const marginState = getRemainingPositionMarginState(q, decreaseAmountsWithKeepLeverage);

  return Boolean(marginState?.isLiquidatable || marginState?.isCollateralWithdrawalCancelled);
});

export const selectPositionSellerMarkPrice = createSelector((q) => {
  const position = q(selectPositionSellerPosition);

  return position
    ? getMarkPrice({ prices: position.indexToken.prices, isLong: position.isLong, isIncrease: false })
    : undefined;
});

export const selectPositionSellerFees = createSelector((q) => {
  const position = q(selectPositionSellerPosition);
  const decreaseAmounts = q(selectPositionSellerDecreaseAmounts);
  const gasLimits = q(selectGasLimits);
  const tokensData = q(selectTokensData);
  const gasPrice = q(selectGasPrice);
  const chainId = q(selectChainId);
  const swapAmounts = q(selectPositionSellerSwapAmounts);
  const uiFeeFactor = q(selectUiFeeFactor);
  const orderOption = q(selectPositionSellerOrderOption);
  const numberOfParts = q(selectPositionSellerNumberOfParts);

  if (!position || !decreaseAmounts || !tokensData) {
    return {};
  }

  if (position.marketInfo?.tradeMath !== "gmsol" && (!gasLimits || gasPrice === undefined)) {
    return {};
  }

  const swapPathLength = swapAmounts?.swapStrategy.swapPathStats?.swapPath?.length || 0;

  const estimatedGas = gasLimits
    ? estimateExecuteDecreaseOrderGasLimit(gasLimits, {
        swapsCount: swapPathLength,
        decreaseSwapType: decreaseAmounts.decreaseSwapType,
      })
    : undefined;

  const sizeReductionBps = bigMath.mulDiv(
    decreaseAmounts.sizeDeltaUsd,
    BASIS_POINTS_DIVISOR_BIGINT,
    position.sizeInUsd
  );
  const collateralDeltaUsd = bigMath.mulDiv(position.collateralUsd, sizeReductionBps, BASIS_POINTS_DIVISOR_BIGINT);

  const oraclePriceCount = estimateOrderOraclePriceCount(swapPathLength);

  return {
    fees: getTradeFees({
      tradeMath: position.marketInfo?.tradeMath,
      initialCollateralUsd: position.collateralUsd,
      sizeInUsd: position.sizeInUsd,
      collateralDeltaUsd,
      sizeDeltaUsd: decreaseAmounts.sizeDeltaUsd,
      swapSteps: swapAmounts?.swapStrategy.swapPathStats?.swapSteps || [],
      externalSwapQuote: swapAmounts?.swapStrategy.externalSwapQuote,
      positionFeeUsd: decreaseAmounts.positionFeeUsd,
      swapPriceImpactDeltaUsd: swapAmounts?.swapStrategy.swapPathStats?.totalSwapPriceImpactDeltaUsd || 0n,
      totalPendingImpactDeltaUsd: decreaseAmounts.totalPendingImpactDeltaUsd,
      increasePositionPriceImpactDeltaUsd: 0n,
      priceImpactDiffUsd: decreaseAmounts.priceImpactDiffUsd,
      proportionalPendingImpactDeltaUsd: decreaseAmounts.proportionalPendingImpactDeltaUsd,
      decreasePositionPriceImpactDeltaUsd: decreaseAmounts.closePriceImpactDeltaUsd,
      borrowingFeeUsd: decreaseAmounts.borrowingFeeUsd,
      fundingFeeUsd: decreaseAmounts.fundingFeeUsd,
      feeDiscountUsd: decreaseAmounts.feeDiscountUsd,
      swapProfitFeeUsd: decreaseAmounts.swapProfitFeeUsd,
      swapProfitUsdIn: decreaseAmounts.swapProfitUsdIn,
      uiFeeFactor,
      type: "decrease",
    }),
    executionFee:
      gasLimits && gasPrice !== undefined && estimatedGas !== undefined
        ? getExecutionFee(
            chainId,
            gasLimits,
            tokensData,
            estimatedGas,
            gasPrice,
            oraclePriceCount,
            orderOption === OrderOption.Twap ? numberOfParts : undefined
          )
        : undefined,
  };
});

export const selectPositionSellerReceiveToken = createSelector((q) => {
  // TWAP has no receive-token selector and its legs/UI assume collateral — pin it to collateral.
  if (q(selectPositionSellerOrderOption) === OrderOption.Twap) {
    return q(selectPositionSellerPosition)?.collateralToken;
  }

  const isChanged = q(selectPositionSellerReceiveTokenAddressChanged);
  // USDG positions start on USDG every time: most traders should stay in USDG
  const isUsdgCollateral = getIsUsdgToken(q(selectChainId), q(selectPositionSellerPosition)?.collateralTokenAddress);
  const defaultReceiveTokenAddress = isUsdgCollateral ? undefined : q(selectPositionSellerDefaultReceiveToken);
  const receiveTokenAddress = isChanged
    ? q(selectPositionSellerReceiveTokenAddress)
    : defaultReceiveTokenAddress ?? q(selectPositionSellerReceiveTokenAddress);
  return q((state) => getByKey(selectTokensData(state), receiveTokenAddress));
});

const selectPositionSellerPnlToken = createSelector((q) => {
  const position = q(selectPositionSellerPosition);
  const tokensData = q(selectTokensData);

  if (!position?.marketInfo || !tokensData) return undefined;

  const pnlTokenAddress = position.isLong
    ? position.marketInfo.longTokenAddress
    : position.marketInfo.shortTokenAddress;

  return getByKey(tokensData, pnlTokenAddress);
});

export const selectPositionSellerShouldSwap = createSelector((q) => {
  const position = q(selectPositionSellerPosition);
  const receiveToken = q(selectPositionSellerReceiveToken);

  if (!position || !receiveToken || getIsEquivalentTokens(position.collateralToken, receiveToken)) {
    return false;
  }

  if (q(selectPositionSellerIsReceiveSeparated)) {
    return false;
  }

  const decreaseAmounts = q(selectPositionSellerDecreaseAmounts);

  if (decreaseAmounts?.decreaseSwapType === DecreasePositionSwapType.SwapCollateralTokenToPnlToken) {
    const pnlToken = q(selectPositionSellerPnlToken);
    if (pnlToken && getIsEquivalentTokens(receiveToken, pnlToken) && decreaseAmounts.primaryOutput.amount > 0n) {
      return false;
    }
  }

  return true;
});

export const selectPositionSellerMaxLiquidityPath = createSelector((q) => {
  const position = q(selectPositionSellerPosition);
  const receiveTokenAddress = q(selectPositionSellerReceiveToken)?.address;

  const shouldSwap = q(selectPositionSellerShouldSwap);
  const decreaseAmounts = q(selectPositionSellerDecreaseAmounts);
  const swapAmounts = q(selectPositionSellerSwapAmounts);
  const receiveToken = q(selectPositionSellerReceiveToken);
  const pnlToken = q(selectPositionSellerPnlToken);
  const isPathBWithSwap =
    shouldSwap &&
    decreaseAmounts?.decreaseSwapType === DecreasePositionSwapType.SwapCollateralTokenToPnlToken &&
    swapAmounts !== undefined &&
    pnlToken !== undefined &&
    receiveToken !== undefined &&
    !getIsEquivalentTokens(receiveToken, pnlToken);

  let fromTokenAddress: string | undefined;
  if (isPathBWithSwap) {
    fromTokenAddress = pnlToken?.address;
  } else {
    fromTokenAddress = position?.collateralTokenAddress;
  }

  const selectMakeLiquidityPath = makeSelectMaxLiquidityPath(fromTokenAddress, receiveTokenAddress);

  return q(selectMakeLiquidityPath);
});

const selectPositionSellerFindSwapPath = createSelector((q) => {
  const position = q(selectPositionSellerPosition);
  const receiveTokenAddress = q(selectPositionSellerReceiveToken)?.address;
  const selectFindSwapPath = makeSelectFindSwapPath(position?.collateralTokenAddress, receiveTokenAddress);

  return q(selectFindSwapPath);
});

const selectPositionSellerFindSwapPathFromPnl = createSelector((q) => {
  const pnlToken = q(selectPositionSellerPnlToken);
  const receiveTokenAddress = q(selectPositionSellerReceiveToken)?.address;
  const selectFindSwapPath = makeSelectFindSwapPath(pnlToken?.address, receiveTokenAddress);

  return q(selectFindSwapPath);
});

function getOptimalDecrease(
  q: QueryFunction<SyntheticsState>,
  keepLeverage: boolean,
  isReceiveSeparated = q(selectPositionSellerIsReceiveSeparated)
) {
  const position = q(selectPositionSellerPosition);
  const decreaseAmountArgs = q(selectPositionSellerDecreaseAmountArgs);

  if (!decreaseAmountArgs) return undefined;

  const tokensData = q(selectTokensData);
  const marketsInfoData = q(selectMarketsInfoData);
  const { minCollateralUsd, minPositionSizeUsd } = q(makeSelectPositionConstants(position?.marketAddress));
  const userReferralInfo = q(selectUserReferralInfo);
  const uiFeeFactor = q(selectUiFeeFactor);
  const acceptablePriceImpactBuffer = q(selectSavedAcceptablePriceImpactBuffer);
  const isSetAcceptablePriceImpactEnabled = q(selectIsSetAcceptablePriceImpactEnabled);
  const chainId = q(selectChainId);

  const {
    collateralTokenAddress,
    marketAddress,
    tradeMode,
    tradeType,
    triggerPrice,
    closeSizeUsd,
    fixedAcceptablePriceImpactBps,
  } = decreaseAmountArgs;

  const collateralToken = collateralTokenAddress ? getByKey(tokensData, collateralTokenAddress) : undefined;
  const marketInfo = marketAddress ? getByKey(marketsInfoData, marketAddress) : undefined;
  const receiveToken = q(selectPositionSellerReceiveToken);
  const tradeFlags = createTradeFlags(tradeType, tradeMode);

  let markPrice = position?.markPrice;
  if (markPrice === undefined && marketInfo) {
    markPrice = getMarkPrice({
      prices: marketInfo.indexToken.prices,
      isIncrease: false,
      isLong: tradeFlags.isLong,
    });
  }

  const triggerOrderType: OrderType | undefined =
    markPrice === undefined || tradeMode !== TradeMode.Trigger
      ? undefined
      : getTriggerDecreaseOrderType({
          isLong: tradeFlags.isLong,
          markPrice: markPrice,
          triggerPrice: triggerPrice ?? 0n,
        });

  if (
    closeSizeUsd === undefined ||
    !marketInfo ||
    !collateralToken ||
    !receiveToken ||
    minCollateralUsd === undefined ||
    minPositionSizeUsd === undefined ||
    (position && !getIsPositionInfoLoaded(position))
  ) {
    return undefined;
  }

  const findSwapPath = q(selectPositionSellerFindSwapPath);
  const findSwapPathFromPnl = q(selectPositionSellerFindSwapPathFromPnl);

  const result = getAvailableTradeQuote(marketInfo.tradeMath, () =>
    getOptimalDecreaseAndSwapAmounts({
      marketInfo,
      collateralToken,
      isLong: tradeFlags.isLong,
      position: position && getIsPositionInfoLoaded(position) ? position : undefined,
      closeSizeUsd,
      keepLeverage,
      triggerPrice,
      fixedAcceptablePriceImpactBps,
      acceptablePriceImpactBuffer,
      userReferralInfo,
      proDiscountFactor: q(selectProDiscountFactor),
      feeDiscountFactor: q(selectFeeDiscountFactor),
      minCollateralUsd,
      minPositionSizeUsd,
      uiFeeFactor,
      triggerOrderType,
      isSetAcceptablePriceImpactEnabled,
      receiveToken,
      forceDecreaseSwapType: isReceiveSeparated ? DecreasePositionSwapType.NoSwap : undefined,
      isTwap: tradeFlags.isTwap,
      numberOfParts: tradeFlags.isTwap ? q(selectPositionSellerNumberOfParts) : undefined,
      findSwapPath,
      findSwapPathFromPnl,
      marketsInfoData,
      chainId,
    })
  );

  return result;
}

const selectPositionSellerOptimalDecreaseWithKeepLeverage = createSelector((q) => getOptimalDecrease(q, true));

const selectPositionSellerOptimalDecrease = createSelector((q) => {
  const keepLeverage = !q(selectPositionSellerLeverageDisabledByCollateral) && q(selectPositionSellerKeepLeverageRaw);

  return keepLeverage ? q(selectPositionSellerOptimalDecreaseWithKeepLeverage) : getOptimalDecrease(q, false);
});

export const selectPositionSellerHasDistinctSolanaReceiveOutputs = createSelector((q) => {
  if (
    q(selectPositionSellerPosition)?.marketInfo?.tradeMath !== "gmsol" ||
    q(selectPositionSellerOrderOption) !== OrderOption.Market
  ) {
    return false;
  }

  const defaultAmounts = q(selectPositionSellerIsReceiveSeparated)
    ? getOptimalDecrease(q, q(selectPositionSellerKeepLeverage), false)?.decreaseAmounts
    : q(selectPositionSellerDecreaseAmounts);
  const splitAmounts = q(selectPositionSellerSplitReceiveDecreaseAmounts);
  const tokensData = q(selectTokensData);
  if (!defaultAmounts || !splitAmounts || !tokensData) return false;

  const defaultOutputs = getDecreaseReceiveOutputs({ decreaseAmounts: defaultAmounts, tokensData });
  const splitOutputs = getDecreaseReceiveOutputs({ decreaseAmounts: splitAmounts, tokensData });
  return (
    defaultOutputs.length !== splitOutputs.length ||
    splitOutputs.some(
      (splitOutput) =>
        !defaultOutputs.some(
          (output) => output.token.address === splitOutput.token.address && output.amount === splitOutput.amount
        )
    )
  );
});

export const selectPositionSellerAvailableReceiveTokens = createSelector((q) => {
  const position = q(selectPositionSellerPosition);
  const tokensData = q(selectTokensData);

  if (position?.marketInfo?.tradeMath === "gmsol") {
    const collateral = position.collateralToken;
    if (!collateral) return EMPTY_ARRAY;

    const native = getByKey(tokensData, NATIVE_TOKEN_ADDRESS);
    return native && getWrappedTokenAddress(native) === collateral.address ? [native, collateral] : [collateral];
  }

  if (!position?.collateralTokenAddress || !tokensData) {
    return EMPTY_ARRAY;
  }

  let wasNativeTokenInserted = false;

  const reachableAddresses = findAllReachableTokens(q(selectChainId), position.collateralTokenAddress);

  if (!reachableAddresses?.length) {
    return EMPTY_ARRAY;
  }

  const reachableTokens = reachableAddresses
    .flatMap((address) => {
      const token = getByKey(tokensData, address);

      if (!token) {
        return [];
      }

      if (token.isWrapped && !wasNativeTokenInserted) {
        const nativeToken = getByKey(tokensData, NATIVE_TOKEN_ADDRESS);

        wasNativeTokenInserted = true;

        return nativeToken ? [nativeToken, token] : [token];
      }

      return [token];
    })
    .sort((a, b) => a.symbol.localeCompare(b.symbol));

  return reachableTokens;
});

export const selectPositionSellerDecreaseAmounts = createSelector((q) => {
  return q(selectPositionSellerOptimalDecrease)?.decreaseAmounts;
});

export const selectPositionSellerSwapAmounts = createSelector((q) => {
  const shouldSwap = q(selectPositionSellerShouldSwap);
  if (!shouldSwap) return undefined;

  return q(selectPositionSellerOptimalDecrease)?.swapAmounts;
});

export const selectPositionSellerIsNotEnoughReceiveTokenLiquidity = createSelector((q) => {
  if (!q(selectPositionSellerShouldSwap)) return false;

  const usdgConversionTokenAddress = getUsdgConversionTokenAddress(
    q(selectChainId),
    q(selectPositionSellerPosition)?.collateralTokenAddress
  );

  // a USDC payout of a USDG position has its own too-large check, which offers USDG instead
  if (
    usdgConversionTokenAddress !== undefined &&
    q(selectPositionSellerReceiveToken)?.address === usdgConversionTokenAddress
  ) {
    return false;
  }

  const receiveUsd = q(selectPositionSellerSwapAmounts)?.usdOut || q(selectPositionSellerDecreaseAmounts)?.receiveUsd;

  return q(selectPositionSellerMaxLiquidityPath).maxLiquidity < (receiveUsd ?? 0n);
});

export const selectPositionSellerDecreaseError = createSelector((q) => {
  const position = q(selectPositionSellerPosition);

  if (!position) return undefined;

  const isTwap = q(selectPositionSellerOrderOption) === OrderOption.Twap;
  const decreaseAmounts = q(selectPositionSellerDecreaseAmounts);
  if (
    position.marketInfo?.tradeMath === "gmsol" &&
    (parseValue(q(selectPositionSellerCloseUsdInputValue) || "0", USD_DECIMALS) ?? 0n) > 0n &&
    !decreaseAmounts
  ) {
    return { buttonErrorMessage: t`Unable to calculate this order` };
  }
  const nextPositionValues = q(selectPositionSellerNextPositionValuesForDecrease);
  const remainingPositionMarginState = q(selectPositionSellerRemainingPositionMarginState);
  const { minCollateralUsd, minPositionSizeUsd } = q(makeSelectPositionConstants(position?.marketAddress));

  return getDecreaseError({
    marketInfo: position.marketInfo,
    inputSizeUsd: parseValue(q(selectPositionSellerCloseUsdInputValue) || "0", USD_DECIMALS) ?? 0n,
    sizeDeltaUsd: decreaseAmounts?.sizeDeltaUsd,
    receiveToken: q(selectPositionSellerReceiveToken),
    isTrigger: false,
    triggerPrice: undefined,
    triggerThresholdType: undefined,
    existingPosition: position,
    markPrice: q(selectPositionSellerMarkPrice),
    nextPositionValues,
    nextLeverage: isTwap ? nextPositionValues?.nextLeverage : undefined,
    isLong: position.isLong,
    isContractAccount: false,
    minCollateralUsd,
    isNotEnoughReceiveTokenLiquidity: q(selectPositionSellerIsNotEnoughReceiveTokenLiquidity),
    minPositionSizeUsd,
    isTwap,
    numberOfParts: q(selectPositionSellerNumberOfParts),
    remainingPositionMarginState,
    shouldValidateLeftoverCollateral: isTwap || !remainingPositionMarginState,
    isInsufficientCollateralForCosts: !isTwap && (decreaseAmounts?.unpaidCostUsd ?? 0n) > 0n,
  });
});

export const selectPositionSellerTriggerPrice = createSelector((q) => {
  const toToken = q(selectPositionSellerPosition)?.indexToken;
  const triggerPriceInputValue = q(selectPositionSellerTriggerPriceInputValue);

  if (!toToken || !triggerPriceInputValue) return undefined;

  let triggerPrice = parseValue(triggerPriceInputValue, USD_DECIMALS);
  if (triggerPrice === 0n) {
    triggerPrice = undefined;
  } else if (triggerPrice !== undefined && toToken?.visualMultiplier) {
    triggerPrice = triggerPrice / BigInt(toToken?.visualMultiplier ?? 1);
  }

  return triggerPrice;
});
