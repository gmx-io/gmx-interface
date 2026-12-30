import { t } from "@lingui/macro";
import type { ReactNode } from "react";
import { maxUint256, zeroAddress } from "viem";

import {
  AnyChainId,
  ContractsChainId,
  SettlementChainId,
  SourceChainId,
  getChainName,
  isChainDisabled,
} from "config/chains";
import {
  BASIS_POINTS_DIVISOR,
  BASIS_POINTS_DIVISOR_BIGINT,
  DEFAULT_SLIPPAGE_AMOUNT,
  USD_DECIMALS,
} from "config/factors";
import { getMappedTokenId } from "config/multichain";
import { isDepositDisabledMarket, isShiftIntoDisabledMarket } from "config/static/markets";
import { getCanWalletPayClassic } from "domain/synthetics/express/feeBalance";
import { ExpressTxnParams } from "domain/synthetics/express/types";
import {
  GMX_ACCOUNT_NETWORK_FEE_SOURCE,
  NetworkFeeSource,
  WALLET_NETWORK_FEE_SOURCE,
} from "domain/synthetics/fees/networkFeeSource";
import {
  GlvInfo,
  MarketInfo,
  getGlvDisplayName,
  getMarketIndexName,
  getMarketPoolName,
  getMaxAllowedLeverage,
  getMaxLeverageByMinCollateralFactor,
  getMintableMarketTokens,
  getOpenInterestUsd,
  getSellableMarketToken,
} from "domain/synthetics/markets";
import {
  getIsLpDepositMinOutputPositive,
  type DepositMinOutputParams,
  getPoolTokenMinOutput,
} from "domain/synthetics/markets/lpMinOutput";
import { getWithdrawalPnlFactorExceededMessage } from "domain/synthetics/markets/pnlFactorMessages";
import type { GmPaySource } from "domain/synthetics/markets/types";
import { getMarginDepositRiskLevel } from "domain/synthetics/orders/marginDeposit";
import { PositionInfo } from "domain/synthetics/positions";
import { TokenData, TokensData, TokensRatio, convertToUsd, getIsEquivalentTokens } from "domain/synthetics/tokens";
import { formatMaxInstantAmount } from "domain/synthetics/usdgPools/usdcConversion";
import type { DirectDepositAccess } from "domain/synthetics/whitelists/utils";
import { TokenBalanceType } from "domain/tokens";
import { DUST_USD, isAddressZero } from "lib/legacy";
import {
  PRECISION,
  adjustForDecimals,
  expandDecimals,
  formatAmount,
  formatBalanceAmount,
  formatUsd,
  roundWithDecimals,
} from "lib/numbers";
import { getPageOutdatedError } from "lib/useHasOutdatedUi";
import { getNativeToken, getWrappedToken } from "sdk/configs/tokens";
import { MAX_TWAP_NUMBER_OF_PARTS, MIN_TWAP_NUMBER_OF_PARTS } from "sdk/configs/twap";
import { bigMath } from "sdk/utils/bigmath";
import {
  getIsMaxLeverageMarginReason,
  PositionMarginFailureReason,
  PositionMarginState,
} from "sdk/utils/trade/increaseMarginCheck";
import {
  ExternalSwapQuote,
  GmSwapFees,
  NextPositionValues,
  SwapPathStats,
  TradeFees,
  TriggerThresholdType,
  WithdrawalAmounts,
} from "sdk/utils/trade/types";

import { getIsLimitIncreasePriceInvalid } from "./common";
import { getIsPositionLiquidatableAtPrice } from "./warnings";
import { getWithdrawalPnlFactorExceeded, getWithdrawalPoolDecreaseAmounts } from "./withdrawal";
import { getMaxUsdBuyableAmountInMarketWithGm, getSellableInfoGlvInMarket, isGlvInfo } from "../../markets/glv";

export enum ValidationButtonTooltipName {
  maxLeverage = "maxLeverage",
  resultingPositionMaxLeverage = "resultingPositionMaxLeverage",
  remainingPositionMaxLeverage = "remainingPositionMaxLeverage",
  liqPriceGtMarkPrice = "liqPrice > markPrice",
  noSwapPath = "noSwapPath",
  minDeposit = "minDeposit",
  insufficientGmxPoolLiquidity = "insufficientGmxPoolLiquidity",
  marginDepositAutoCancelLimit = "marginDepositAutoCancelLimit",
  marginDepositInsufficient = "marginDepositInsufficient",
}

export enum ValidationBannerErrorName {
  insufficientNativeTokenBalance = "insufficientNativeTokenBalance",
  insufficientNativeTokenForApproval = "insufficientNativeTokenForApproval",
  insufficientWalletGasTokenBalance = "insufficientWalletGasTokenBalance",
  insufficientWalletGasAndNativeTokenBalance = "insufficientWalletGasAndNativeTokenBalance",
  insufficientGmxAccountCurrentGasTokenBalance = "insufficientGmxAccountCurrentGasTokenBalance",
  insufficientGmxAccountWntBalance = "insufficientGmxAccountWntBalance",
  insufficientSourceChainNativeTokenBalance = "insufficientSourceChainNativeTokenBalance",
  poolAtCapacity = "poolAtCapacity",
}

export function getInsufficientFeeButtonMessage({
  tokenSymbol,
  feeSource,
}: {
  tokenSymbol: string;
  feeSource: NetworkFeeSource;
}): string {
  switch (feeSource.balanceType) {
    case TokenBalanceType.Wallet:
      return t`Insufficient ${tokenSymbol} in wallet`;
    case TokenBalanceType.GmxAccount:
      return t`Insufficient ${tokenSymbol} in GMX Account`;
    case TokenBalanceType.SourceChain: {
      const chainName = getChainName(feeSource.chainId);
      return t`Insufficient ${tokenSymbol} on ${chainName}`;
    }
  }
}

function getInsufficientWalletGasAndNativeTokenButtonMessage({
  chainId,
  gasTokenSymbol,
}: {
  chainId: number;
  gasTokenSymbol: string;
}): string {
  const nativeTokenSymbol = getNativeToken(chainId).symbol;
  return t`Insufficient ${gasTokenSymbol} or ${nativeTokenSymbol} in wallet`;
}

export function getInsufficientNetworkFeeError({
  chainId,
  tokenSymbol,
  isGmxAccount,
  canFallBackToClassic,
}: {
  chainId: number;
  tokenSymbol: string;
  isGmxAccount: boolean;
  canFallBackToClassic: boolean;
}): { buttonErrorMessage: string; bannerErrorName: ValidationBannerErrorName } {
  if (isGmxAccount) {
    return {
      buttonErrorMessage: getInsufficientFeeButtonMessage({ tokenSymbol, feeSource: GMX_ACCOUNT_NETWORK_FEE_SOURCE }),
      bannerErrorName: ValidationBannerErrorName.insufficientGmxAccountCurrentGasTokenBalance,
    };
  }

  if (!canFallBackToClassic) {
    return {
      buttonErrorMessage: getInsufficientFeeButtonMessage({ tokenSymbol, feeSource: WALLET_NETWORK_FEE_SOURCE }),
      bannerErrorName: ValidationBannerErrorName.insufficientWalletGasTokenBalance,
    };
  }

  return {
    buttonErrorMessage: getInsufficientWalletGasAndNativeTokenButtonMessage({ chainId, gasTokenSymbol: tokenSymbol }),
    bannerErrorName: ValidationBannerErrorName.insufficientWalletGasAndNativeTokenBalance,
  };
}

export type ValidationResult =
  | {
      buttonErrorMessage?: undefined;
      buttonTooltipName?: undefined;
      buttonTooltipMessage?: undefined;
      bannerErrorName?: undefined;
    }
  | {
      buttonErrorMessage: string;
      buttonTooltipName?: ValidationButtonTooltipName | undefined;
      buttonTooltipMessage?: string | ReactNode | undefined;
      bannerErrorName?: ValidationBannerErrorName | undefined;
    };

export function getCommonError(p: { chainId: number; isConnected: boolean; hasOutdatedUi: boolean }): ValidationResult {
  const { chainId, isConnected, hasOutdatedUi } = p;

  if (isChainDisabled(chainId as ContractsChainId)) {
    return { buttonErrorMessage: t`App disabled, pending ${getChainName(chainId as AnyChainId)} upgrade` };
  }

  if (hasOutdatedUi) {
    return { buttonErrorMessage: getPageOutdatedError() };
  }

  if (!isConnected) {
    return { buttonErrorMessage: t`Connect wallet` };
  }

  return {};
}

export function getExpressError(p: {
  expressParams: ExpressTxnParams | undefined;
  tokensData: TokensData | undefined;
  // when false, a short wallet gas token is an error instead of a quiet Classic transaction paid in the native token
  canFallBackToClassic?: boolean;
}): ValidationResult {
  const { expressParams, tokensData, canFallBackToClassic = true } = p;

  if (!expressParams) {
    return {};
  }

  const { isGmxAccount } = expressParams;
  const isNetworkFeeError =
    expressParams.gasPaymentValidations.isOutGasTokenBalance &&
    (isGmxAccount || !canFallBackToClassic || !getCanWalletPayClassic({ expressParams, tokensData }));

  if (!isNetworkFeeError) {
    return {};
  }

  return getInsufficientNetworkFeeError({
    chainId: expressParams.chainId,
    tokenSymbol: expressParams.gasPaymentParams.gasPaymentToken.symbol,
    isGmxAccount,
    canFallBackToClassic,
  });
}

