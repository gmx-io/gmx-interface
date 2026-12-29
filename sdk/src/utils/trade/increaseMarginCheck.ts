import { bigMath } from "utils/bigmath";
import {
  capPositionImpactUsdByMaxImpactPool,
  capPositionImpactUsdByMaxPriceImpactFactor,
  getPositionFee,
  getPriceImpactDeltaAmount,
  getPriceImpactForPosition,
} from "utils/fees";
import { getGmsolIncreaseSizeDeltaInTokens, getGmsolUsdAmount } from "utils/gmsol";
import { getMarketInfoWithOpenInterestDelta, getOpenInterestUsd, getPriceForPnl } from "utils/markets";
import { MarketInfo } from "utils/markets/types";
import { applyFactor, expandDecimals, roundUpDivision } from "utils/numbers";
import { getLiquidationPriceImpact, getPositionPnlUsd, getTokenAtIndexPrice } from "utils/positions";
import type { PositionCappedPnlHistory, PositionInfoLoaded } from "utils/positions/types";
import { UserReferralInfo } from "utils/referrals/types";
import { convertToTokenAmount, convertToTokenAmountForIncrease, convertToUsd } from "utils/tokens";
import { TokenData } from "utils/tokens/types";

export enum PositionMarginFailureReason {
  MinCollateral = "min collateral",
  NonPositiveRemainingMargin = "< 0",
  MinCollateralForLeverage = "min collateral for leverage",
  InsufficientCollateralUsd = "insufficient collateral usd",
  UnableToWithdrawCollateral = "unable to withdraw collateral",
  MaxAllowedLeverage = "max allowed leverage",
}

export function getIsMaxLeverageMarginReason(reason: PositionMarginFailureReason | undefined): boolean {
  return (
    reason === PositionMarginFailureReason.MinCollateralForLeverage ||
    reason === PositionMarginFailureReason.InsufficientCollateralUsd ||
    reason === PositionMarginFailureReason.MaxAllowedLeverage
  );
}

export type PositionMarginState = {
  isLiquidatable: boolean;
  reason: PositionMarginFailureReason | undefined;
  remainingCollateralUsd: bigint;
  minCollateralUsd: bigint;
  minCollateralUsdForLeverage: bigint;
};

export type PositionMarginStateParams = {
  marketInfo: MarketInfo;
  collateralToken: TokenData;
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  collateralAmount: bigint;
  pendingImpactAmount: bigint;
  minCollateralUsd: bigint;
  isLong: boolean;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  shouldValidateMinCollateralUsd?: boolean;
  forLiquidation?: boolean;
  cappedPnlHistory?: PositionCappedPnlHistory;
};

/**
 * Port of `PositionUtils.isPositionLiquidatable` from the gmx-synthetics build deployed on Arbitrum
 * (release_2.2.1 @ 23c9d160: release-v2.2c plus MarketUtils.getPositivePnl in the per-position pnl cap)
 * for a position whose pending fees have just been settled — the state the contract validates right
 * after an increase or a decrease.
 */