export function getSwapError(p: {
  chainId: number;
  fromToken: TokenData | undefined;
  toToken: TokenData | undefined;
  fromTokenAmount: bigint | undefined;
  fromUsd: bigint | undefined;
  toTokenAmount: bigint | undefined;
  toUsd: bigint | undefined;
  isLimit: boolean;
  triggerRatio: TokensRatio | undefined;
  markRatio: TokensRatio | undefined;
  fees: TradeFees | undefined;
  swapPathStats: SwapPathStats | undefined;
  externalSwapQuote: ExternalSwapQuote | undefined;
  isExternalSwapLoading: boolean;
  isWrapOrUnwrap: boolean;
  isFromTokenGmxAccount: boolean;
  swapLiquidity: bigint | undefined;
  isTwap: boolean;
  numberOfParts: number;
}): ValidationResult {
  const {
    fromToken,
    toToken,
    fromTokenAmount,
    fromUsd,
    toUsd,
    isLimit,
    triggerRatio,
    markRatio,
    fees,
    isWrapOrUnwrap,
    isFromTokenGmxAccount,
    swapLiquidity,
    swapPathStats,
    externalSwapQuote,
    isExternalSwapLoading,
    isTwap,
    numberOfParts,
  } = p;

  if (!fromToken || !toToken) {
    return { buttonErrorMessage: t`Select a token` };
  }

  if (fromToken.address === toToken.address) {
    return { buttonErrorMessage: t`Select different tokens` };
  }

  if (isFromTokenGmxAccount && (fromToken.isNative || toToken.isNative)) {
    const wrappedToken = getWrappedToken(p.chainId);
    const nativeToken = fromToken.isNative ? fromToken : toToken;

    return {
      buttonErrorMessage: t`GMX Account swaps cannot use native ${nativeToken.symbol}. Select ${wrappedToken.symbol} or withdraw to wallet first.`,
    };
  }

  if (fromTokenAmount === undefined || fromUsd === undefined || fromTokenAmount <= 0 || fromUsd <= 0) {
    return { buttonErrorMessage: t`Enter an amount` };
  }

  if (isLimit && (triggerRatio?.ratio === undefined || triggerRatio.ratio < 0)) {
    return { buttonErrorMessage: t`Enter a price` };
  }

  if (
    (!isLimit || isTwap) &&
    !isWrapOrUnwrap &&
    !externalSwapQuote &&
    !isExternalSwapLoading &&
    (toUsd === undefined || swapLiquidity === undefined || swapLiquidity < toUsd)
  ) {
    return {
      buttonErrorMessage: t`Insufficient GMX pool liquidity`,
      buttonTooltipName: ValidationButtonTooltipName.insufficientGmxPoolLiquidity,
    };
  }

  if (fromTokenAmount > (fromToken.balance ?? 0n)) {
    return { buttonErrorMessage: t`Insufficient ${fromToken?.symbol} balance` };
  }

  if (isWrapOrUnwrap) {
    return {};
  }

  const noInternalSwap =
    !swapPathStats?.swapPath || ((!isLimit || isTwap) && swapPathStats.swapSteps.some((step) => step.isOutLiquidity));

  const noExternalSwap = !externalSwapQuote;

  if (noInternalSwap && noExternalSwap) {
    return { buttonErrorMessage: t`No swap path found`, buttonTooltipName: ValidationButtonTooltipName.noSwapPath };
  }

  if (
    !fees?.payTotalFees ||
    (fees?.payTotalFees && fees.payTotalFees.deltaUsd < 0 && bigMath.abs(fees.payTotalFees.deltaUsd) > (fromUsd ?? 0))
  ) {
    return { buttonErrorMessage: t`Fees exceed pay amount` };
  }

  if (isLimit && triggerRatio) {
    const isRatioInverted = [fromToken.wrappedAddress, fromToken.address].includes(triggerRatio.largestToken.address);

    if (
      triggerRatio &&
      !isRatioInverted &&
      (markRatio?.ratio === undefined ? undefined : markRatio.ratio < triggerRatio.ratio)
    ) {
      return { buttonErrorMessage: t`Set limit price below mark price` };
    }

    if (
      triggerRatio &&
      isRatioInverted &&
      (markRatio?.ratio === undefined ? undefined : markRatio.ratio > triggerRatio.ratio)
    ) {
      return { buttonErrorMessage: t`Set limit price above mark price` };
    }
  }

  if (isTwap && numberOfParts < MIN_TWAP_NUMBER_OF_PARTS) {
    return { buttonErrorMessage: t`Min TWAP parts: ${MIN_TWAP_NUMBER_OF_PARTS}` };
  }

  if (isTwap && numberOfParts > MAX_TWAP_NUMBER_OF_PARTS) {
    return { buttonErrorMessage: t`Max TWAP parts: ${MAX_TWAP_NUMBER_OF_PARTS}` };
  }

  return {};
}

export function getIncreaseError(p: {
  marketInfo: MarketInfo | undefined;
  indexToken: TokenData | undefined;
  initialCollateralToken: TokenData | undefined;
  initialCollateralAmount: bigint | undefined;
  additionalCollateralBalance?: bigint;
  initialCollateralUsd: bigint | undefined;
  targetCollateralToken: TokenData | undefined;
  collateralUsd: bigint | undefined;
  sizeDeltaUsd: bigint | undefined;
  nextPositionValues: NextPositionValues | undefined;
  existingPosition: PositionInfo | undefined;
  fees: TradeFees | undefined;
  markPrice: bigint | undefined;
  triggerPrice: bigint | undefined;
  externalSwapQuote: ExternalSwapQuote | undefined;
  isExternalSwapLoading: boolean;
  swapPathStats: SwapPathStats | undefined;
  collateralLiquidity: bigint | undefined;
  longLiquidity: bigint | undefined;
  shortLiquidity: bigint | undefined;
  minCollateralUsd: bigint | undefined;
  isLong: boolean;
  isLimit: boolean;
  isTwap: boolean;
  nextLeverageWithoutPnl: bigint | undefined;
  thresholdType: TriggerThresholdType | undefined;
  numberOfParts: number;
  minPositionSizeUsd: bigint | undefined;
  chainId: number;
  resultingPositionMarginState: PositionMarginState | undefined;
  isResultingPositionCheckBlocking: boolean;
  /** set when a USDC margin on a USDG pool is too large to convert instantly */
  instantConversionLimit?: bigint;
}): ValidationResult {
  const {
    marketInfo,
    indexToken,
    initialCollateralToken,
    initialCollateralAmount,
    initialCollateralUsd,
    targetCollateralToken,
    collateralUsd,
    sizeDeltaUsd,
    existingPosition,
    fees,
    swapPathStats,
    externalSwapQuote,
    isExternalSwapLoading,
    collateralLiquidity,
    longLiquidity,
    shortLiquidity,
    isLong,
    markPrice,
    triggerPrice,
    thresholdType,
    isLimit,
    nextPositionValues,
    nextLeverageWithoutPnl,
    isTwap,
    numberOfParts,
    minPositionSizeUsd,
    resultingPositionMarginState,
    isResultingPositionCheckBlocking,
  } = p;

  if (!marketInfo || !indexToken) {
    return { buttonErrorMessage: t`Select a market` };
  }

  if (!initialCollateralToken) {
    return { buttonErrorMessage: t`Select a pay token` };
  }

  if (!targetCollateralToken) {
    return { buttonErrorMessage: t`Select a collateral` };
  }

  // Solana quotes are unavailable for invalid limits; explain the price before checking quote-dependent amounts.
  if (
    marketInfo.tradeMath === "gmsol" &&
    isLimit &&
    getIsLimitIncreasePriceInvalid({ isLong, triggerPrice, markPrice })
  ) {
    return { buttonErrorMessage: isLong ? t`Set limit price below mark price` : t`Set limit price above mark price` };
  }

  if (
    initialCollateralAmount === undefined ||
    initialCollateralUsd === undefined ||
    initialCollateralAmount <= 0 ||
    initialCollateralUsd <= 0 ||
    sizeDeltaUsd === undefined ||
    !fees?.payTotalFees
  ) {
    return { buttonErrorMessage: t`Enter an amount` };
  }

  if (initialCollateralAmount > (initialCollateralToken.balance ?? 0n) + (p.additionalCollateralBalance ?? 0n)) {
    return { buttonErrorMessage: t`Insufficient ${initialCollateralToken?.symbol} balance` };
  }

  const isNeedSwap = !getIsEquivalentTokens(initialCollateralToken, targetCollateralToken);
  const noInternalSwap = !swapPathStats?.swapPath?.length;
  const noExternalSwap = !externalSwapQuote;

  if (isNeedSwap) {
    if (p.instantConversionLimit !== undefined) {
      const maxInstantText = formatMaxInstantAmount(initialCollateralToken, p.instantConversionLimit);

      return {
        buttonErrorMessage:
          p.instantConversionLimit > 0n ? t`Max instant margin: ${maxInstantText}` : t`Too large to convert instantly`,
      };
    }

    if (noInternalSwap && noExternalSwap && !isExternalSwapLoading) {
      return { buttonErrorMessage: t`No swap path found`, buttonTooltipName: ValidationButtonTooltipName.noSwapPath };
    }

    if (!isLimit) {
      if (
        noExternalSwap &&
        !isExternalSwapLoading &&
        (collateralLiquidity === undefined || collateralLiquidity < (initialCollateralUsd ?? 0n))
      ) {
        return { buttonErrorMessage: t`Insufficient liquidity to swap collateral` };
      }
    }
  }

  if (
    !existingPosition &&
    fees.payTotalFees?.deltaUsd &&
    fees.payTotalFees?.deltaUsd < 0 &&
    bigMath.abs(fees?.payTotalFees?.deltaUsd) > (initialCollateralUsd ?? 0n)
  ) {
    return { buttonErrorMessage: t`Fees exceed amount` };
  }

  // Hardcoded for Odyssey
  const _minCollateralUsd = expandDecimals(2, USD_DECIMALS);

  const minTwapPartSize = _minCollateralUsd / 2n;
  const twapPartMarginShortfallUsd =
    isTwap &&
    isResultingPositionCheckBlocking &&
    resultingPositionMarginState?.reason === PositionMarginFailureReason.MinCollateral
      ? resultingPositionMarginState.minCollateralUsd - resultingPositionMarginState.remainingCollateralUsd
      : undefined;

  if (!existingPosition && isTwap && numberOfParts > 0 && collateralUsd !== undefined) {
    const actualMarginPerPart = collateralUsd / BigInt(numberOfParts);

    if (actualMarginPerPart < minTwapPartSize || twapPartMarginShortfallUsd !== undefined) {
      const usdCent = expandDecimals(1, USD_DECIMALS - 2);
      const minMarginPerPart =
        twapPartMarginShortfallUsd !== undefined ? actualMarginPerPart + twapPartMarginShortfallUsd : minTwapPartSize;

      return {
        buttonErrorMessage: t`Margin per part: ${formatUsd(actualMarginPerPart, { roundMode: "floor" })} (min ${formatUsd(roundUpMagnitudeDivision(minMarginPerPart, usdCent) * usdCent)})`,
      };
    }
  }

  if (
    !existingPosition &&
    (initialCollateralUsd === undefined
      ? undefined
      : roundWithDecimals(initialCollateralUsd, { displayDecimals: 2, decimals: USD_DECIMALS }) < _minCollateralUsd)
  ) {
    return { buttonErrorMessage: t`Min margin: ${formatUsd(_minCollateralUsd)}` };
  }

  const roundedNextCollateralUsd =
    nextPositionValues?.nextCollateralUsd === collateralUsd
      ? roundWithDecimals(initialCollateralUsd, { displayDecimals: 2, decimals: USD_DECIMALS })
      : nextPositionValues?.nextCollateralUsd;

  if (roundedNextCollateralUsd === undefined ? undefined : roundedNextCollateralUsd < _minCollateralUsd) {
    return { buttonErrorMessage: t`Min margin: ${formatUsd(_minCollateralUsd)}` };
  }

  if (sizeDeltaUsd <= 0) {
    return { buttonErrorMessage: t`Enter an amount` };
  }

  if (!isLimit) {
    if (isLong && (longLiquidity === undefined || longLiquidity < sizeDeltaUsd)) {
      return { buttonErrorMessage: t`Max ${indexToken.symbol} long exceeded` };
    }

    if (!isLong && (shortLiquidity === undefined || shortLiquidity < sizeDeltaUsd)) {
      return { buttonErrorMessage: t`Max ${indexToken.symbol} short exceeded` };
    }
  }

  if (isLimit) {
    if (markPrice === undefined) {
      return { buttonErrorMessage: t`Loading...` };
    }

    if (triggerPrice === undefined || triggerPrice < 0) {
      return { buttonErrorMessage: t`Enter a price` };
    }

    if (isLong && thresholdType === TriggerThresholdType.Below && markPrice < triggerPrice) {
      return { buttonErrorMessage: t`Set limit price below mark price` };
    }

    if (!isLong && thresholdType === TriggerThresholdType.Above && markPrice > triggerPrice) {
      return { buttonErrorMessage: t`Set limit price above mark price` };
    }

    if (isLong && thresholdType === TriggerThresholdType.Above && triggerPrice < markPrice) {
      return { buttonErrorMessage: t`Set stop price above mark price` };
    }

    if (!isLong && thresholdType === TriggerThresholdType.Below && triggerPrice > markPrice) {
      return { buttonErrorMessage: t`Set stop price below mark price` };
    }
  }

  const maxAllowedLeverage = getMaxAllowedLeverage({
    marketAddress: marketInfo?.marketTokenAddress,
    minCollateralFactor: marketInfo?.minCollateralFactor,
    minCollateralFactorForLiquidation: marketInfo?.minCollateralFactorForLiquidation,
    positionFeeFactorForBalanceWasNotImproved: marketInfo?.positionFeeFactorForBalanceWasNotImproved,
  });

  const isAggregateLeverageCheckNeeded = !isTwap || resultingPositionMarginState === undefined;

  if (isAggregateLeverageCheckNeeded && nextLeverageWithoutPnl !== undefined) {
    if (nextLeverageWithoutPnl > maxAllowedLeverage) {
      return { buttonErrorMessage: t`Max leverage: ${(maxAllowedLeverage / BASIS_POINTS_DIVISOR).toFixed(1)}x` };
    }

    if (getIsMaxLeverageExceeded(nextLeverageWithoutPnl, marketInfo, isLong, sizeDeltaUsd)) {
      return {
        buttonErrorMessage: t`Max leverage exceeded`,
        buttonTooltipName: ValidationButtonTooltipName.maxLeverage,
      };
    }
  }

  if (
    minPositionSizeUsd !== undefined &&
    nextPositionValues?.nextSizeUsd !== undefined &&
    nextPositionValues.nextSizeUsd < minPositionSizeUsd
  ) {
    return { buttonErrorMessage: t`Min position size: ${formatUsd(minPositionSizeUsd)}` };
  }

  if (
    isTwap &&
    !existingPosition &&
    numberOfParts > 0 &&
    minPositionSizeUsd !== undefined &&
    sizeDeltaUsd / BigInt(numberOfParts) < minPositionSizeUsd
  ) {
    return { buttonErrorMessage: t`Min size per part: ${formatUsd(minPositionSizeUsd)}` };
  }

  if (isResultingPositionCheckBlocking && getIsMaxLeverageMarginReason(resultingPositionMarginState?.reason)) {
    return {
      buttonErrorMessage: t`Max leverage exceeded`,
      buttonTooltipName: ValidationButtonTooltipName.resultingPositionMaxLeverage,
    };
  }

  if (
    (isResultingPositionCheckBlocking && resultingPositionMarginState?.isLiquidatable) ||
    (!isLimit &&
      isAggregateLeverageCheckNeeded &&
      getIsPositionLiquidatableAtPrice({ liqPrice: nextPositionValues?.nextLiqPrice, price: markPrice, isLong }))
  ) {
    return {
      buttonErrorMessage: t`Invalid liquidation price`,
      buttonTooltipName: ValidationButtonTooltipName.liqPriceGtMarkPrice,
    };
  }

  if (isTwap && numberOfParts < MIN_TWAP_NUMBER_OF_PARTS) {
    return { buttonErrorMessage: t`Min TWAP parts: ${MIN_TWAP_NUMBER_OF_PARTS}` };
  }

  if (isTwap && numberOfParts > MAX_TWAP_NUMBER_OF_PARTS) {
    return { buttonErrorMessage: t`Max TWAP parts: ${MAX_TWAP_NUMBER_OF_PARTS}` };
  }

  return {};
}

export function getIsMaxLeverageExceeded(
  nextLeverage: bigint,
  marketInfo: MarketInfo,
  isLong: boolean,
  sizeDeltaUsd: bigint
): boolean {
  const openInterest = getOpenInterestUsd(marketInfo, isLong);
  const minCollateralFactorMultiplier = isLong
    ? marketInfo.minCollateralFactorForOpenInterestLong
    : marketInfo.minCollateralFactorForOpenInterestShort;
  let minCollateralFactor = bigMath.mulDiv(openInterest + sizeDeltaUsd, minCollateralFactorMultiplier, PRECISION);
  const minCollateralFactorForMarket = marketInfo.minCollateralFactor;

  if (minCollateralFactorForMarket > minCollateralFactor) {
    minCollateralFactor = minCollateralFactorForMarket;
  }

  const maxLeverage = bigMath.mulDiv(PRECISION, BASIS_POINTS_DIVISOR_BIGINT, minCollateralFactor);

  if (nextLeverage > maxLeverage) {
    return true;
  }

  return false;
}