export function getResultingPositionMarginState(p: PositionMarginStateParams): PositionMarginState {
  const {
    marketInfo,
    collateralToken,
    sizeInUsd,
    sizeInTokens,
    collateralAmount,
    pendingImpactAmount,
    minCollateralUsd: suppliedMinCollateralUsd,
    isLong,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    shouldValidateMinCollateralUsd = true,
    forLiquidation = false,
  } = p;

  const { indexToken } = marketInfo;
  const minCollateralUsd =
    marketInfo.tradeMath === "gmsol"
      ? marketInfo.minCollateralUsd ?? suppliedMinCollateralUsd
      : suppliedMinCollateralUsd;

  const positionPnlUsd = getPositionPnlUsd({
    marketInfo,
    sizeInUsd,
    sizeInTokens,
    markPrice: getPriceForPnl(indexToken.prices, isLong, false),
    isLong,
    cappedPnlHistory: p.cappedPnlHistory,
  });

  const collateralUsd = convertToUsd(collateralAmount, collateralToken.decimals, collateralToken.prices.minPrice)!;

  const { priceImpactDeltaUsd: totalImpactUsd, balanceWasImproved } = getLiquidationPriceImpact({
    marketInfo,
    sizeInUsd,
    sizeInTokens,
    pendingImpactAmount,
    isLong,
  });

  const closingFeeFactor = balanceWasImproved
    ? marketInfo.positionFeeFactorForBalanceWasImproved
    : marketInfo.positionFeeFactorForBalanceWasNotImproved;

  let closingFeeAmount =
    convertToTokenAmount(
      applyFactor(sizeInUsd, closingFeeFactor),
      collateralToken.decimals,
      collateralToken.prices.minPrice
    ) ?? 0n;

  let discountAmount = 0n;

  if (userReferralInfo) {
    const totalRebateAmount = applyFactor(closingFeeAmount, userReferralInfo.totalRebateFactor);
    discountAmount = applyFactor(totalRebateAmount, userReferralInfo.discountFactor);
  }

  if (proDiscountFactor !== undefined && proDiscountFactor > 0n) {
    const proDiscountAmount = applyFactor(closingFeeAmount, proDiscountFactor);

    if (proDiscountAmount > discountAmount) {
      discountAmount = proDiscountAmount;
    }
  }

  closingFeeAmount -= discountAmount;

  if (marketInfo.tradeMath === "gmsol") {
    const { positionFeeUsd } = getPositionFee(
      marketInfo,
      sizeInUsd,
      balanceWasImproved,
      undefined,
      undefined,
      undefined,
      feeDiscountFactor
    );
    closingFeeAmount =
      convertToTokenAmount(positionFeeUsd, collateralToken.decimals, collateralToken.prices.minPrice) ?? 0n;
  }

  const closingCostUsd = convertToUsd(closingFeeAmount, collateralToken.decimals, collateralToken.prices.minPrice)!;

  const remainingCollateralUsd = collateralUsd + positionPnlUsd + totalImpactUsd - closingCostUsd;

  let minCollateralUsdForLeverage = applyFactor(
    sizeInUsd,
    forLiquidation ? marketInfo.minCollateralFactorForLiquidation : marketInfo.minCollateralFactor
  );
  if (marketInfo.tradeMath === "gmsol") {
    minCollateralUsdForLeverage = getGmsolUsdAmount(minCollateralUsdForLeverage);
  }

  const state: Omit<PositionMarginState, "isLiquidatable" | "reason"> = {
    remainingCollateralUsd,
    minCollateralUsd,
    minCollateralUsdForLeverage,
  };

  if (shouldValidateMinCollateralUsd && remainingCollateralUsd < minCollateralUsd) {
    return { ...state, isLiquidatable: true, reason: PositionMarginFailureReason.MinCollateral };
  }

  if (remainingCollateralUsd <= 0) {
    return { ...state, isLiquidatable: true, reason: PositionMarginFailureReason.NonPositiveRemainingMargin };
  }

  if (remainingCollateralUsd < minCollateralUsdForLeverage) {
    return { ...state, isLiquidatable: true, reason: PositionMarginFailureReason.MinCollateralForLeverage };
  }

  return { ...state, isLiquidatable: false, reason: undefined };
}

/**
 * The smallest collateral deposit `IncreasePositionUtils.increasePosition` accepts, in the position's collateral
 * token: with no size change it settles the pending fees from the deposit, then runs `validatePosition` with the
 * liquidation factor.
 */
export function getMinDepositAmount(p: {
  position: PositionInfoLoaded;
  minCollateralUsd: bigint;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
}): bigint {
  const { position, ...params } = p;
  const { marketInfo, collateralToken, remainingCollateralAmount } = position;

  const { remainingCollateralUsd, minCollateralUsd, minCollateralUsdForLeverage } = getResultingPositionMarginState({
    ...params,
    marketInfo,
    collateralToken,
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    collateralAmount: remainingCollateralAmount,
    pendingImpactAmount: position.pendingImpactAmount,
    isLong: position.isLong,
    forLiquidation: true,
    cappedPnlHistory: position,
  });

  const missingUsd = bigMath.max(minCollateralUsd, minCollateralUsdForLeverage, 1n) - remainingCollateralUsd;
  const missingAmount =
    missingUsd > 0n
      ? roundUpDivision(missingUsd * expandDecimals(1, collateralToken.decimals), collateralToken.prices.minPrice)
      : 0n;

  // a profit can cover the margin, but the fees still have to be paid in collateral
  return bigMath.max(missingAmount, -remainingCollateralAmount);
}

export type IncreasePositionState = PositionCappedPnlHistory & {
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  collateralAmount: bigint;
  pendingImpactAmount: bigint;
};

export type IncreaseResultingPositionMarginStateParams = {
  marketInfo: MarketInfo;
  collateralToken: TokenData;
  isLong: boolean;
  existingPosition: IncreasePositionState | undefined;
  sizeDeltaUsd: bigint;
  sizeDeltaInTokens: bigint;
  collateralDeltaAmount: bigint;
  minCollateralUsd: bigint;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  indexPriceForEvaluation?: bigint;
};

export function getMarketInfoAtIndexPrice(p: {
  marketInfo: MarketInfo;
  collateralToken: TokenData;
  indexPrice: bigint | undefined;
  isLong: boolean;
}): { marketInfo: MarketInfo; collateralToken: TokenData } {
  const { marketInfo, collateralToken, indexPrice, isLong } = p;

  if (indexPrice === undefined || indexPrice <= 0n) {
    return { marketInfo, collateralToken };
  }

  const { indexToken } = marketInfo;
  const atIndexPrice = <T extends TokenData>(token: T) =>
    getTokenAtIndexPrice({ token, collateralToken, indexToken, indexPrice, isLong });

  return {
    marketInfo: {
      ...marketInfo,
      indexToken: atIndexPrice(indexToken),
      longToken: atIndexPrice(marketInfo.longToken),
      shortToken: atIndexPrice(marketInfo.shortToken),
    },
    collateralToken: atIndexPrice(collateralToken),
  };
}

export type IncreaseResultingPositionState = {
  marginState: PositionMarginState;
  position: IncreasePositionState;
  marketInfo: MarketInfo;
};

/**
 * Mirrors the post-increase gates of `IncreasePositionUtils.increasePosition` from the gmx-synthetics
 * build deployed on Arbitrum (release_2.2.1 @ 23c9d160: release-v2.2c plus MarketUtils.getPositivePnl
 * in the per-position pnl cap): `willPositionCollateralBeSufficient` on the updated open interest,
 * then `validatePosition` on the resulting position.
 */
export function getIncreaseResultingPositionMarginState(
  p: IncreaseResultingPositionMarginStateParams
): PositionMarginState | undefined {
  return getIncreaseResultingPositionState(p)?.marginState;
}