export function getDecreaseError(p: {
  marketInfo: MarketInfo | undefined;
  inputSizeUsd: bigint | undefined;
  sizeDeltaUsd: bigint | undefined;
  receiveToken: TokenData | undefined;
  isTrigger: boolean;
  triggerPrice: bigint | undefined;
  markPrice: bigint | undefined;
  existingPosition: PositionInfo | undefined;
  nextPositionValues: NextPositionValues | undefined;
  nextLeverage: bigint | undefined;
  isLong: boolean;
  isContractAccount: boolean;
  minCollateralUsd: bigint | undefined;
  isNotEnoughReceiveTokenLiquidity: boolean;
  triggerThresholdType: TriggerThresholdType | undefined;
  minPositionSizeUsd: bigint | undefined;
  isTwap: boolean;
  numberOfParts: number;
  remainingPositionMarginState: PositionMarginState | undefined;
  shouldValidateLeftoverCollateral: boolean;
  isInsufficientCollateralForCosts: boolean;
}): ValidationResult {
  const {
    marketInfo,
    sizeDeltaUsd,
    inputSizeUsd,
    isTrigger,
    triggerPrice,
    markPrice,
    existingPosition,
    isContractAccount,
    receiveToken,
    nextPositionValues,
    nextLeverage,
    isLong,
    minCollateralUsd,
    isNotEnoughReceiveTokenLiquidity,
    triggerThresholdType,
    isTwap,
    numberOfParts,
    remainingPositionMarginState,
    shouldValidateLeftoverCollateral,
    isInsufficientCollateralForCosts,
  } = p;

  if (isContractAccount && isAddressZero(receiveToken?.address)) {
    return {
      buttonErrorMessage: t`${receiveToken?.symbol} cannot be sent to smart contract addresses. Select another token`,
    };
  }

  if (!marketInfo) {
    return { buttonErrorMessage: t`Select a market` };
  }

  if (sizeDeltaUsd === undefined || sizeDeltaUsd <= 0) {
    return { buttonErrorMessage: t`Enter an amount` };
  }

  if (isTrigger) {
    if (triggerPrice === undefined || triggerPrice <= 0) {
      return { buttonErrorMessage: t`Enter a trigger price` };
    }

    if (existingPosition?.liquidationPrice && existingPosition.liquidationPrice !== maxUint256) {
      if (isLong && triggerPrice <= existingPosition.liquidationPrice) {
        return { buttonErrorMessage: t`Set trigger price above liquidation price` };
      }

      if (!isLong && triggerPrice >= existingPosition.liquidationPrice) {
        return { buttonErrorMessage: t`Set trigger price below liquidation price` };
      }
    }

    if (triggerThresholdType === TriggerThresholdType.Above && triggerPrice < (markPrice ?? 0n)) {
      return { buttonErrorMessage: t`Set trigger price above mark price` };
    }

    if (triggerThresholdType === TriggerThresholdType.Below && triggerPrice > (markPrice ?? 0n)) {
      return { buttonErrorMessage: t`Set trigger price below mark price` };
    }
  }

  const maxAllowedLeverage = getMaxAllowedLeverage({
    marketAddress: marketInfo?.marketTokenAddress,
    minCollateralFactor: marketInfo?.minCollateralFactor,
    minCollateralFactorForLiquidation: marketInfo?.minCollateralFactorForLiquidation,
    positionFeeFactorForBalanceWasNotImproved: marketInfo?.positionFeeFactorForBalanceWasNotImproved,
  });

  if (nextLeverage !== undefined && nextLeverage > maxAllowedLeverage) {
    return { buttonErrorMessage: t`Max leverage: ${(maxAllowedLeverage / BASIS_POINTS_DIVISOR).toFixed(1)}x` };
  }

  if (existingPosition) {
    if (!isTrigger && (inputSizeUsd === undefined ? undefined : inputSizeUsd > existingPosition.sizeInUsd)) {
      return { buttonErrorMessage: t`Max close amount exceeded` };
    }

    if (
      shouldValidateLeftoverCollateral &&
      existingPosition.sizeInUsd - sizeDeltaUsd > DUST_USD &&
      (nextPositionValues?.nextCollateralUsd === undefined
        ? undefined
        : nextPositionValues.nextCollateralUsd < (minCollateralUsd ?? 0n))
    ) {
      return {
        buttonErrorMessage: t`Leftover margin below ${formatAmount(minCollateralUsd, USD_DECIMALS, 2)} USD`,
      };
    }

    if (isInsufficientCollateralForCosts && existingPosition.sizeInUsd - sizeDeltaUsd > DUST_USD) {
      return { buttonErrorMessage: t`Insufficient collateral to cover order costs` };
    }
  }

  if (remainingPositionMarginState?.isLiquidatable) {
    return {
      buttonErrorMessage: t`Max leverage exceeded`,
      buttonTooltipName: ValidationButtonTooltipName.remainingPositionMaxLeverage,
      buttonTooltipMessage: t`The remaining position would exceed the maximum allowed leverage. Close a larger part, close the position fully, or add margin first.`,
    };
  }

  if (isNotEnoughReceiveTokenLiquidity) {
    return { buttonErrorMessage: t`Insufficient receive token liquidity` };
  }

  if (isTwap && numberOfParts < MIN_TWAP_NUMBER_OF_PARTS) {
    return { buttonErrorMessage: t`Min TWAP parts: ${MIN_TWAP_NUMBER_OF_PARTS}` };
  }

  if (isTwap && numberOfParts > MAX_TWAP_NUMBER_OF_PARTS) {
    return { buttonErrorMessage: t`Max TWAP parts: ${MAX_TWAP_NUMBER_OF_PARTS}` };
  }

  return {};
}

function getCollateralDeltaAmountError(p: {
  collateralDeltaAmount: bigint | undefined;
  collateralDeltaUsd: bigint | undefined;
  isDeposit: boolean;
  depositToken: TokenData | undefined;
  depositAmount: bigint | undefined;
  minDepositUsd: bigint | undefined;
  /** The number in the button; `minDepositUsd` if undefined */
  shownMinDepositUsd: bigint | undefined;
}): ValidationResult {
  const { collateralDeltaAmount, collateralDeltaUsd, isDeposit, depositToken, depositAmount, minDepositUsd } = p;

  if (
    collateralDeltaAmount === undefined ||
    collateralDeltaUsd === undefined ||
    collateralDeltaAmount == 0n ||
    collateralDeltaUsd == 0n
  ) {
    return { buttonErrorMessage: t`Enter an amount` };
  }

  if (isDeposit && depositToken && depositAmount !== undefined && depositAmount > (depositToken.balance ?? 0)) {
    return { buttonErrorMessage: t`Insufficient ${depositToken.symbol} balance` };
  }

  if (isDeposit && minDepositUsd !== undefined && minDepositUsd > 0 && collateralDeltaUsd < minDepositUsd) {
    return {
      buttonErrorMessage: t`Min deposit: ${formatUsd(p.shownMinDepositUsd ?? minDepositUsd)}`,
      buttonTooltipName: ValidationButtonTooltipName.minDeposit,
    };
  }

  return {};
}