export function getIncreaseResultingPositionState(
  p: IncreaseResultingPositionMarginStateParams
): IncreaseResultingPositionState | undefined {
  const {
    isLong,
    existingPosition,
    sizeDeltaUsd,
    sizeDeltaInTokens,
    collateralDeltaAmount,
    minCollateralUsd: suppliedMinCollateralUsd,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    indexPriceForEvaluation,
  } = p;
  const minCollateralUsd =
    p.marketInfo.tradeMath === "gmsol"
      ? p.marketInfo.minCollateralUsd ?? suppliedMinCollateralUsd
      : suppliedMinCollateralUsd;

  if (sizeDeltaUsd <= 0n || sizeDeltaInTokens <= 0n) {
    return undefined;
  }

  const { marketInfo, collateralToken } = getMarketInfoAtIndexPrice({
    marketInfo: p.marketInfo,
    collateralToken: p.collateralToken,
    indexPrice: indexPriceForEvaluation,
    isLong,
  });

  const { indexToken } = marketInfo;

  if (indexToken.prices.minPrice <= 0n || indexToken.prices.maxPrice <= 0n || collateralToken.prices.minPrice <= 0n) {
    return undefined;
  }

  const increaseImpact = getPriceImpactForPosition(marketInfo, sizeDeltaUsd, isLong, {
    fallbackToZero: true,
    sizeDeltaInTokens,
  });

  let increaseImpactUsd = increaseImpact.priceImpactDeltaUsd;
  if (increaseImpactUsd > 0n) {
    increaseImpactUsd = capPositionImpactUsdByMaxPriceImpactFactor(marketInfo, sizeDeltaUsd, increaseImpactUsd);
  }

  if (marketInfo.tradeMath === "gmsol") {
    increaseImpactUsd = capPositionImpactUsdByMaxImpactPool(marketInfo, increaseImpactUsd);
  }

  const increasePendingImpactAmount = getPriceImpactDeltaAmount(indexToken, increaseImpactUsd);

  const executedSizeDeltaInTokens =
    marketInfo.tradeMath === "gmsol"
      ? getGmsolIncreaseSizeDeltaInTokens({
          baseSizeDeltaInTokens: convertToTokenAmountForIncrease(
            sizeDeltaUsd,
            indexToken.decimals,
            isLong ? indexToken.prices.maxPrice : indexToken.prices.minPrice,
            isLong
          )!,
          priceImpactDeltaUsd: increaseImpactUsd,
          indexToken,
          isLong,
        })
      : sizeDeltaInTokens;

  if (executedSizeDeltaInTokens <= 0n) {
    return undefined;
  }

  const nextSizeInUsd = (existingPosition?.sizeInUsd ?? 0n) + sizeDeltaUsd;
  const nextSizeInTokens = (existingPosition?.sizeInTokens ?? 0n) + executedSizeDeltaInTokens;
  const nextCollateralAmount = (existingPosition?.collateralAmount ?? 0n) + collateralDeltaAmount;
  const nextPendingImpactAmount =
    marketInfo.tradeMath === "gmsol" ? 0n : (existingPosition?.pendingImpactAmount ?? 0n) + increasePendingImpactAmount;

  const nextMarketInfo = getMarketInfoWithOpenInterestDelta({
    marketInfo,
    collateralToken,
    isLong,
    sizeDeltaUsd,
    sizeDeltaInTokens: executedSizeDeltaInTokens,
  });

  if (marketInfo.tradeMath === "gmsol") {
    nextMarketInfo.positionImpactPoolAmount -= increasePendingImpactAmount;
  }

  const nextCollateralAmountClamped = nextCollateralAmount < 0n ? 0n : nextCollateralAmount;

  const remainingCollateralUsdForOpenInterest = convertToUsd(
    nextCollateralAmountClamped,
    collateralToken.decimals,
    collateralToken.prices.minPrice
  )!;

  const minCollateralFactorMultiplier = isLong
    ? nextMarketInfo.minCollateralFactorForOpenInterestLong
    : nextMarketInfo.minCollateralFactorForOpenInterestShort;

  let minCollateralFactorForOpenInterest = applyFactor(
    getOpenInterestUsd(nextMarketInfo, isLong),
    minCollateralFactorMultiplier
  );
  if (marketInfo.tradeMath === "gmsol") {
    minCollateralFactorForOpenInterest = getGmsolUsdAmount(minCollateralFactorForOpenInterest);
  }

  if (nextMarketInfo.minCollateralFactor > minCollateralFactorForOpenInterest) {
    minCollateralFactorForOpenInterest = nextMarketInfo.minCollateralFactor;
  }

  let minCollateralUsdForOpenInterest = applyFactor(nextSizeInUsd, minCollateralFactorForOpenInterest);
  if (marketInfo.tradeMath === "gmsol") {
    minCollateralUsdForOpenInterest = getGmsolUsdAmount(minCollateralUsdForOpenInterest);
  }

  const position: IncreasePositionState = {
    // an increase keeps the capped-close history
    realizedUncappedPnlUsd: existingPosition?.realizedUncappedPnlUsd,
    realizedPnlUsd: existingPosition?.realizedPnlUsd,
    cappedPnlPoolTokenAmount: existingPosition?.cappedPnlPoolTokenAmount,
    cappedPnlAllowancePerPrice: existingPosition?.cappedPnlAllowancePerPrice,
    sizeInUsd: nextSizeInUsd,
    sizeInTokens: nextSizeInTokens,
    collateralAmount: nextCollateralAmountClamped,
    pendingImpactAmount: nextPendingImpactAmount,
  };

  if (remainingCollateralUsdForOpenInterest < minCollateralUsdForOpenInterest) {
    return {
      marginState: {
        isLiquidatable: true,
        reason: PositionMarginFailureReason.InsufficientCollateralUsd,
        remainingCollateralUsd: remainingCollateralUsdForOpenInterest,
        minCollateralUsd,
        minCollateralUsdForLeverage: minCollateralUsdForOpenInterest,
      },
      position,
      marketInfo: nextMarketInfo,
    };
  }

  const marginState = getResultingPositionMarginState({
    marketInfo: nextMarketInfo,
    collateralToken,
    ...position,
    minCollateralUsd,
    isLong,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    cappedPnlHistory: position,
  });

  return { marginState, position, marketInfo: nextMarketInfo };
}