export function getEditCollateralError(p: {
  collateralDeltaAmount: bigint | undefined;
  collateralDeltaUsd: bigint | undefined;
  nextLiqPrice: bigint | undefined;
  nextLeverage: bigint | undefined;
  position: PositionInfo | undefined;
  isDeposit: boolean;
  depositToken: TokenData | undefined;
  depositAmount: bigint | undefined;
  minDepositUsd: bigint | undefined;
  shownMinDepositUsd: bigint | undefined;
  marketInfo: MarketInfo | undefined;
  maxWithdrawAmount: bigint | undefined;
  isDepositSwapUnfillable?: boolean;
  isDepositSwapPathMissing?: boolean;
}): ValidationResult {
  const {
    collateralDeltaAmount,
    collateralDeltaUsd,
    nextLeverage,
    nextLiqPrice,
    position,
    isDeposit,
    depositToken,
    depositAmount,
    minDepositUsd,
    marketInfo,
    maxWithdrawAmount,
    isDepositSwapUnfillable,
    isDepositSwapPathMissing,
  } = p;

  const minCollateralFactor = marketInfo?.minCollateralFactor;

  if (!isDeposit && maxWithdrawAmount === 0n) {
    return { buttonErrorMessage: t`Withdrawal unavailable` };
  }

  const amountError = getCollateralDeltaAmountError({
    collateralDeltaAmount,
    collateralDeltaUsd,
    isDeposit,
    depositToken,
    depositAmount,
    minDepositUsd,
    shownMinDepositUsd: p.shownMinDepositUsd,
  });

  if (collateralDeltaAmount === undefined || collateralDeltaUsd === undefined || amountError.buttonErrorMessage) {
    return amountError;
  }

  if (isDeposit && isDepositSwapUnfillable) {
    return { buttonErrorMessage: t`Too large to convert instantly` };
  }

  if (isDeposit && isDepositSwapPathMissing) {
    return { buttonErrorMessage: t`No swap path found` };
  }

  // minDepositUsd already is the contract's whole rule here, a leverage limit would block deposits it accepts
  if (isDeposit && marketInfo?.tradeMath !== "gmsol") {
    return {};
  }

  if (!isDeposit && maxWithdrawAmount !== undefined && collateralDeltaAmount > maxWithdrawAmount) {
    return {
      buttonErrorMessage: t`Max leverage exceeded`,
      buttonTooltipName: ValidationButtonTooltipName.maxLeverage,
    };
  }

  if (nextLiqPrice !== undefined && position?.markPrice !== undefined) {
    if (position?.isLong && nextLiqPrice < maxUint256 && position?.markPrice < nextLiqPrice) {
      return {
        buttonErrorMessage: t`Invalid liquidation price`,
        buttonTooltipName: ValidationButtonTooltipName.liqPriceGtMarkPrice,
      };
    }

    if (!position.isLong && position.markPrice > nextLiqPrice) {
      return {
        buttonErrorMessage: t`Invalid liquidation price`,
        buttonTooltipName: ValidationButtonTooltipName.liqPriceGtMarkPrice,
      };
    }
  }

  const maxAllowedLeverage = isDeposit
    ? getMaxLeverageByMinCollateralFactor(minCollateralFactor, marketInfo?.marketTokenAddress)
    : getMaxAllowedLeverage({
        marketAddress: marketInfo?.marketTokenAddress,
        minCollateralFactor: marketInfo?.minCollateralFactor,
        minCollateralFactorForLiquidation: marketInfo?.minCollateralFactorForLiquidation,
        positionFeeFactorForBalanceWasNotImproved: marketInfo?.positionFeeFactorForBalanceWasNotImproved,
      });

  if (nextLeverage !== undefined && nextLeverage > maxAllowedLeverage) {
    return { buttonErrorMessage: t`Max leverage: ${(maxAllowedLeverage / BASIS_POINTS_DIVISOR).toFixed(1)}x` };
  }

  return {};
}

/**
 * The contract refuses an increase when leverage is above the opening max with or without pnl, so both count here,
 * whichever one the leverage setting shows. Undefined leverage means no margin is left to divide by.
 */
export function getDepositLeverageWarning(p: {
  minCollateralFactor: bigint;
  nextLeverageWithPnl: bigint | undefined;
  nextLeverageWithoutPnl: bigint | undefined;
}): string | undefined {
  const { minCollateralFactor, nextLeverageWithPnl, nextLeverageWithoutPnl } = p;

  if (minCollateralFactor === 0n) {
    return undefined;
  }

  const openingMaxLeverage = bigMath.mulDiv(PRECISION, BASIS_POINTS_DIVISOR_BIGINT, minCollateralFactor);
  const isAboveMax = [nextLeverageWithPnl, nextLeverageWithoutPnl].some(
    (leverage) => leverage === undefined || leverage > openingMaxLeverage
  );

  if (!isAboveMax) {
    return undefined;
  }

  // rounded down to 0.1x, so the text never names more than the position's own leverage
  const maxLeverage = Number(openingMaxLeverage / 1000n) / 10;

  return t`Leverage stays above ${maxLeverage}x after this deposit. You can't increase this position until it's lower.`;
}

export function getMarginDepositAutoCancelLimitMessage() {
  return t`Auto-cancel order limit reached for this position. Cancel an existing order to create another margin deposit.`;
}

export function getMarginDepositBeyondLiqPriceMessage() {
  return t`This trigger is at or beyond the estimated liquidation price. The margin deposit will be attempted before liquidation when eligible, but execution is not guaranteed.`;
}

/** Blocking "At price" checks; `bannerErrorName` carries the full copy, `buttonErrorMessage` the short CTA text. */
export function getConditionalDepositError(p: {
  collateralDeltaAmount: bigint | undefined;
  collateralDeltaUsd: bigint | undefined;
  depositToken: TokenData | undefined;
  depositAmount: bigint | undefined;
  minDepositUsd: bigint | undefined;
  isLong: boolean;
  markPrice: bigint | undefined;
  triggerPrice: bigint | undefined;
  currentLiqPrice: bigint | undefined;
  nextLiqPrice: bigint | undefined;
  isAutoCancelLimitReached: boolean;
}): ValidationResult {
  const {
    collateralDeltaAmount,
    collateralDeltaUsd,
    depositToken,
    depositAmount,
    minDepositUsd,
    isLong,
    markPrice,
    triggerPrice,
    currentLiqPrice,
    nextLiqPrice,
    isAutoCancelLimitReached,
  } = p;

  const amountError = getCollateralDeltaAmountError({
    collateralDeltaAmount,
    collateralDeltaUsd,
    isDeposit: true,
    depositToken,
    depositAmount,
    minDepositUsd,
    shownMinDepositUsd: undefined,
  });

  if (amountError.buttonErrorMessage) {
    return amountError;
  }

  if (triggerPrice === undefined || triggerPrice <= 0n) {
    return { buttonErrorMessage: t`Enter a price` };
  }

  if (markPrice !== undefined) {
    if (isLong && triggerPrice >= markPrice) {
      return { buttonErrorMessage: t`Set trigger price below mark price` };
    }

    if (!isLong && triggerPrice <= markPrice) {
      return { buttonErrorMessage: t`Set trigger price above mark price` };
    }
  }

  if (isAutoCancelLimitReached) {
    return {
      buttonErrorMessage: t`Auto-cancel order limit reached`,
      buttonTooltipName: ValidationButtonTooltipName.marginDepositAutoCancelLimit,
    };
  }

  if (getMarginDepositRiskLevel({ isLong, triggerPrice, currentLiqPrice, nextLiqPrice }) === "insufficient") {
    return {
      buttonErrorMessage: t`Insufficient deposit at trigger price`,
      buttonTooltipName: ValidationButtonTooltipName.marginDepositInsufficient,
    };
  }

  return {};
}

/** Non-blocking counterpart of {@link getConditionalDepositError}. */
export function getConditionalDepositWarning(p: {
  isLong: boolean;
  triggerPrice: bigint | undefined;
  currentLiqPrice: bigint | undefined;
  nextLiqPrice: bigint | undefined;
}): string | undefined {
  if (getMarginDepositRiskLevel(p) === "beyondCurrentLiq") {
    return getMarginDepositBeyondLiqPriceMessage();
  }

  return undefined;
}

function getTokenBalanceByPaySource(
  token: TokenData | undefined,
  paySource: GmPaySource,
  chainId: ContractsChainId,
  srcChainId: SourceChainId | undefined
): bigint {
  if (!token) {
    return 0n;
  }

  if (paySource === "settlementChain") {
    return token.walletBalance ?? 0n;
  }

  if (paySource === "sourceChain") {
    // adjust for decimals
    const mappedTokenId = getMappedTokenId(chainId as SettlementChainId, token.address, srcChainId as SourceChainId);
    if (!mappedTokenId) {
      return 0n;
    }

    if (token.sourceChainBalance === undefined) {
      return 0n;
    }

    return adjustForDecimals(token.sourceChainBalance, mappedTokenId.decimals, token.decimals) ?? 0n;
  }

  if (paySource === "gmxAccount") {
    return token.gmxAccountBalance ?? 0n;
  }

  return 0n;
}

export function getGmSwapError(p: {
  allowGmDepositForTesting?: boolean;
  isDeposit: boolean;
  marketInfo: MarketInfo | undefined;
  marketToken: TokenData | undefined;
  payLongToken: TokenData | undefined;
  payShortToken: TokenData | undefined;
  glvToken: TokenData | undefined;
  glvTokenAmount: bigint | undefined;
  glvTokenUsd: bigint | undefined;
  longTokenAmount: bigint | undefined;
  shortTokenAmount: bigint | undefined;
  initialShortTokenAmount: bigint | undefined;
  longTokenUsd: bigint | undefined;
  shortTokenUsd: bigint | undefined;
  marketTokenAmount: bigint | undefined;
  marketTokenUsd: bigint | undefined;
  longTokenLiquidityUsd: bigint | undefined;
  shortTokenLiquidityUsd: bigint | undefined;
  fees: GmSwapFees | undefined;
  priceImpactUsd: bigint | undefined;
  glvInfo?: GlvInfo;
  marketTokensData?: TokensData;
  isMarketTokenDeposit?: boolean;
  paySource: GmPaySource;
  isPair: boolean;
  chainId: ContractsChainId;
  srcChainId?: SourceChainId | undefined;
  directDepositAccess?: DirectDepositAccess;
  /** Receive amount typed in when the deposit or the Single sell is quoted from Receive */
  typedReceiveAmount?: bigint;
  withdrawalReceiveToken?: TokenData;
  withdrawalAmounts?: WithdrawalAmounts;
  swapFeeReceiverFactor?: bigint;
}): ValidationResult {
  const {
    isDeposit,
    marketInfo,
    marketToken,
    payLongToken,
    payShortToken,
    glvToken,
    glvTokenAmount,
    longTokenAmount,
    shortTokenAmount,
    initialShortTokenAmount,
    longTokenUsd,
    shortTokenUsd,
    marketTokenAmount,
    marketTokenUsd,
    longTokenLiquidityUsd,
    shortTokenLiquidityUsd,
    fees,
    priceImpactUsd,
    glvInfo,
    marketTokensData,
    isMarketTokenDeposit,
    paySource,
    isPair,
    chainId,
    srcChainId,
    directDepositAccess,
    typedReceiveAmount,
    withdrawalReceiveToken,
    withdrawalAmounts,
    swapFeeReceiverFactor,
  } = p;

  if (!marketInfo || !marketToken || (glvInfo && !glvToken)) {
    return { buttonErrorMessage: t`Loading...` };
  }

  if (isDeposit && !p.allowGmDepositForTesting && isDepositDisabledMarket(chainId, marketInfo.marketTokenAddress)) {
    return { buttonErrorMessage: t`Buying GM unavailable` };
  }

  if (isDeposit && directDepositAccess === "loading") {
    return { buttonErrorMessage: t`Loading...` };
  }

  if (isDeposit && directDepositAccess === "denied") {
    return { buttonErrorMessage: t`Whitelist only` };
  }

  const glvTooltipMessage = glvInfo
    ? t`GM: ${marketInfo.name} buyable cap reached in ${getGlvDisplayName(glvInfo)} [${getMarketPoolName(glvInfo)}]. Choose a different pool, reduce size, or pick a different token composition.`
    : undefined;

  if (isPair && isDeposit && paySource === "sourceChain") {
    return { buttonErrorMessage: t`Source chain supports single token only` };
  }

  if (isDeposit) {
    if (priceImpactUsd !== undefined && priceImpactUsd > 0) {
      const { impactAmount } = applySwapImpactWithCap(marketInfo, priceImpactUsd);
      const newPoolAmount = applyDeltaToPoolAmount(marketInfo, impactAmount);

      if (!getIsValidPoolAmount(marketInfo, newPoolAmount)) {
        return {
          buttonErrorMessage: t`Maximum pool capacity reached`,
          buttonTooltipMessage: glvTooltipMessage,
          bannerErrorName: ValidationBannerErrorName.poolAtCapacity,
        };
      }
    }

    if (!getIsValidPoolUsdForDeposit(marketInfo)) {
      return {
        buttonErrorMessage: t`Maximum pool capacity reached`,
        buttonTooltipMessage: glvTooltipMessage,
        bannerErrorName: ValidationBannerErrorName.poolAtCapacity,
      };
    }

    const totalCollateralUsd = (longTokenUsd ?? 0n) + (shortTokenUsd ?? 0n);

    let adjustedLongTokenAmount = longTokenAmount;
    let adjustedShortTokenAmount = shortTokenAmount;

    if (marketInfo.isSameCollaterals) {
      const combinedAmount = (longTokenAmount ?? 0n) + (shortTokenAmount ?? 0n);

      adjustedLongTokenAmount = combinedAmount / 2n;
      adjustedShortTokenAmount = combinedAmount - adjustedLongTokenAmount;
    }

    if (
      (fees?.totalFees?.deltaUsd === undefined ? undefined : fees?.totalFees?.deltaUsd < 0) &&
      bigMath.abs(fees?.totalFees?.deltaUsd ?? 0n) > totalCollateralUsd
    ) {
      return { buttonErrorMessage: t`Fees exceed pay amount` };
    }

    if (glvInfo) {
      const glvMarket = marketToken && glvInfo.markets.find(({ address }) => address === marketToken.address);

      if (glvMarket) {
        const maxBuyableUsdInGm = getMaxUsdBuyableAmountInMarketWithGm(glvMarket, glvInfo, marketInfo, marketToken);
        if (marketTokenUsd !== undefined && maxBuyableUsdInGm < marketTokenUsd) {
          return { buttonErrorMessage: t`Max pool amount reached`, buttonTooltipMessage: glvTooltipMessage };
        }
      }

      const mintableInfo = getMintableMarketTokens(marketInfo, marketToken);
      const maxLongExceeded =
        adjustedLongTokenAmount !== undefined && adjustedLongTokenAmount > mintableInfo.longDepositCapacityAmount;
      const maxShortExceeded =
        adjustedShortTokenAmount !== undefined && adjustedShortTokenAmount > mintableInfo.shortDepositCapacityAmount;

      if (maxLongExceeded) {
        return {
          buttonErrorMessage: t`Max ${marketInfo.longToken.symbol} amount exceeded`,
          buttonTooltipMessage: glvTooltipMessage,
        };
      }

      if (maxShortExceeded) {
        return {
          buttonErrorMessage: t`Max ${marketInfo.shortToken.symbol} amount exceeded`,
          buttonTooltipMessage: glvTooltipMessage,
        };
      }
    } else {
      const mintableInfo = getMintableMarketTokens(marketInfo, marketToken);
      if (adjustedLongTokenAmount !== undefined && adjustedLongTokenAmount > mintableInfo.longDepositCapacityAmount) {
        return { buttonErrorMessage: t`Max ${marketInfo.longToken.symbol} amount exceeded` };
      }

      if (
        adjustedShortTokenAmount !== undefined &&
        adjustedShortTokenAmount > mintableInfo.shortDepositCapacityAmount
      ) {
        return { buttonErrorMessage: t`Max ${marketInfo.shortToken.symbol} amount exceeded` };
      }
    }
  } else if (
    (fees?.totalFees?.deltaUsd ?? 0n) < 0 &&
    bigMath.abs(fees?.totalFees?.deltaUsd ?? 0n) > (marketTokenUsd ?? 0n)
  ) {
    return { buttonErrorMessage: t`Fees exceed pay amount` };
  }

  if ((longTokenAmount ?? 0n) < 0 || (shortTokenAmount ?? 0n) < 0 || (marketTokenAmount ?? 0n) < 0) {
    return { buttonErrorMessage: t`Enter a valid amount` };
  }

  if (
    marketTokenAmount === undefined ||
    marketTokenAmount < 0 ||
    (marketTokenAmount === 0n && longTokenAmount === 0n && shortTokenAmount === 0n)
  ) {
    return { buttonErrorMessage: t`Enter an amount` };
  }

  const withdrawalLiquidityError = isDeposit
    ? undefined
    : getWithdrawalLiquidityError({
        marketInfo,
        marketToken,
        glvInfo,
        glvTokenAmount,
        marketTokenUsd,
        longTokenUsd,
        shortTokenUsd,
        longTokenLiquidityUsd,
        shortTokenLiquidityUsd,
        withdrawalReceiveToken,
        withdrawalAmounts,
        swapFeeReceiverFactor,
      });

  if (typedReceiveAmount !== undefined) {
    const receiveToken = isDeposit ? (glvInfo ? glvToken : marketToken) : withdrawalReceiveToken;
    const quotedReceiveAmount = isDeposit
      ? (glvInfo ? glvTokenAmount : marketTokenAmount) ?? 0n
      : (withdrawalReceiveToken?.address === marketInfo.longTokenAddress ? longTokenAmount : shortTokenAmount) ?? 0n;

    if (receiveToken && quotedReceiveAmount < typedReceiveAmount) {
      const maxReceiveText = formatBalanceAmount(quotedReceiveAmount, receiveToken.decimals, receiveToken.symbol);

      return withdrawalLiquidityError ?? { buttonErrorMessage: t`Max receivable ≈ ${maxReceiveText}` };
    }
  }

  const marketTokenBalance = getTokenBalanceByPaySource(marketToken, paySource, chainId, srcChainId);

  if (isDeposit) {
    const payLongTokenBalance = getTokenBalanceByPaySource(payLongToken, paySource, chainId, srcChainId);
    const payShortTokenBalance = getTokenBalanceByPaySource(payShortToken, paySource, chainId, srcChainId);
    const payShortTokenAmount = initialShortTokenAmount ?? shortTokenAmount ?? 0n;

    if (marketInfo.isSameCollaterals && payLongToken?.address === payShortToken?.address) {
      if ((longTokenAmount ?? 0n) + (shortTokenAmount ?? 0n) > payLongTokenBalance) {
        return { buttonErrorMessage: t`Insufficient ${payLongToken?.symbol} balance` };
      }
    } else {
      if ((longTokenAmount ?? 0n) > payLongTokenBalance) {
        return { buttonErrorMessage: t`Insufficient ${payLongToken?.symbol} balance` };
      }

      if (payShortTokenAmount > payShortTokenBalance) {
        return { buttonErrorMessage: t`Insufficient ${payShortToken?.symbol} balance` };
      }
    }

    if (glvInfo) {
      if (isMarketTokenDeposit && marketToken && (marketTokenAmount ?? 0n) > marketTokenBalance) {
        return { buttonErrorMessage: t`Insufficient GM balance` };
      }

      const { mintableUsd: mintableGmUsd } = getMintableMarketTokens(marketInfo, marketToken);
      const glvGmMarket = glvInfo.markets.find(({ address }) => address === marketInfo.marketTokenAddress);
      const gmToken = marketTokensData?.[marketInfo.marketTokenAddress];

      if (!gmToken) {
        return { buttonErrorMessage: t`Loading...` };
      }

      const maxMintableInMarketUsd = glvGmMarket
        ? getMaxUsdBuyableAmountInMarketWithGm(glvGmMarket, glvInfo, marketInfo, gmToken)
        : 0n;

      if (marketTokenUsd !== undefined && (mintableGmUsd < marketTokenUsd || maxMintableInMarketUsd < marketTokenUsd)) {
        return {
          buttonErrorMessage: t`Max pool amount reached`,
          buttonTooltipMessage: glvTooltipMessage,
        };
      }
    }
  } else {
    const glvTokenBalance = getTokenBalanceByPaySource(glvToken, paySource, chainId, srcChainId);
    if (glvInfo) {
      if ((glvTokenAmount ?? 0n) > glvTokenBalance) {
        return { buttonErrorMessage: t`Insufficient ${glvToken?.symbol} balance` };
      }
    } else {
      if (marketTokenAmount > marketTokenBalance) {
        return { buttonErrorMessage: t`Insufficient ${marketToken?.symbol} balance` };
      }
    }

    if (withdrawalLiquidityError) {
      return withdrawalLiquidityError;
    }
  }

  return {};
}

function getWithdrawalLiquidityError({
  marketInfo,
  marketToken,
  glvInfo,
  glvTokenAmount,
  marketTokenUsd,
  longTokenUsd,
  shortTokenUsd,
  longTokenLiquidityUsd,
  shortTokenLiquidityUsd,
  withdrawalReceiveToken,
  withdrawalAmounts,
  swapFeeReceiverFactor,
}: {
  marketInfo: MarketInfo;
  marketToken: TokenData;
  glvInfo: GlvInfo | undefined;
  glvTokenAmount: bigint | undefined;
  marketTokenUsd: bigint | undefined;
  longTokenUsd: bigint | undefined;
  shortTokenUsd: bigint | undefined;
  longTokenLiquidityUsd: bigint | undefined;
  shortTokenLiquidityUsd: bigint | undefined;
  withdrawalReceiveToken: TokenData | undefined;
  withdrawalAmounts: WithdrawalAmounts | undefined;
  swapFeeReceiverFactor: bigint | undefined;
}): ValidationResult | undefined {
  if (glvInfo) {
    const sellableGlvInMarket = getSellableInfoGlvInMarket(glvInfo, marketToken);

    if ((glvTokenAmount ?? 0n) > (sellableGlvInMarket.sellableAmount ?? 0n)) {
      return {
        buttonErrorMessage: t`Insufficient GLV liquidity`,
        buttonTooltipMessage: t`Insufficient GM: ${getMarketIndexName(marketInfo)} [${getMarketPoolName(marketInfo)}] liquidity in GLV. Choose a different pool, reduce the sell size, or split the withdrawal across pools.`,
      };
    }

    const sellableWithinMarket = getSellableMarketToken(marketInfo, marketToken);

    if ((marketTokenUsd ?? 0n) > (sellableWithinMarket.totalUsd ?? 0n)) {
      return {
        buttonErrorMessage: t`Insufficient GM pool liquidity`,
        buttonTooltipMessage: t`Sellable cap for pool GM: ${getMarketIndexName(marketInfo)} [${getMarketPoolName(marketInfo)}] reached, as tokens are reserved by traders. Choose a different pool, reduce the sell size, or split the withdrawal across pools.`,
      };
    }
  }

  const { longPoolDecrease, shortPoolDecrease } = getWithdrawalPoolDecreaseAmounts({
    marketInfo,
    marketTokenUsd: marketTokenUsd ?? 0n,
    swapFeeReceiverFactor: swapFeeReceiverFactor ?? 0n,
  });
  const longTokenPoolOutUsd = withdrawalAmounts
    ? convertToUsd(longPoolDecrease, marketInfo.longToken.decimals, marketInfo.longToken.prices.minPrice)!
    : longTokenUsd ?? 0n;
  const shortTokenPoolOutUsd = withdrawalAmounts
    ? convertToUsd(shortPoolDecrease, marketInfo.shortToken.decimals, marketInfo.shortToken.prices.minPrice)!
    : shortTokenUsd ?? 0n;

  if (longTokenPoolOutUsd > (longTokenLiquidityUsd ?? 0n)) {
    return { buttonErrorMessage: t`Insufficient ${marketInfo.longToken.symbol} liquidity` };
  }

  if (shortTokenPoolOutUsd > (shortTokenLiquidityUsd ?? 0n)) {
    return { buttonErrorMessage: t`Insufficient ${marketInfo.shortToken.symbol} liquidity` };
  }

  const pnlFactorExceeded = getWithdrawalPnlFactorExceeded({
    marketInfo,
    marketTokenUsd: marketTokenUsd ?? 0n,
    swapFeeReceiverFactor: swapFeeReceiverFactor ?? 0n,
  });

  if (pnlFactorExceeded) {
    return {
      buttonErrorMessage: t`Max profit limit reached`,
      buttonTooltipMessage: getWithdrawalPnlFactorExceededMessage(pnlFactorExceeded),
    };
  }

  const isLongReceived = withdrawalReceiveToken?.address === marketInfo.longTokenAddress;
  const receiveSwapPathStats = isLongReceived
    ? withdrawalAmounts?.shortTokenSwapPathStats
    : withdrawalAmounts?.longTokenSwapPathStats;
  const swappedAmount =
    (isLongReceived ? withdrawalAmounts?.shortTokenBeforeSwapAmount : withdrawalAmounts?.longTokenBeforeSwapAmount) ??
    0n;

  if (
    withdrawalReceiveToken &&
    (receiveSwapPathStats ? receiveSwapPathStats.swapSteps.some((step) => step.isOutLiquidity) : swappedAmount > 0n)
  ) {
    return { buttonErrorMessage: t`Insufficient ${withdrawalReceiveToken.symbol} liquidity` };
  }

  if (withdrawalReceiveToken && receiveSwapPathStats?.swapSteps.some((step) => step.isOutCapacity)) {
    return { buttonErrorMessage: t`Max pool amount reached` };
  }

  if (withdrawalReceiveToken && receiveSwapPathStats?.swapSteps.some((step) => step.isOutMaxFactor)) {
    return { buttonErrorMessage: t`Max profit limit reached` };
  }

  return undefined;
}

export function getGmShiftError({
  chainId,
  fromMarketInfo,
  fromToken,
  fromTokenAmount,
  fromTokenUsd,
  fromLongTokenAmount,
  fromShortTokenAmount,
  toMarketInfo,
  toToken,
  toTokenAmount,
  fees,
  priceImpactUsd,
  toMarketDirectDepositAccess,
}: {
  chainId: number;
  fromMarketInfo: MarketInfo | undefined;
  fromToken: TokenData | undefined;
  fromTokenAmount: bigint | undefined;
  fromTokenUsd: bigint | undefined;
  fromLongTokenAmount: bigint | undefined;
  fromShortTokenAmount: bigint | undefined;
  toMarketInfo: MarketInfo | undefined;
  toToken: TokenData | undefined;
  toTokenAmount: bigint | undefined;
  fees: GmSwapFees | undefined;
  priceImpactUsd: bigint | undefined;
  toMarketDirectDepositAccess?: DirectDepositAccess;
}) {
  const isGlv = isGlvInfo(toMarketInfo);

  if (toMarketDirectDepositAccess === "denied") {
    return { buttonErrorMessage: t`Whitelist only` };
  }

  if (toMarketDirectDepositAccess === "loading") {
    return { buttonErrorMessage: t`Loading...` };
  }

  if (!fromMarketInfo || !fromToken || !toMarketInfo || !toToken) {
    return { buttonErrorMessage: t`Loading...` };
  }

  if (!isGlv && isShiftIntoDisabledMarket(chainId, toMarketInfo.marketTokenAddress)) {
    return { buttonErrorMessage: t`Shifting into this market unavailable` };
  }

  if (priceImpactUsd !== undefined && priceImpactUsd > 0) {
    const { impactAmount } = applySwapImpactWithCap(toMarketInfo, priceImpactUsd);
    const newPoolAmount = applyDeltaToPoolAmount(toMarketInfo, impactAmount);

    if (!getIsValidPoolAmount(toMarketInfo, newPoolAmount)) {
      return { buttonErrorMessage: t`Maximum pool capacity reached` };
    }
  }

  if (!getIsValidPoolUsdForDeposit(toMarketInfo)) {
    return { buttonErrorMessage: t`Maximum pool capacity reached` };
  }

  const sellable = getSellableMarketToken(fromMarketInfo, fromToken);

  if (fromTokenAmount !== undefined && sellable.totalAmount < fromTokenAmount) {
    return { buttonErrorMessage: t`Max ${fromToken?.symbol} sellable amount exceeded` };
  }

  const mintableInfo = getMintableMarketTokens(toMarketInfo, toToken);

  const longExceedCapacity =
    fromLongTokenAmount !== undefined && fromLongTokenAmount > mintableInfo.longDepositCapacityAmount;
  const shortExceedCapacity =
    fromShortTokenAmount !== undefined && fromShortTokenAmount > mintableInfo.shortDepositCapacityAmount;

  if (!isGlv && (longExceedCapacity || shortExceedCapacity)) {
    return { buttonErrorMessage: t`Max ${fromToken?.symbol} buyable amount exceeded` };
  }

  const totalCollateralUsd = fromTokenUsd ?? 0n;

  const feesExistAndNegative = fees?.totalFees?.deltaUsd === undefined ? undefined : fees?.totalFees?.deltaUsd < 0;
  if (feesExistAndNegative && bigMath.abs(fees?.totalFees?.deltaUsd ?? 0n) > totalCollateralUsd) {
    return { buttonErrorMessage: t`Fees exceed pay amount` };
  }

  if ((fromTokenAmount ?? 0n) < 0 || (toTokenAmount ?? 0n) < 0) {
    return { buttonErrorMessage: t`Enter a valid amount` };
  }

  if (fromTokenAmount === undefined || fromTokenAmount <= 0n || toTokenAmount === undefined || toTokenAmount <= 0n) {
    return { buttonErrorMessage: t`Enter an amount` };
  }

  if (getPoolTokenMinOutput(DEFAULT_SLIPPAGE_AMOUNT, toTokenAmount) <= 0n) {
    return { buttonErrorMessage: t`Receive amount below minimum` };
  }

  if ((fromTokenAmount ?? 0n) > (fromToken?.balance ?? 0n)) {
    return { buttonErrorMessage: t`Insufficient ${fromToken?.symbol} balance` };
  }

  return {};
}

export function getGmDepositMinOutputError({
  params,
  gmLegAmount,
  slippage,
}: {
  params: DepositMinOutputParams | { minLongTokenAmount: bigint } | undefined;
  gmLegAmount: bigint | undefined;
  slippage: number;
}): ValidationResult {
  if (!params || "minLongTokenAmount" in params) {
    return {};
  }

  if (!getIsLpDepositMinOutputPositive({ params, gmLegAmount, slippage })) {
    return { buttonErrorMessage: t`Receive amount below minimum` };
  }

  return {};
}

function getIsValidPoolUsdForDeposit(marketInfo: MarketInfo) {
  const tokenIn = getTokenIn(marketInfo);
  const poolAmount =
    tokenIn.address === marketInfo.longToken.address ? marketInfo.longPoolAmount : marketInfo.shortPoolAmount;
  const poolUsd = bigMath.mulDiv(tokenIn.prices.maxPrice, poolAmount, expandDecimals(1, tokenIn.decimals));
  const maxPoolUsd =
    tokenIn.address === marketInfo.longToken.address
      ? marketInfo.maxLongPoolUsdForDeposit
      : marketInfo.maxShortPoolUsdForDeposit;

  return poolUsd <= maxPoolUsd;
}

function applySwapImpactWithCap(marketInfo: MarketInfo, priceImpactUsd: bigint) {
  const impactAmount = getSwapImpactAmountWithCap(marketInfo, priceImpactUsd);
  const newSwapImpactPoolAmount = applyDeltaToSwapImpactPool(marketInfo, -impactAmount);

  return { impactAmount, newSwapImpactPoolAmount };
}

function getSwapImpactAmountWithCap(marketInfo: MarketInfo, priceImpactUsd: bigint) {
  const token = getTokenOut(marketInfo);
  let impactAmount = 0n;

  if (priceImpactUsd > 0) {
    // positive impact: minimize impactAmount, use tokenPrice.max
    // round positive impactAmount down, this will be deducted from the swap impact pool for the user
    impactAmount = priceImpactUsd / token.prices.maxPrice;

    const maxImpactAmount = getSwapImpactPoolAmount(marketInfo);
    if (impactAmount > maxImpactAmount) {
      impactAmount = maxImpactAmount;
    }
  } else {
    // negative impact: maximize impactAmount, use tokenPrice.min
    // round negative impactAmount up, this will be deducted from the user
    impactAmount = roundUpMagnitudeDivision(priceImpactUsd, token.prices.minPrice);
  }

  return impactAmount;
}

function roundUpMagnitudeDivision(a: bigint, b: bigint): bigint {
  if (a < 0) {
    return (a - b + 1n) / b;
  }

  return (a + b - 1n) / b;
}

function applyDeltaToSwapImpactPool(marketInfo: MarketInfo, delta: bigint) {
  const maxImpactAmount = getSwapImpactPoolAmount(marketInfo);

  if (delta < 0 && -delta > maxImpactAmount) {
    return 0n;
  }

  return maxImpactAmount + delta;
}

function applyDeltaToPoolAmount(marketInfo: MarketInfo, delta: bigint) {
  const poolAmount =
    getTokenOut(marketInfo).address === marketInfo.longToken.address
      ? marketInfo.longPoolAmount
      : marketInfo.shortPoolAmount;

  return poolAmount + delta;
}

function getTokenOut(marketInfo: MarketInfo) {
  return marketInfo.longToken;
}

function getTokenIn(marketInfo: MarketInfo) {
  return marketInfo.shortToken;
}

function getSwapImpactPoolAmount(marketInfo: MarketInfo) {
  return getTokenOut(marketInfo).address === marketInfo.longToken.address
    ? marketInfo.swapImpactPoolAmountLong
    : marketInfo.swapImpactPoolAmountShort;
}

function getIsValidPoolAmount(marketInfo: MarketInfo, poolAmount: bigint) {
  const maxPoolAmount =
    getTokenOut(marketInfo).address === marketInfo.longToken.address
      ? marketInfo.maxLongPoolAmount
      : marketInfo.maxShortPoolAmount;

  return poolAmount <= maxPoolAmount;
}

export function getNativeGasError(p: {
  chainId: ContractsChainId;
  networkFee: bigint | undefined;
  nativeBalance: bigint | undefined;
}): ValidationResult {
  const { chainId, networkFee, nativeBalance } = p;

  if (networkFee === undefined || nativeBalance === undefined) {
    return {};
  }

  if (networkFee > nativeBalance) {
    return {
      buttonErrorMessage: getInsufficientFeeButtonMessage({
        tokenSymbol: getNativeToken(chainId).symbol,
        feeSource: WALLET_NETWORK_FEE_SOURCE,
      }),
      bannerErrorName: ValidationBannerErrorName.insufficientNativeTokenBalance,
    };
  }

  return {};
}

export function getGmNativeGasError(p: {
  chainId: ContractsChainId;
  isDeposit: boolean;
  executionFeeAmount: bigint | undefined;
  payLongToken: TokenData | undefined;
  payShortToken: TokenData | undefined;
  longTokenAmount: bigint;
  shortTokenAmount: bigint;
  nativeBalance: bigint | undefined;
}): ValidationResult {
  const {
    chainId,
    isDeposit,
    executionFeeAmount,
    payLongToken,
    payShortToken,
    longTokenAmount,
    shortTokenAmount,
    nativeBalance,
  } = p;

  if (executionFeeAmount === undefined) {
    return {};
  }

  let nativeDepositAmount = 0n;

  if (isDeposit && payLongToken?.address === zeroAddress) {
    nativeDepositAmount += longTokenAmount;
  }

  if (isDeposit && payShortToken?.address === zeroAddress) {
    nativeDepositAmount += shortTokenAmount;
  }

  return getNativeGasError({
    chainId,
    networkFee: executionFeeAmount + nativeDepositAmount,
    nativeBalance,
  });
}

export const ERC20_APPROVE_GAS_LIMIT = 100_000n;

export function getApprovalGasError(p: {
  tokenToApprove: string | undefined;
  nativeToken: TokenData | undefined;
  gasPrice: bigint | undefined;
  // a permit is signed rather than sent, so it needs no gas
  isPermitApproval?: boolean;
}): ValidationResult {
  const { tokenToApprove, nativeToken, gasPrice, isPermitApproval = false } = p;

  if (
    isPermitApproval ||
    tokenToApprove === undefined ||
    nativeToken?.walletBalance === undefined ||
    gasPrice === undefined
  ) {
    return {};
  }

  if (nativeToken.walletBalance < ERC20_APPROVE_GAS_LIMIT * gasPrice) {
    return {
      buttonErrorMessage: getInsufficientFeeButtonMessage({
        tokenSymbol: nativeToken.symbol,
        feeSource: WALLET_NETWORK_FEE_SOURCE,
      }),
      bannerErrorName: ValidationBannerErrorName.insufficientNativeTokenForApproval,
    };
  }

  return {};
}

export function takeValidationResult(...validationResults: (ValidationResult | undefined)[]): ValidationResult {
  for (const validationResult of validationResults) {
    if (validationResult && validationResult.buttonErrorMessage) {
      return validationResult;
    }
  }

  return {};
}
