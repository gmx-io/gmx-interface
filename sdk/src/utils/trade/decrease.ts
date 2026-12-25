import { DEFAULT_ACCEPTABLE_PRICE_IMPACT_BUFFER } from "configs/factors";
import { bigMath } from "utils/bigmath";
import { getPositionFee, getProportionalPendingImpactValues } from "utils/fees";
import { getGmsolUsdAmount } from "utils/gmsol";
import { getMarketInfoWithOpenInterestDelta, getMaxAllowedLeverage } from "utils/markets";
import { MarketInfo, MarketsInfoData } from "utils/markets/types";
import {
  applyFactor,
  BASIS_POINTS_DIVISOR_BIGINT,
  expandDecimals,
  getBasisPoints,
  roundUpDivision,
  USD_DECIMALS,
  MaxUint256,
} from "utils/numbers";
import { DecreasePositionSwapType, OrderType, SwapPricingType } from "utils/orders/types";
import {
  getCollateralPriceAtIndexPrice,
  getLeverage,
  getLiquidationPrice,
  getMinCollateralFactorForPosition,
  getMinCollateralUsdForLiquidationPrice,
  getNetPriceImpactDeltaUsdForDecrease,
  getPositionPnlUsd,
  getTokenAtIndexPrice,
} from "utils/positions";
import { PositionInfo, PositionInfoLoaded } from "utils/positions/types";
import {
  getAcceptablePriceInfo,
  getDefaultAcceptablePriceImpactBps,
  getMarkPrice,
  getOrderThresholdType,
} from "utils/prices";
import { UserReferralInfo } from "utils/referrals/types";
import { getSwapAmountsByFromValue, getSwapStats } from "utils/swap";
import { convertToTokenAmount, convertToUsd, getIsEquivalentTokens } from "utils/tokens";
import { TokenData } from "utils/tokens/types";

import { getResultingPositionMarginState } from "./increaseMarginCheck";
import { DecreasePositionAmounts, FindSwapPath, NextPositionValues, SwapAmounts } from "./types";

export function getDecreasePositionSizeDeltaInTokens(p: {
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  sizeDeltaUsd: bigint;
  isLong: boolean;
}) {
  const { sizeInUsd, sizeInTokens, sizeDeltaUsd, isLong } = p;

  if (sizeInUsd <= 0n || sizeInTokens <= 0n || sizeDeltaUsd <= 0n) {
    return 0n;
  }

  if (sizeDeltaUsd >= sizeInUsd) {
    return sizeInTokens;
  }

  return isLong
    ? roundUpDivision(sizeInTokens * sizeDeltaUsd, sizeInUsd)
    : bigMath.mulDiv(sizeInTokens, sizeDeltaUsd, sizeInUsd);
}

export function getDecreasePositionAmounts(p: {
  marketInfo: MarketInfo;
  collateralToken: TokenData;
  isLong: boolean;
  position: PositionInfoLoaded | undefined;
  closeSizeUsd: bigint;
  keepLeverage: boolean;
  triggerPrice?: bigint;
  fixedAcceptablePriceImpactBps?: bigint;
  acceptablePriceImpactBuffer?: number;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  minCollateralUsd: bigint;
  minPositionSizeUsd: bigint;
  uiFeeFactor: bigint;
  isLimit?: boolean;
  limitPrice?: bigint;
  triggerOrderType?: DecreasePositionAmounts["triggerOrderType"];
  isSetAcceptablePriceImpactEnabled: boolean;

  receiveToken?: TokenData;
  forceDecreaseSwapType?: DecreasePositionSwapType;
  isTwap?: boolean;
  numberOfParts?: number;
  /** the withdrawal an existing order stores, used instead of the Keep leverage one */
  storedCollateralDeltaAmount?: bigint;
  validatedCollateralWithdrawalAmount?: bigint;
}): DecreasePositionAmounts {
  const {
    marketInfo: suppliedMarketInfo,
    collateralToken: suppliedCollateralToken,
    isLong,
    position,
    closeSizeUsd: requestedCloseSizeUsd,
    keepLeverage,
    triggerPrice,
    fixedAcceptablePriceImpactBps,
    acceptablePriceImpactBuffer,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    minCollateralUsd: suppliedMinCollateralUsd,
    minPositionSizeUsd: suppliedMinPositionSizeUsd,
    uiFeeFactor: suppliedUiFeeFactor,
    triggerOrderType: orderType,
    receiveToken: receiveTokenArg,
    isSetAcceptablePriceImpactEnabled,
    forceDecreaseSwapType,
    isTwap,
    numberOfParts,
    storedCollateralDeltaAmount,
  } = p;
  const evaluationPrice =
    suppliedMarketInfo.tradeMath === "gmsol" && orderType !== undefined ? triggerPrice : undefined;
  const atEvaluationPrice = (token: TokenData): TokenData =>
    evaluationPrice !== undefined && token.address === suppliedMarketInfo.indexToken.address
      ? { ...token, prices: { minPrice: evaluationPrice, maxPrice: evaluationPrice } }
      : token;
  const marketInfo =
    evaluationPrice === undefined
      ? suppliedMarketInfo
      : {
          ...suppliedMarketInfo,
          indexToken: atEvaluationPrice(suppliedMarketInfo.indexToken),
          longToken: atEvaluationPrice(suppliedMarketInfo.longToken),
          shortToken: atEvaluationPrice(suppliedMarketInfo.shortToken),
        };
  const collateralToken = atEvaluationPrice(suppliedCollateralToken);
  const minCollateralUsd =
    p.marketInfo.tradeMath === "gmsol"
      ? p.marketInfo.minCollateralUsd ?? suppliedMinCollateralUsd
      : suppliedMinCollateralUsd;
  const minPositionSizeUsd =
    p.marketInfo.tradeMath === "gmsol"
      ? p.marketInfo.minPositionSizeUsd ?? suppliedMinPositionSizeUsd
      : suppliedMinPositionSizeUsd;
  const uiFeeFactor = p.marketInfo.tradeMath === "gmsol" ? 0n : suppliedUiFeeFactor;

  const closeSizeUsd =
    marketInfo.tradeMath === "gmsol" ? getGmsolUsdAmount(requestedCloseSizeUsd) : requestedCloseSizeUsd;

  const { indexToken } = marketInfo;
  const receiveToken = receiveTokenArg ? atEvaluationPrice(receiveTokenArg) : collateralToken;
  const shouldKeepLeverage = keepLeverage && !isTwap;

  const values: DecreasePositionAmounts = {
    ...(marketInfo.tradeMath === "gmsol"
      ? {
          fundingPayout: {
            longTokenAmount: position?.claimableLongTokenAmount ?? 0n,
            shortTokenAmount: position?.claimableShortTokenAmount ?? 0n,
          },
        }
      : {}),
    isFullClose: false,
    sizeDeltaUsd: 0n,
    sizeDeltaInTokens: 0n,
    collateralDeltaUsd: 0n,
    collateralDeltaAmount: 0n,

    indexPrice: 0n,
    collateralPrice: 0n,
    triggerPrice: 0n,
    acceptablePrice: 0n,

    proportionalPendingImpactDeltaUsd: 0n,
    closePriceImpactDeltaUsd: 0n,
    totalPendingImpactDeltaUsd: 0n,
    priceImpactDiffUsd: 0n,
    balanceWasImproved: false,
    acceptablePriceDeltaBps: 0n,
    recommendedAcceptablePriceDeltaBps: 0n,

    estimatedPnl: 0n,
    estimatedPnlPercentage: 0n,
    realizedPnl: 0n,
    realizedPnlPercentage: 0n,

    positionFeeUsd: 0n,
    uiFeeUsd: 0n,
    swapUiFeeUsd: 0n,
    borrowingFeeUsd: 0n,
    fundingFeeUsd: 0n,
    feeDiscountUsd: 0n,
    swapProfitFeeUsd: 0n,
    swapProfitUsdIn: 0n,
    payedOutputUsd: 0n,
    payedRemainingCollateralUsd: 0n,
    payedRemainingCollateralAmount: 0n,
    unpaidCostUsd: 0n,

    receiveTokenAmount: 0n,
    receiveUsd: 0n,

    primaryOutput: { tokenAddress: "", amount: 0n, usd: 0n },
    secondaryOutput: { tokenAddress: "", amount: 0n, usd: 0n },

    triggerOrderType: orderType,
    triggerThresholdType: undefined,
    decreaseSwapType: DecreasePositionSwapType.NoSwap,
  };

  const pnlToken = isLong ? marketInfo.longToken : marketInfo.shortToken;

  values.decreaseSwapType = forceDecreaseSwapType ?? getDecreaseSwapType(pnlToken, collateralToken, receiveToken);

  const markPrice = getMarkPrice({ prices: indexToken.prices, isIncrease: false, isLong });
  const isTrigger = orderType !== undefined;
  const isStoredTrigger = p.validatedCollateralWithdrawalAmount !== undefined;
  const useExecutionSettlement = isStoredTrigger || marketInfo.tradeMath === "gmsol" || (!isTrigger && !isTwap);
  // TWAP amounts add up several executions, the rest follow the contract's settlement of one order
  const isSingleSettlement = marketInfo.tradeMath === "gmsol" || !isTwap;

  if (orderType) {
    values.triggerPrice = triggerPrice;
    values.indexPrice = triggerPrice ?? markPrice;

    values.collateralPrice = getCollateralPriceAtIndexPrice({
      collateralToken,
      indexToken,
      indexPrice: triggerPrice ?? markPrice,
      isLong,
    });

    values.triggerThresholdType = getOrderThresholdType(orderType, isLong);
  } else {
    values.indexPrice = markPrice;
    values.collateralPrice = collateralToken.prices.minPrice;
  }

  if (closeSizeUsd <= 0) {
    return values;
  }

  values.sizeDeltaUsd = closeSizeUsd;

  if (!position || position.sizeInUsd <= 0 || position.sizeInTokens <= 0) {
    if (!marketInfo.useOpenInterestInTokensForBalance) {
      applyAcceptablePrice({
        position,
        marketInfo,
        isLong,
        isTrigger,
        fixedAcceptablePriceImpactBps,
        acceptablePriceImpactBuffer,
        values,
        isSetAcceptablePriceImpactEnabled,
      });
    }

    const positionFeeInfo = getPositionFee(
      marketInfo,
      values.sizeDeltaUsd,
      values.balanceWasImproved,
      userReferralInfo,
      undefined,
      proDiscountFactor,
      feeDiscountFactor
    );

    values.positionFeeUsd = positionFeeInfo.positionFeeUsd;
    values.feeDiscountUsd = positionFeeInfo.discountUsd;
    values.uiFeeUsd = applyFactor(values.sizeDeltaUsd, uiFeeFactor);

    const totalFeesUsd = getTotalFeesUsdForDecrease({
      positionFeeUsd: values.positionFeeUsd,
      borrowingFeeUsd: 0n,
      fundingFeeUsd: 0n,
      swapProfitFeeUsd: 0n,
      swapUiFeeUsd: 0n,
      uiFeeUsd: values.uiFeeUsd,
      pnlUsd: 0n,
      totalPendingImpactDeltaUsd: values.totalPendingImpactDeltaUsd,
    });

    values.payedOutputUsd = totalFeesUsd;

    return values;
  }

  const estimatedCollateralUsd = convertToUsd(
    position.collateralAmount,
    collateralToken.decimals,
    values.collateralPrice
  )!;

  values.isFullClose = isStoredTrigger
    ? values.sizeDeltaUsd >= position.sizeInUsd
    : marketInfo.tradeMath === "gmsol"
      ? getIsGmsolFullSizeClose(position, values.sizeDeltaUsd, minPositionSizeUsd)
      : getIsFullClose({
          position,
          sizeDeltaUsd: values.sizeDeltaUsd,
          indexPrice: values.indexPrice,
          remainingCollateralUsd: estimatedCollateralUsd,
          minCollateralUsd,
          minPositionSizeUsd,
        });

  if (values.isFullClose) {
    values.sizeDeltaUsd = position.sizeInUsd;
  }

  values.sizeDeltaInTokens = getDecreasePositionSizeDeltaInTokens({
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    sizeDeltaUsd: values.sizeDeltaUsd,
    isLong: position.isLong,
  });

  // PNL
  values.estimatedPnl = getPositionPnlUsd({
    marketInfo,
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    markPrice: values.indexPrice,
    isLong,
    cappedPnlHistory: position,
  });

  values.realizedPnl = bigMath.mulDiv(values.estimatedPnl, values.sizeDeltaInTokens, position.sizeInTokens);
  if (marketInfo.tradeMath === "gmsol") {
    values.realizedPnl = getGmsolUsdAmount(values.realizedPnl);
  }
  values.realizedPnlPercentage =
    estimatedCollateralUsd !== 0n ? getBasisPoints(values.realizedPnl, estimatedCollateralUsd) : 0n;
  values.estimatedPnlPercentage =
    estimatedCollateralUsd !== 0n ? getBasisPoints(values.estimatedPnl, estimatedCollateralUsd) : 0n;

  applyAcceptablePrice({
    position,
    marketInfo,
    isLong,
    isTrigger,
    fixedAcceptablePriceImpactBps,
    acceptablePriceImpactBuffer,
    values,
    isSetAcceptablePriceImpactEnabled,
  });

  // Profit
  let profitUsd = 0n;
  if (values.realizedPnl > 0) {
    profitUsd = profitUsd + values.realizedPnl;
  }
  if (values.totalPendingImpactDeltaUsd > 0) {
    profitUsd = profitUsd + values.totalPendingImpactDeltaUsd;
  }
  let settledProfitAmount = 0n;
  if (marketInfo.tradeMath === "gmsol" && profitUsd > 0n) {
    settledProfitAmount =
      convertToTokenAmount(bigMath.max(values.realizedPnl, 0n), pnlToken.decimals, pnlToken.prices.maxPrice)! +
      convertToTokenAmount(
        bigMath.max(values.totalPendingImpactDeltaUsd, 0n),
        pnlToken.decimals,
        pnlToken.prices.maxPrice
      )!;
    profitUsd = convertToUsd(settledProfitAmount, pnlToken.decimals, pnlToken.prices.maxPrice)!;
  }
  const profitAmount = useExecutionSettlement
    ? getMarketProfitAmountInCollateralToken({
        profitUsd,
        pnlToken,
        collateralToken,
        decreaseSwapType: values.decreaseSwapType,
      })
    : convertToTokenAmount(profitUsd, collateralToken.decimals, values.collateralPrice)!;

  // Fees
  const positionFeeInfo = getPositionFee(
    marketInfo,
    values.sizeDeltaUsd,
    values.balanceWasImproved,
    userReferralInfo,
    undefined,
    proDiscountFactor,
    feeDiscountFactor
  );
  values.positionFeeUsd = positionFeeInfo.positionFeeUsd;
  values.feeDiscountUsd = positionFeeInfo.discountUsd;
  values.uiFeeUsd = applyFactor(values.sizeDeltaUsd, uiFeeFactor);
  values.borrowingFeeUsd = position.pendingBorrowingFeesUsd;

  values.fundingFeeUsd =
    isStoredTrigger || marketInfo.tradeMath === "gmsol"
      ? convertToUsd(position.fundingFeeAmount, collateralToken.decimals, values.collateralPrice)!
      : estimateCollateralCost(position.pendingFundingFeesUsd, collateralToken, values.collateralPrice).usd;

  const isCollateralSwappedToPnlToken =
    isSingleSettlement && values.decreaseSwapType === DecreasePositionSwapType.SwapCollateralTokenToPnlToken;

  let isProfitSwapReverted = false;

  if (
    profitUsd > 0 &&
    !isCollateralSwappedToPnlToken &&
    (values.decreaseSwapType === DecreasePositionSwapType.SwapPnlTokenToCollateralToken ||
      values.decreaseSwapType === DecreasePositionSwapType.SwapCollateralTokenToPnlToken)
  ) {
    const isSwapToCollateral = values.decreaseSwapType === DecreasePositionSwapType.SwapPnlTokenToCollateralToken;

    const swapProfitStats = getSwapStats({
      marketInfo: isSwapToCollateral ? getMarketInfoAfterProfitPayout({ marketInfo, isLong, profitUsd }) : marketInfo,
      tokenInAddress: isSwapToCollateral ? pnlToken.address : collateralToken.address,
      tokenOutAddress: isSwapToCollateral ? collateralToken.address : pnlToken.address,
      usdIn: profitUsd,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    const isPnlTokenPoolOverCap = isLong
      ? marketInfo.longPoolAmount > marketInfo.maxLongPoolAmount
      : marketInfo.shortPoolAmount > marketInfo.maxShortPoolAmount;

    // a trigger is judged on the pools at signing: if its swap still goes through at execution, the profit pays the
    // costs and the position keeps more collateral, while a pool that only goes over its cap later still over-withdraws
    isProfitSwapReverted =
      isSingleSettlement &&
      isSwapToCollateral &&
      Boolean(swapProfitStats.isOutLiquidity || swapProfitStats.isOutMaxFactor || isPnlTokenPoolOverCap);

    if (!isProfitSwapReverted) {
      values.swapProfitFeeUsd = swapProfitStats.swapFeeUsd - swapProfitStats.priceImpactDeltaUsd;
      values.swapProfitUsdIn = swapProfitStats.usdIn;
      values.swapUiFeeUsd = applyFactor(swapProfitStats.usdIn, uiFeeFactor);
    }
  } else {
    values.swapProfitFeeUsd = 0n;
    values.swapProfitUsdIn = 0n;
  }

  const totalFeesUsd = getTotalFeesUsdForDecrease({
    positionFeeUsd: values.positionFeeUsd,
    borrowingFeeUsd: values.borrowingFeeUsd,
    fundingFeeUsd: values.fundingFeeUsd,
    swapProfitFeeUsd: values.swapProfitFeeUsd,
    swapUiFeeUsd: values.swapUiFeeUsd,
    uiFeeUsd: values.uiFeeUsd,
    pnlUsd: values.realizedPnl,
    totalPendingImpactDeltaUsd: values.totalPendingImpactDeltaUsd,
  });

  const isProfitKeptInPnlToken = getIsProfitKeptInPnlToken({
    pnlToken,
    collateralToken,
    decreaseSwapType: values.decreaseSwapType,
    isProfitSwapReverted,
  });

  const twapPartsCount =
    isTwap && !values.isFullClose && numberOfParts !== undefined && numberOfParts > 1
      ? BigInt(numberOfParts)
      : undefined;

  const gmsolCosts =
    marketInfo.tradeMath === "gmsol"
      ? getGmsolDecreaseCostAmounts({ values, fundingFeeAmount: position.fundingFeeAmount, collateralToken })
      : undefined;
  const costAmount = gmsolCosts
    ? gmsolCosts.reduce((total, amount) => total + amount, 0n)
    : convertToTokenAmount(totalFeesUsd, collateralToken.decimals, values.collateralPrice)!;

  const gmsolPayment =
    gmsolCosts && isProfitKeptInPnlToken
      ? payGmsolCostsFromPnlToken({
          costAmounts: gmsolCosts,
          pnlOutputAmount: settledProfitAmount,
          pnlToken,
          collateralToken,
          collateralPrice: values.collateralPrice,
          remainingCollateralAmount: position.collateralAmount,
        })
      : undefined;
  const payedInfo =
    gmsolPayment ??
    (isProfitKeptInPnlToken
      ? payForCollateralCostBeforePnlTokenProfit({
          costAmount,
          profitUsd,
          pnlToken,
          collateralToken,
          collateralPrice: values.collateralPrice,
          remainingCollateralAmount: position.collateralAmount,
        })
      : twapPartsCount !== undefined
        ? payForTwapPartsCollateralCost({
            numberOfParts: twapPartsCount,
            outputAmount: profitAmount,
            remainingCollateralAmount: position.collateralAmount,
            // gmsol costs are native collateral amounts and include the impact withheld beyond the cap
            ...(gmsolCosts
              ? {
                  cost: costAmount,
                  pendingCost:
                    position.fundingFeeAmount +
                    convertToTokenAmount(values.borrowingFeeUsd, collateralToken.decimals, values.collateralPrice)!,
                  getCostAmount: (amount: bigint) => amount,
                }
              : {
                  cost: totalFeesUsd,
                  pendingCost: values.borrowingFeeUsd + values.fundingFeeUsd,
                  getCostAmount: (usd: bigint) =>
                    convertToTokenAmount(usd, collateralToken.decimals, values.collateralPrice)!,
                }),
          })
        : payForCollateralCostAmount({
            costAmount,
            outputAmount: profitAmount,
            remainingCollateralAmount: position.collateralAmount,
          }));

  values.payedOutputUsd = gmsolPayment
    ? convertToUsd(gmsolPayment.paidPnlOutputAmount, pnlToken.decimals, pnlToken.prices.minPrice)!
    : convertToUsd(payedInfo.paidOutputAmount, collateralToken.decimals, values.collateralPrice)!;
  values.payedRemainingCollateralAmount = payedInfo.paidRemainingCollateralAmount;
  values.payedRemainingCollateralUsd = convertToUsd(
    payedInfo.paidRemainingCollateralAmount,
    collateralToken.decimals,
    values.collateralPrice
  )!;
  values.unpaidCostUsd =
    gmsolPayment?.unpaidCostUsd ??
    convertToUsd(payedInfo.unpaidCostAmount, collateralToken.decimals, values.collateralPrice)!;

  let netCollateralOutputAmount = 0n;
  let netCollateralOutputUsd = 0n;

  // Collateral delta
  if (values.isFullClose) {
    values.collateralDeltaUsd = estimatedCollateralUsd;
    values.collateralDeltaAmount = position.collateralAmount;
    netCollateralOutputAmount = payedInfo.remainingCollateralAmount;
    netCollateralOutputUsd = convertToUsd(netCollateralOutputAmount, collateralToken.decimals, values.collateralPrice)!;
    values.receiveTokenAmount = payedInfo.outputAmount + payedInfo.remainingCollateralAmount;
  } else if (storedCollateralDeltaAmount !== undefined) {
    values.collateralDeltaAmount = storedCollateralDeltaAmount;
    values.collateralDeltaUsd = convertToUsd(
      storedCollateralDeltaAmount,
      collateralToken.decimals,
      values.collateralPrice
    )!;
    // the contract trims the withdrawal by the price impact diff, then caps it at the collateral left after costs
    netCollateralOutputAmount = bigMath.min(
      getCollateralDeltaAmountAfterPriceImpactDiff({
        collateralDeltaAmount: storedCollateralDeltaAmount,
        priceImpactDiffUsd: values.priceImpactDiffUsd,
        collateralToken,
        collateralPrice: values.collateralPrice,
      }),
      payedInfo.remainingCollateralAmount
    );
    netCollateralOutputUsd = convertToUsd(netCollateralOutputAmount, collateralToken.decimals, values.collateralPrice)!;
    values.receiveTokenAmount = payedInfo.outputAmount + netCollateralOutputAmount;
  } else if (p.validatedCollateralWithdrawalAmount !== undefined) {
    netCollateralOutputAmount = p.validatedCollateralWithdrawalAmount;
    netCollateralOutputUsd = convertToUsd(netCollateralOutputAmount, collateralToken.decimals, values.collateralPrice)!;
    values.collateralDeltaAmount = netCollateralOutputAmount;
    values.collateralDeltaUsd = netCollateralOutputUsd;
    values.receiveTokenAmount = payedInfo.outputAmount + netCollateralOutputAmount;
  } else if (
    shouldKeepLeverage &&
    position.sizeInUsd > 0 &&
    estimatedCollateralUsd > 0 &&
    payedInfo.remainingCollateralAmount > 0
  ) {
    const remainingCollateralUsd = convertToUsd(
      payedInfo.remainingCollateralAmount,
      collateralToken.decimals,
      values.collateralPrice
    )!;
    const nextSizeInUsd = position.sizeInUsd - values.sizeDeltaUsd;
    const leverageWithoutPnl = getLeverage({
      sizeInUsd: position.sizeInUsd,
      collateralUsd: estimatedCollateralUsd,
      pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
      pendingFundingFeesUsd: marketInfo.tradeMath === "gmsol" ? values.fundingFeeUsd : position.pendingFundingFeesUsd,
      pnl: undefined,
    });

    values.collateralDeltaUsd =
      /**
       * 1. @see https://app.asana.com/0/1204313444805313/1207549197964321/f
       * 2. leverageWithoutPnl may be zero if sizeInUsd is defaulted to 0n when position not ready yet
       */
      leverageWithoutPnl !== undefined && leverageWithoutPnl !== 0n
        ? remainingCollateralUsd - bigMath.mulDiv(nextSizeInUsd, BASIS_POINTS_DIVISOR_BIGINT, leverageWithoutPnl)
        : 0n;

    if (isSingleSettlement && values.collateralDeltaUsd < 0n) {
      values.collateralDeltaUsd = 0n;
    }

    if (
      marketInfo.tradeMath !== "gmsol" &&
      getIsCollateralWithdrawalCancelled({
        position,
        sizeDeltaUsd: values.sizeDeltaUsd,
        estimatedPnl: values.estimatedPnl,
        remainingCollateralUsd: estimatedCollateralUsd - values.collateralDeltaUsd,
        minCollateralUsd,
      })
    ) {
      values.collateralDeltaUsd = 0n;
    }

    values.collateralDeltaAmount = convertToTokenAmount(
      values.collateralDeltaUsd,
      collateralToken.decimals,
      values.collateralPrice
    )!;
    netCollateralOutputAmount = isSingleSettlement
      ? getCollateralDeltaAmountAfterPriceImpactDiff({
          collateralDeltaAmount: values.collateralDeltaAmount,
          priceImpactDiffUsd: values.priceImpactDiffUsd,
          collateralToken,
          collateralPrice: values.collateralPrice,
        })
      : values.collateralDeltaAmount;
    netCollateralOutputUsd =
      netCollateralOutputAmount === values.collateralDeltaAmount
        ? values.collateralDeltaUsd
        : convertToUsd(netCollateralOutputAmount, collateralToken.decimals, values.collateralPrice)!;

    values.receiveTokenAmount = payedInfo.outputAmount + netCollateralOutputAmount;
  } else {
    values.collateralDeltaUsd = 0n;
    values.collateralDeltaAmount = 0n;
    values.receiveTokenAmount = payedInfo.outputAmount;
  }

  if (marketInfo.tradeMath === "gmsol" && !values.isFullClose) {
    const collateralDeltaUsd = convertToUsd(
      values.collateralDeltaAmount,
      collateralToken.decimals,
      values.collateralPrice
    )!;
    const closeState = getGmsolCloseState({
      position: marketInfo === suppliedMarketInfo ? position : { ...position, marketInfo },
      sizeDeltaUsd: values.sizeDeltaUsd,
      indexPrice: values.indexPrice,
      remainingCollateralUsd: estimatedCollateralUsd - collateralDeltaUsd,
      collateralDeltaUsd,
      minCollateralUsd,
      minPositionSizeUsd,
    });
    if (closeState.isFullClose) {
      return getDecreasePositionAmounts({ ...p, closeSizeUsd: position.sizeInUsd });
    }
    if (closeState.shouldCancelWithdrawal) {
      values.collateralDeltaUsd = 0n;
      values.collateralDeltaAmount = 0n;
      netCollateralOutputAmount = 0n;
      netCollateralOutputUsd = 0n;
      values.receiveTokenAmount = payedInfo.outputAmount;
    }
  }

  values.receiveUsd = convertToUsd(values.receiveTokenAmount, collateralToken.decimals, values.collateralPrice)!;

  // SwapCollateralTokenToPnlToken → primaryOutput (pnl token), otherwise → secondaryOutput (collateral token)
  // an EVM trigger pays out the pnl token at its execution price, gmsol already prices its tokens there
  const executionPnlToken =
    isTrigger && marketInfo.tradeMath !== "gmsol"
      ? getTokenAtIndexPrice({ token: pnlToken, collateralToken, indexToken, indexPrice: values.indexPrice, isLong })
      : pnlToken;
  const pnlTokenPrice = executionPnlToken.prices.minPrice;
  const remainingPnlOutputUsd = gmsolPayment
    ? convertToUsd(gmsolPayment.pnlOutputAmount, pnlToken.decimals, pnlTokenPrice)!
    : convertToUsd(payedInfo.outputAmount, collateralToken.decimals, values.collateralPrice) ?? 0n;

  const collateralSwap =
    isCollateralSwappedToPnlToken && netCollateralOutputUsd > 0n
      ? getSwapStats({
          marketInfo: isStoredTrigger
            ? getMarketInfoWithOpenInterestDelta({
                marketInfo: getMarketInfoAfterProfitPayout({ marketInfo, isLong, profitUsd }),
                collateralToken,
                isLong,
                sizeDeltaUsd: -values.sizeDeltaUsd,
                sizeDeltaInTokens: -values.sizeDeltaInTokens,
              })
            : marketInfo,
          tokenInAddress: collateralToken.address,
          tokenOutAddress: pnlToken.address,
          usdIn: netCollateralOutputUsd,
          shouldApplyPriceImpact: true,
          swapPricingType: SwapPricingType.Swap,
        })
      : undefined;
  const isCollateralSwapReverted =
    isStoredTrigger &&
    (collateralSwap?.isOutLiquidity || collateralSwap?.isOutCapacity || collateralSwap?.isOutMaxFactor);

  if (
    (values.decreaseSwapType === DecreasePositionSwapType.NoSwap || isProfitSwapReverted || isCollateralSwapReverted) &&
    !getIsEquivalentTokens(pnlToken, collateralToken)
  ) {
    values.primaryOutput = {
      tokenAddress: pnlToken.address,
      amount:
        gmsolPayment?.pnlOutputAmount ??
        convertToTokenAmount(remainingPnlOutputUsd, pnlToken.decimals, pnlTokenPrice) ??
        0n,
      usd: remainingPnlOutputUsd,
    };
    values.secondaryOutput = {
      tokenAddress: collateralToken.address,
      amount: netCollateralOutputAmount,
      usd: netCollateralOutputUsd,
    };
    if (gmsolPayment) values.receiveUsd = remainingPnlOutputUsd + netCollateralOutputUsd;
  } else if (isCollateralSwappedToPnlToken) {
    values.swapProfitFeeUsd = collateralSwap ? collateralSwap.swapFeeUsd - collateralSwap.priceImpactDeltaUsd : 0n;
    values.swapProfitUsdIn = collateralSwap?.usdIn ?? 0n;
    values.swapUiFeeUsd = applyFactor(values.swapProfitUsdIn, uiFeeFactor);

    const swappedOutputUsd = bigMath.max(netCollateralOutputUsd - values.swapProfitFeeUsd - values.swapUiFeeUsd, 0n);

    values.receiveUsd = remainingPnlOutputUsd + swappedOutputUsd;
    values.receiveTokenAmount = convertToTokenAmount(
      values.receiveUsd,
      collateralToken.decimals,
      values.collateralPrice
    )!;
    values.primaryOutput = {
      tokenAddress: pnlToken.address,
      amount:
        (gmsolPayment?.pnlOutputAmount ??
          convertToTokenAmount(remainingPnlOutputUsd, pnlToken.decimals, pnlTokenPrice) ??
          0n) + (convertToTokenAmount(swappedOutputUsd, pnlToken.decimals, executionPnlToken.prices.maxPrice) ?? 0n),
      usd: values.receiveUsd,
    };
    values.secondaryOutput = { tokenAddress: collateralToken.address, amount: 0n, usd: 0n };
  } else if (values.decreaseSwapType === DecreasePositionSwapType.SwapCollateralTokenToPnlToken) {
    values.primaryOutput = {
      tokenAddress: pnlToken.address,
      amount:
        (convertToTokenAmount(remainingPnlOutputUsd, pnlToken.decimals, pnlTokenPrice) ?? 0n) +
        (convertToTokenAmount(
          values.receiveUsd - remainingPnlOutputUsd,
          pnlToken.decimals,
          executionPnlToken.prices.maxPrice
        ) ?? 0n),
      usd: values.receiveUsd,
    };
    values.secondaryOutput = { tokenAddress: collateralToken.address, amount: 0n, usd: 0n };
  } else {
    values.primaryOutput = { tokenAddress: pnlToken.address, amount: 0n, usd: 0n };
    values.secondaryOutput = {
      tokenAddress: collateralToken.address,
      amount: values.receiveTokenAmount,
      usd: values.receiveUsd,
    };
  }

  return values;
}

function getIsGmsolFullSizeClose(position: PositionInfoLoaded, sizeDeltaUsd: bigint, minPositionSizeUsd: bigint) {
  return (
    sizeDeltaUsd >= position.sizeInUsd ||
    position.sizeInUsd - sizeDeltaUsd < minPositionSizeUsd ||
    getDecreasePositionSizeDeltaInTokens({ ...position, sizeDeltaUsd }) >= position.sizeInTokens
  );
}

function getGmsolCloseState(p: Parameters<typeof getIsFullClose>[0] & { collateralDeltaUsd: bigint }): {
  isFullClose: boolean;
  shouldCancelWithdrawal: boolean;
} {
  const { position, sizeDeltaUsd, indexPrice, collateralDeltaUsd } = p;
  const minPositionSizeUsd = position.marketInfo.minPositionSizeUsd ?? p.minPositionSizeUsd;
  if (getIsGmsolFullSizeClose(position, sizeDeltaUsd, minPositionSizeUsd)) {
    return { isFullClose: true, shouldCancelWithdrawal: false };
  }
  const pnl = getPositionPnlUsd({
    marketInfo: position.marketInfo,
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    markPrice: indexPrice,
    isLong: position.isLong,
  });
  const realizedPnl = getGmsolUsdAmount(bigMath.mulDiv(pnl, sizeDeltaUsd, position.sizeInUsd));
  let remainingCollateralUsd = p.remainingCollateralUsd + bigMath.min(realizedPnl, 0n);
  const minCollateralForLeverage = getGmsolUsdAmount(
    applyFactor(position.sizeInUsd - sizeDeltaUsd, getMinCollateralFactorForPosition(position, -sizeDeltaUsd))
  );
  const shouldCancelWithdrawal = remainingCollateralUsd < minCollateralForLeverage;
  if (shouldCancelWithdrawal) {
    remainingCollateralUsd += collateralDeltaUsd;
  }
  return {
    isFullClose:
      remainingCollateralUsd + pnl - realizedPnl < (position.marketInfo.minCollateralUsd ?? p.minCollateralUsd),
    shouldCancelWithdrawal,
  };
}

function getIsCollateralWithdrawalCancelled(p: {
  position: PositionInfoLoaded;
  sizeDeltaUsd: bigint;
  estimatedPnl: bigint;
  remainingCollateralUsd: bigint;
  minCollateralUsd: bigint;
}): boolean {
  const { position, sizeDeltaUsd, estimatedPnl, minCollateralUsd } = p;
  const realizedPnl = bigMath.mulDiv(estimatedPnl, sizeDeltaUsd, position.sizeInUsd);
  const remainingCollateralUsd = p.remainingCollateralUsd + bigMath.min(realizedPnl, 0n);
  const minCollateralUsdForLeverage = applyFactor(
    position.sizeInUsd - sizeDeltaUsd,
    getMinCollateralFactorForPosition(position, -sizeDeltaUsd)
  );

  return (
    remainingCollateralUsd < minCollateralUsdForLeverage ||
    remainingCollateralUsd + estimatedPnl - realizedPnl < minCollateralUsd
  );
}

export function getIsFullClose(p: {
  position: PositionInfoLoaded;
  sizeDeltaUsd: bigint;
  indexPrice: bigint;
  remainingCollateralUsd: bigint;
  minCollateralUsd: bigint;
  minPositionSizeUsd: bigint;
}): boolean {
  if (p.position.marketInfo.tradeMath === "gmsol") {
    return getGmsolCloseState({
      ...p,
      collateralDeltaUsd: bigMath.max(p.position.collateralUsd - p.remainingCollateralUsd, 0n),
    }).isFullClose;
  }
  const { position, sizeDeltaUsd, indexPrice, remainingCollateralUsd, minCollateralUsd, minPositionSizeUsd } = p;
  const { marketInfo, isLong } = position;

  if (position.sizeInUsd - sizeDeltaUsd < expandDecimals(1, USD_DECIMALS)) {
    return true;
  }

  const estimatedPnl = getPositionPnlUsd({
    marketInfo,
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    markPrice: indexPrice,
    isLong,
    cappedPnlHistory: position,
  });

  const realizedPnl = bigMath.mulDiv(estimatedPnl, sizeDeltaUsd, position.sizeInUsd);

  const estimatedRemainingPnl = estimatedPnl - realizedPnl;

  if (realizedPnl < 0) {
    const estimatedRemainingCollateralUsd = remainingCollateralUsd - realizedPnl;

    let minCollateralFactor = isLong
      ? marketInfo.minCollateralFactorForOpenInterestLong
      : marketInfo.minCollateralFactorForOpenInterestShort;

    const minCollateralFactorForMarket = marketInfo.minCollateralFactor;

    if (minCollateralFactorForMarket > minCollateralFactor) {
      minCollateralFactor = minCollateralFactorForMarket;
    }

    const minCollateralUsdForLeverage = applyFactor(position.sizeInUsd, minCollateralFactor);
    const willCollateralBeSufficient = estimatedRemainingCollateralUsd >= minCollateralUsdForLeverage;

    if (!willCollateralBeSufficient) {
      if (
        estimatedRemainingCollateralUsd + estimatedRemainingPnl < minCollateralUsd ||
        position.sizeInUsd - sizeDeltaUsd < minPositionSizeUsd
      ) {
        return true;
      }
    }
  }

  return false;
}

export function getMinCollateralUsdForLeverage(position: PositionInfoLoaded, openInterestDelta: bigint) {
  const minCollateralFactor = getMinCollateralFactorForPosition(position, openInterestDelta);
  const minCollateralUsd = applyFactor(position.sizeInUsd, minCollateralFactor);
  return position.marketInfo.tradeMath === "gmsol" ? getGmsolUsdAmount(minCollateralUsd) : minCollateralUsd;
}

export function getMinRequiredCollateralUsdForPosition(p: {
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  position: PositionInfoLoaded;
  minCollateralUsd: bigint | undefined;
  userReferralInfo: UserReferralInfo | undefined;
}): bigint {
  const { position, minCollateralUsd: suppliedMinCollateralUsd, userReferralInfo } = p;
  const minCollateralUsd =
    position.marketInfo.tradeMath === "gmsol"
      ? position.marketInfo.minCollateralUsd ?? suppliedMinCollateralUsd
      : suppliedMinCollateralUsd;

  const minCollateralUsdForLeverage = getMinCollateralUsdForLeverage(position, 0n);
  let minRequiredNextCollateralUsd = minCollateralUsdForLeverage;

  if (minCollateralUsd !== undefined && minCollateralUsd > minRequiredNextCollateralUsd) {
    minRequiredNextCollateralUsd = minCollateralUsd;
  }

  const minCollateralUsdForLiquidationPrice = getMinCollateralUsdForLiquidationPrice({
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    marketInfo: position.marketInfo,
    pendingImpactAmount: position.pendingImpactAmount,
    minCollateralUsd: minCollateralUsd ?? 0n,
    proDiscountFactor: p.proDiscountFactor,
    feeDiscountFactor: p.feeDiscountFactor,
    pnl: position.pnl,
    isLong: position.isLong,
    userReferralInfo,
  });

  if (minCollateralUsdForLiquidationPrice > minRequiredNextCollateralUsd) {
    minRequiredNextCollateralUsd = minCollateralUsdForLiquidationPrice;
  }

  return (
    minRequiredNextCollateralUsd + (position.pendingBorrowingFeesUsd ?? 0n) + (position.pendingFundingFeesUsd ?? 0n)
  );
}

export function getMaxWithdrawAmount(p: {
  position: PositionInfoLoaded;
  minCollateralUsd: bigint | undefined;
  collateralPrice: bigint | undefined;
  collateralDecimals: number | undefined;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
}): bigint {
  const {
    position,
    minCollateralUsd: suppliedMinCollateralUsd,
    collateralPrice,
    collateralDecimals,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
  } = p;
  const minCollateralUsd =
    position.marketInfo.tradeMath === "gmsol"
      ? position.marketInfo.minCollateralUsd ?? suppliedMinCollateralUsd
      : suppliedMinCollateralUsd;

  const minRequiredCollateralUsd = getMinRequiredCollateralUsdForPosition({
    proDiscountFactor,
    feeDiscountFactor: p.feeDiscountFactor,
    position,
    minCollateralUsd,
    userReferralInfo,
  });

  const remainingPositionMarginState = getResultingPositionMarginState({
    marketInfo: position.marketInfo,
    collateralToken: position.collateralToken,
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    collateralAmount: position.remainingCollateralAmount,
    pendingImpactAmount: position.pendingImpactAmount,
    minCollateralUsd: minCollateralUsd ?? 0n,
    isLong: position.isLong,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    shouldValidateMinCollateralUsd: false,
    cappedPnlHistory: position,
  });

  const maxAllowedLeverage = getMaxAllowedLeverage({
    marketAddress: position.marketInfo.marketTokenAddress,
    minCollateralFactor: position.marketInfo.minCollateralFactor,
    minCollateralFactorForLiquidation: position.marketInfo.minCollateralFactorForLiquidation,
    positionFeeFactorForBalanceWasNotImproved: position.marketInfo.positionFeeFactorForBalanceWasNotImproved,
  });

  if (maxAllowedLeverage <= 0) {
    return 0n;
  }

  const minCollateralUsdForMaxAllowedLeverage = roundUpDivision(
    position.sizeInUsd * BASIS_POINTS_DIVISOR_BIGINT,
    BigInt(maxAllowedLeverage)
  );

  const maxWithdrawUsd = bigMath.min(
    position.collateralUsd - minRequiredCollateralUsd,
    remainingPositionMarginState.remainingCollateralUsd - remainingPositionMarginState.minCollateralUsdForLeverage,
    position.remainingCollateralUsd - minCollateralUsdForMaxAllowedLeverage
  );

  if (maxWithdrawUsd <= 0n) {
    return 0n;
  }

  return convertToTokenAmount(maxWithdrawUsd, collateralDecimals, collateralPrice) ?? 0n;
}

function getMarketProfitAmountInCollateralToken(p: {
  profitUsd: bigint;
  pnlToken: TokenData;
  collateralToken: TokenData;
  decreaseSwapType: DecreasePositionSwapType;
}) {
  const { profitUsd, pnlToken, collateralToken, decreaseSwapType } = p;

  if (getIsEquivalentTokens(pnlToken, collateralToken)) {
    return convertToTokenAmount(profitUsd, collateralToken.decimals, pnlToken.prices.maxPrice) ?? 0n;
  }

  if (decreaseSwapType === DecreasePositionSwapType.SwapPnlTokenToCollateralToken) {
    return (
      convertToTokenAmount(
        getPnlTokenProfitValueUsd(profitUsd, pnlToken),
        collateralToken.decimals,
        collateralToken.prices.maxPrice
      ) ?? 0n
    );
  }

  return convertToTokenAmount(profitUsd, collateralToken.decimals, collateralToken.prices.minPrice) ?? 0n;
}

function getPnlTokenProfitValueUsd(profitUsd: bigint, pnlToken: TokenData) {
  const profitInPnlToken = convertToTokenAmount(profitUsd, pnlToken.decimals, pnlToken.prices.maxPrice);

  return convertToUsd(profitInPnlToken, pnlToken.decimals, pnlToken.prices.minPrice) ?? 0n;
}

export function getIsProfitKeptInPnlToken(p: {
  pnlToken: TokenData;
  collateralToken: TokenData;
  decreaseSwapType: DecreasePositionSwapType;
  isProfitSwapReverted?: boolean;
}) {
  return (
    !getIsEquivalentTokens(p.pnlToken, p.collateralToken) &&
    (p.decreaseSwapType !== DecreasePositionSwapType.SwapPnlTokenToCollateralToken || Boolean(p.isProfitSwapReverted))
  );
}

function getMarketInfoAfterProfitPayout(p: { marketInfo: MarketInfo; isLong: boolean; profitUsd: bigint }): MarketInfo {
  const { marketInfo, isLong, profitUsd } = p;
  const pnlToken = isLong ? marketInfo.longToken : marketInfo.shortToken;
  const payoutAmount = convertToTokenAmount(profitUsd, pnlToken.decimals, pnlToken.prices.maxPrice)!;

  return isLong
    ? { ...marketInfo, longPoolAmount: marketInfo.longPoolAmount - payoutAmount }
    : { ...marketInfo, shortPoolAmount: marketInfo.shortPoolAmount - payoutAmount };
}

export function getCollateralDeltaAmountAfterPriceImpactDiff(p: {
  collateralDeltaAmount: bigint;
  priceImpactDiffUsd: bigint;
  collateralToken: TokenData;
  /** the collateral price at execution, the current min price by default */
  collateralPrice?: bigint;
}) {
  const { collateralDeltaAmount, priceImpactDiffUsd, collateralToken } = p;

  if (collateralDeltaAmount <= 0n || priceImpactDiffUsd <= 0n) {
    return collateralDeltaAmount;
  }

  const priceImpactDiffAmount =
    convertToTokenAmount(
      priceImpactDiffUsd,
      collateralToken.decimals,
      p.collateralPrice ?? collateralToken.prices.minPrice
    ) ?? 0n;

  return collateralDeltaAmount > priceImpactDiffAmount ? collateralDeltaAmount - priceImpactDiffAmount : 0n;
}

function getGmsolDecreaseCostAmounts(p: {
  values: DecreasePositionAmounts;
  fundingFeeAmount: bigint;
  collateralToken: TokenData;
}) {
  const { values, fundingFeeAmount, collateralToken } = p;
  const getAmount = (usd: bigint) => convertToTokenAmount(usd, collateralToken.decimals, values.collateralPrice)!;
  const getRoundedUpAmount = (usd: bigint) =>
    usd > 0n ? roundUpDivision(usd * expandDecimals(1, collateralToken.decimals), values.collateralPrice) : 0n;

  return [
    fundingFeeAmount,
    getRoundedUpAmount(-values.realizedPnl),
    getAmount(values.positionFeeUsd) + getAmount(values.borrowingFeeUsd) + getAmount(values.swapProfitFeeUsd),
    getRoundedUpAmount(-values.totalPendingImpactDeltaUsd),
    getRoundedUpAmount(values.priceImpactDiffUsd),
  ];
}

function payGmsolCostsFromPnlToken(p: {
  costAmounts: bigint[];
  pnlOutputAmount: bigint;
  pnlToken: TokenData;
  collateralToken: TokenData;
  collateralPrice: bigint;
  remainingCollateralAmount: bigint;
}) {
  let remainingCollateralAmount = p.remainingCollateralAmount;
  let pnlOutputAmount = p.pnlOutputAmount;
  let unpaidCostUsd = 0n;
  for (const costAmount of p.costAmounts) {
    const paid = payForCollateralCostAmount({ costAmount, outputAmount: 0n, remainingCollateralAmount });
    remainingCollateralAmount = paid.remainingCollateralAmount;
    const pnlCost = bigMath.mulDiv(
      paid.unpaidCostAmount,
      p.collateralPrice * expandDecimals(1, p.pnlToken.decimals),
      p.pnlToken.prices.minPrice * expandDecimals(1, p.collateralToken.decimals)
    );
    if (pnlCost > pnlOutputAmount) {
      unpaidCostUsd = convertToUsd(pnlCost - pnlOutputAmount, p.pnlToken.decimals, p.pnlToken.prices.minPrice)!;
      pnlOutputAmount = 0n;
      break;
    }
    pnlOutputAmount -= pnlCost;
  }
  const outputUsd = convertToUsd(pnlOutputAmount, p.pnlToken.decimals, p.pnlToken.prices.minPrice)!;
  return {
    outputAmount: convertToTokenAmount(outputUsd, p.collateralToken.decimals, p.collateralPrice)!,
    remainingCollateralAmount,
    paidOutputAmount: 0n,
    paidRemainingCollateralAmount: p.remainingCollateralAmount - remainingCollateralAmount,
    unpaidCostAmount: roundUpDivision(unpaidCostUsd * expandDecimals(1, p.collateralToken.decimals), p.collateralPrice),
    unpaidCostUsd,
    pnlOutputAmount,
    paidPnlOutputAmount: p.pnlOutputAmount - pnlOutputAmount,
  };
}

function payForCollateralCostBeforePnlTokenProfit(p: {
  costAmount: bigint;
  profitUsd: bigint;
  pnlToken: TokenData;
  collateralToken: TokenData;
  collateralPrice: bigint;
  remainingCollateralAmount: bigint;
}) {
  const { costAmount, profitUsd, pnlToken, collateralToken, collateralPrice, remainingCollateralAmount } = p;

  const collateralPayedInfo = payForCollateralCostAmount({
    costAmount,
    outputAmount: 0n,
    remainingCollateralAmount,
  });

  const costAfterCollateralUsd = convertToUsd(
    collateralPayedInfo.unpaidCostAmount,
    collateralToken.decimals,
    collateralPrice
  )!;
  const profitValueUsd = getPnlTokenProfitValueUsd(profitUsd, pnlToken);
  const paidFromProfitUsd = bigMath.min(profitValueUsd, costAfterCollateralUsd);

  return {
    outputAmount: convertToTokenAmount(profitValueUsd - paidFromProfitUsd, collateralToken.decimals, collateralPrice)!,
    remainingCollateralAmount: collateralPayedInfo.remainingCollateralAmount,
    paidOutputAmount: convertToTokenAmount(paidFromProfitUsd, collateralToken.decimals, collateralPrice)!,
    paidRemainingCollateralAmount: collateralPayedInfo.paidRemainingCollateralAmount,
    unpaidCostAmount: convertToTokenAmount(
      costAfterCollateralUsd - paidFromProfitUsd,
      collateralToken.decimals,
      collateralPrice
    )!,
  };
}

function payForTwapPartsCollateralCost(p: {
  numberOfParts: bigint;
  cost: bigint;
  pendingCost: bigint;
  getCostAmount: (cost: bigint) => bigint;
  outputAmount: bigint;
  remainingCollateralAmount: bigint;
}) {
  const { numberOfParts, cost, pendingCost, getCostAmount, outputAmount, remainingCollateralAmount } = p;

  const partCost = (cost - pendingCost) / numberOfParts;
  const partOutputAmount = outputAmount / numberOfParts;

  const firstPart = payForCollateralCostAmount({
    costAmount: getCostAmount(pendingCost + partCost),
    outputAmount: partOutputAmount,
    remainingCollateralAmount,
  });

  const otherParts = payForCollateralCostAmount({
    costAmount: getCostAmount(cost - pendingCost - partCost),
    outputAmount: outputAmount - partOutputAmount,
    remainingCollateralAmount: firstPart.remainingCollateralAmount,
  });

  return {
    outputAmount: firstPart.outputAmount + otherParts.outputAmount,
    remainingCollateralAmount: otherParts.remainingCollateralAmount,
    paidOutputAmount: firstPart.paidOutputAmount + otherParts.paidOutputAmount,
    paidRemainingCollateralAmount: firstPart.paidRemainingCollateralAmount + otherParts.paidRemainingCollateralAmount,
    unpaidCostAmount: firstPart.unpaidCostAmount + otherParts.unpaidCostAmount,
  };
}

export function payForCollateralCost(p: {
  initialCostUsd: bigint;
  collateralToken: TokenData;
  collateralPrice: bigint;
  outputAmount: bigint;
  remainingCollateralAmount: bigint;
}) {
  const { initialCostUsd, collateralToken, collateralPrice, outputAmount, remainingCollateralAmount } = p;

  return payForCollateralCostAmount({
    costAmount: convertToTokenAmount(initialCostUsd, collateralToken.decimals, collateralPrice)!,
    outputAmount,
    remainingCollateralAmount,
  });
}

function payForCollateralCostAmount(p: {
  costAmount: bigint;
  outputAmount: bigint;
  remainingCollateralAmount: bigint;
}) {
  const { costAmount, outputAmount, remainingCollateralAmount } = p;

  const values = {
    outputAmount: BigInt(outputAmount),
    remainingCollateralAmount: BigInt(remainingCollateralAmount),
    paidOutputAmount: 0n,
    paidRemainingCollateralAmount: 0n,
    unpaidCostAmount: 0n,
  };

  let remainingCostAmount = costAmount;

  if (remainingCostAmount == 0n) {
    return values;
  }

  if (values.outputAmount > 0) {
    if (values.outputAmount > remainingCostAmount) {
      values.outputAmount = values.outputAmount - remainingCostAmount;
      values.paidOutputAmount = remainingCostAmount;
      remainingCostAmount = 0n;
    } else {
      remainingCostAmount = remainingCostAmount - values.outputAmount;
      values.paidOutputAmount = values.outputAmount;
      values.outputAmount = 0n;
    }
  }

  if (remainingCostAmount == 0n) {
    return values;
  }

  if (values.remainingCollateralAmount > remainingCostAmount) {
    values.remainingCollateralAmount = values.remainingCollateralAmount - remainingCostAmount;
    values.paidRemainingCollateralAmount = remainingCostAmount;
    remainingCostAmount = 0n;
  } else {
    remainingCostAmount = remainingCostAmount - remainingCollateralAmount;
    values.paidRemainingCollateralAmount = values.remainingCollateralAmount;
    values.remainingCollateralAmount = 0n;
  }

  values.unpaidCostAmount = remainingCostAmount;

  return values;
}

function applyAcceptablePrice(p: {
  position: PositionInfoLoaded | undefined;
  marketInfo: MarketInfo;
  isLong: boolean;
  isTrigger: boolean;
  fixedAcceptablePriceImpactBps?: bigint;
  acceptablePriceImpactBuffer?: number;
  values: DecreasePositionAmounts;
  isSetAcceptablePriceImpactEnabled: boolean;
}) {
  const {
    position,
    marketInfo,
    isLong,
    values,
    isTrigger,
    fixedAcceptablePriceImpactBps,
    acceptablePriceImpactBuffer,
    isSetAcceptablePriceImpactEnabled,
  } = p;

  // an EVM trigger executes at its trigger price, so the contract values the close and pending impact there; gmsol
  // already prices its index token there
  const impactMarketInfo =
    isTrigger && marketInfo.tradeMath !== "gmsol"
      ? {
          ...marketInfo,
          indexToken: {
            ...marketInfo.indexToken,
            prices: { minPrice: values.indexPrice, maxPrice: values.indexPrice },
          },
        }
      : marketInfo;

  const acceptablePriceInfo = getAcceptablePriceInfo({
    marketInfo: impactMarketInfo,
    isIncrease: false,
    isLimit: marketInfo.tradeMath === "gmsol" && isTrigger,
    isLong,
    indexPrice: values.indexPrice,
    sizeDeltaUsd: values.sizeDeltaUsd,
    sizeDeltaInTokens: values.sizeDeltaInTokens,
    positionSizeInUsd: position?.sizeInUsd,
    positionSizeInTokens: position?.sizeInTokens,
  });

  values.acceptablePrice = acceptablePriceInfo.acceptablePrice;
  values.acceptablePriceDeltaBps = acceptablePriceInfo.acceptablePriceDeltaBps;
  values.balanceWasImproved = acceptablePriceInfo.balanceWasImproved;

  const totalImpactValues = getNetPriceImpactDeltaUsdForDecrease({
    marketInfo: impactMarketInfo,
    sizeInUsd: position?.sizeInUsd ?? 0n,
    pendingImpactAmount: position?.pendingImpactAmount ?? 0n,
    sizeDeltaUsd: values.sizeDeltaUsd,
    priceImpactDeltaUsd: acceptablePriceInfo.priceImpactDeltaUsd,
  });

  values.closePriceImpactDeltaUsd = acceptablePriceInfo.priceImpactDeltaUsd;
  values.totalPendingImpactDeltaUsd = totalImpactValues.totalImpactDeltaUsd;
  values.proportionalPendingImpactDeltaUsd = totalImpactValues.proportionalPendingImpactDeltaUsd;
  values.priceImpactDiffUsd = totalImpactValues.priceImpactDiffUsd;

  if (isTrigger) {
    if (!isSetAcceptablePriceImpactEnabled || values.triggerOrderType === OrderType.StopLossDecrease) {
      values.acceptablePrice = isLong ? 0n : MaxUint256;
    } else {
      let maxNegativePriceImpactBps = fixedAcceptablePriceImpactBps;
      values.recommendedAcceptablePriceDeltaBps = getDefaultAcceptablePriceImpactBps({
        isIncrease: false,
        isLong,
        indexPrice: values.indexPrice,
        sizeDeltaUsd: values.sizeDeltaUsd,
        priceImpactDeltaUsd: values.closePriceImpactDeltaUsd,
        acceptablePriceImpactBuffer: acceptablePriceImpactBuffer || DEFAULT_ACCEPTABLE_PRICE_IMPACT_BUFFER,
        executionPrice: acceptablePriceInfo.acceptablePrice,
      });

      if (maxNegativePriceImpactBps === undefined) {
        maxNegativePriceImpactBps = values.recommendedAcceptablePriceDeltaBps;
      }

      const triggerAcceptablePriceInfo = getAcceptablePriceInfo({
        marketInfo,
        isIncrease: false,
        isLimit: marketInfo.tradeMath === "gmsol",
        isLong,
        indexPrice: values.indexPrice,
        sizeDeltaUsd: values.sizeDeltaUsd,
        maxNegativePriceImpactBps,
        sizeDeltaInTokens: values.sizeDeltaInTokens,
      });

      values.acceptablePrice = triggerAcceptablePriceInfo.acceptablePrice;
      values.acceptablePriceDeltaBps = triggerAcceptablePriceInfo.acceptablePriceDeltaBps;
    }
  }

  return values;
}

export function estimateCollateralCost(baseUsd: bigint, collateralToken: TokenData, collateralPrice: bigint) {
  const amount = convertToTokenAmount(baseUsd, collateralToken.decimals, collateralToken.prices.minPrice)!;
  const usd = convertToUsd(amount, collateralToken.decimals, collateralPrice)!;

  return {
    amount,
    usd,
  };
}

export function getTotalFeesUsdForDecrease({
  positionFeeUsd,
  borrowingFeeUsd,
  fundingFeeUsd,
  swapProfitFeeUsd,
  swapUiFeeUsd,
  uiFeeUsd,
  pnlUsd,
  totalPendingImpactDeltaUsd,
}: {
  positionFeeUsd: bigint;
  borrowingFeeUsd: bigint;
  fundingFeeUsd: bigint;
  swapProfitFeeUsd: bigint;
  swapUiFeeUsd: bigint;
  uiFeeUsd: bigint;
  pnlUsd: bigint;
  totalPendingImpactDeltaUsd: bigint;
}) {
  const negativePriceImpactUsd = totalPendingImpactDeltaUsd < 0 ? bigMath.abs(totalPendingImpactDeltaUsd) : 0n;
  const negativePnlUsd = pnlUsd < 0 ? bigMath.abs(pnlUsd) : 0n;

  const totalFeesUsd =
    positionFeeUsd +
    borrowingFeeUsd +
    fundingFeeUsd +
    swapProfitFeeUsd +
    swapUiFeeUsd +
    uiFeeUsd +
    negativePnlUsd +
    negativePriceImpactUsd;

  return totalFeesUsd;
}

export function getNextPositionValuesForDecreaseTrade(p: {
  existingPosition?: PositionInfo;
  marketInfo: MarketInfo;
  collateralToken: TokenData;
  sizeDeltaUsd: bigint;
  sizeDeltaInTokens: bigint;
  realizedPnl: bigint;
  estimatedPnl: bigint;
  collateralDeltaUsd: bigint;
  collateralDeltaAmount: bigint;
  payedRemainingCollateralUsd: bigint;
  payedRemainingCollateralAmount: bigint;
  proportionalPendingImpactDeltaUsd: bigint;
  showPnlInLeverage: boolean;
  isLong: boolean;
  minCollateralUsd: bigint;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  priceImpactDiffUsd?: bigint;
  /** the collateral price at execution, the current min price by default */
  collateralPrice?: bigint;
}): NextPositionValues {
  const {
    existingPosition,
    marketInfo: suppliedMarketInfo,
    collateralToken,
    sizeDeltaUsd,
    sizeDeltaInTokens,
    realizedPnl,
    estimatedPnl,
    collateralDeltaUsd,
    collateralDeltaAmount,
    payedRemainingCollateralUsd,
    payedRemainingCollateralAmount,
    showPnlInLeverage,
    proportionalPendingImpactDeltaUsd,
    isLong,
    minCollateralUsd: suppliedMinCollateralUsd,
    userReferralInfo,
    priceImpactDiffUsd,
    collateralPrice = collateralToken.prices.minPrice,
  } = p;
  const marketInfo =
    suppliedMarketInfo.tradeMath === "gmsol" || suppliedMarketInfo.useV221LiquidationImpact
      ? getMarketInfoWithOpenInterestDelta({
          marketInfo: suppliedMarketInfo,
          collateralToken,
          isLong,
          sizeDeltaUsd: -sizeDeltaUsd,
          sizeDeltaInTokens: -sizeDeltaInTokens,
        })
      : suppliedMarketInfo;

  const minCollateralUsd =
    p.marketInfo.tradeMath === "gmsol"
      ? p.marketInfo.minCollateralUsd ?? suppliedMinCollateralUsd
      : suppliedMinCollateralUsd;

  const executedCollateralDeltaAmount = getCollateralDeltaAmountAfterPriceImpactDiff({
    collateralDeltaAmount,
    // a full close returns the whole collateral, the diff only trims a withdrawal from a position that stays open
    priceImpactDiffUsd: existingPosition && sizeDeltaUsd < existingPosition.sizeInUsd ? priceImpactDiffUsd ?? 0n : 0n,
    collateralToken,
    collateralPrice,
  });
  const executedCollateralDeltaUsd =
    executedCollateralDeltaAmount === collateralDeltaAmount
      ? collateralDeltaUsd
      : convertToUsd(executedCollateralDeltaAmount, collateralToken.decimals, collateralPrice)!;

  const nextSizeUsd = existingPosition ? existingPosition.sizeInUsd - sizeDeltaUsd : 0n;
  const nextSizeInTokens = existingPosition ? existingPosition.sizeInTokens - sizeDeltaInTokens : 0n;

  // the deltas are valued at the execution price, so the existing collateral must be too (index or tracking collateral)
  const existingCollateralUsd = !existingPosition
    ? 0n
    : p.collateralPrice === undefined || p.collateralPrice <= 0n
      ? existingPosition.collateralUsd
      : convertToUsd(existingPosition.collateralAmount, collateralToken.decimals, p.collateralPrice)!;

  let nextCollateralUsd = existingPosition
    ? existingCollateralUsd - executedCollateralDeltaUsd - payedRemainingCollateralUsd
    : 0n;

  if (nextCollateralUsd < 0) {
    nextCollateralUsd = 0n;
  }

  let nextCollateralAmount = existingPosition
    ? existingPosition.collateralAmount - executedCollateralDeltaAmount - payedRemainingCollateralAmount
    : 0n;

  if (nextCollateralAmount < 0) {
    nextCollateralAmount = 0n;
  }

  const nextPnl = estimatedPnl ? estimatedPnl - realizedPnl : 0n;

  const nextPnlPercentage = nextCollateralUsd !== 0n ? getBasisPoints(nextPnl, nextCollateralUsd) : 0n;

  const nextLeverage = getLeverage({
    sizeInUsd: nextSizeUsd,
    collateralUsd: nextCollateralUsd,
    pnl: showPnlInLeverage ? nextPnl : undefined,
    pendingBorrowingFeesUsd: 0n, // deducted on order
    pendingFundingFeesUsd: 0n, // deducted on order
  });

  let nextPendingImpactAmount = existingPosition?.pendingImpactAmount ?? 0n;
  if (existingPosition && marketInfo.useV221LiquidationImpact && marketInfo.tradeMath !== "gmsol") {
    const { proportionalPendingImpactDeltaAmount } = getProportionalPendingImpactValues({
      sizeInUsd: existingPosition.sizeInUsd,
      sizeDeltaUsd,
      pendingImpactAmount: nextPendingImpactAmount,
      indexToken: marketInfo.indexToken,
    });
    nextPendingImpactAmount -= proportionalPendingImpactDeltaAmount;
  }

  const nextLiqPrice = getLiquidationPrice({
    marketInfo,
    collateralToken,
    sizeInTokens: nextSizeInTokens,
    sizeInUsd: nextSizeUsd,
    collateralUsd: nextCollateralUsd,
    collateralAmount: nextCollateralAmount,
    minCollateralUsd,
    userReferralInfo,
    proDiscountFactor: p.proDiscountFactor,
    feeDiscountFactor: p.feeDiscountFactor,
    pendingImpactAmount: nextPendingImpactAmount,
    pendingBorrowingFeesUsd: 0n, // deducted on order
    pendingFundingFeesUsd: 0n, // deducted on order
    isLong: isLong,
    cappedPnlHistory: existingPosition,
  });

  let nextPendingImpactDeltaUsd = 0n;

  if (
    marketInfo.tradeMath !== "gmsol" &&
    existingPosition?.pendingImpactUsd !== undefined &&
    proportionalPendingImpactDeltaUsd !== undefined
  ) {
    const { proportionalPendingImpactDeltaAmount } = getProportionalPendingImpactValues({
      sizeInUsd: existingPosition.sizeInUsd,
      pendingImpactAmount: existingPosition.pendingImpactAmount,
      sizeDeltaUsd,
      indexToken: marketInfo.indexToken,
    });

    // what stays stored is valued at the price of the closed share, the execution price for a trigger
    nextPendingImpactDeltaUsd =
      proportionalPendingImpactDeltaAmount === 0n
        ? existingPosition.pendingImpactUsd - proportionalPendingImpactDeltaUsd
        : bigMath.mulDiv(
            proportionalPendingImpactDeltaUsd,
            existingPosition.pendingImpactAmount - proportionalPendingImpactDeltaAmount,
            proportionalPendingImpactDeltaAmount
          );
  }

  return {
    nextSizeUsd,
    nextSizeInTokens,
    nextCollateralUsd,
    nextLiqPrice,
    nextPnl,
    nextPnlPercentage,
    nextLeverage,
    nextPendingImpactDeltaUsd,
  };
}

export function getDecreaseSwapType(pnlToken: TokenData, collateralToken: TokenData, receiveToken: TokenData) {
  if (getIsEquivalentTokens(pnlToken, collateralToken)) {
    return DecreasePositionSwapType.NoSwap;
  } else if (getIsEquivalentTokens(pnlToken, receiveToken)) {
    return DecreasePositionSwapType.SwapCollateralTokenToPnlToken;
  } else {
    return DecreasePositionSwapType.SwapPnlTokenToCollateralToken;
  }
}

export function isThirdTokenDecreaseSwap(
  pnlToken: TokenData,
  collateralToken: TokenData,
  receiveToken: TokenData
): boolean {
  return (
    !getIsEquivalentTokens(receiveToken, pnlToken) &&
    !getIsEquivalentTokens(receiveToken, collateralToken) &&
    !getIsEquivalentTokens(pnlToken, collateralToken)
  );
}

/**
 * @deprecated prices the whole receive at the pnl token's min price, while the contract pays the swapped collateral at
 * the max price. Route B in getOptimalDecreaseAndSwapAmounts swaps the decrease's primaryOutput.amount instead
 */
export function getCollateralToPnlInternalSwapStats(p: { pnlToken: TokenData; receiveUsd: bigint }): {
  amountOut: bigint;
} {
  const { pnlToken, receiveUsd } = p;

  // Fees already deducted in getDecreasePositionAmounts — convert at oracle price to avoid double-counting
  const amountOut = convertToTokenAmount(receiveUsd, pnlToken.decimals, pnlToken.prices.minPrice) ?? 0n;

  return { amountOut };
}

export function selectBetterDecreaseSwapType(p: { pathAUsdOut: bigint; pathBUsdOut: bigint }): "pathA" | "pathB" {
  return p.pathBUsdOut > p.pathAUsdOut ? "pathB" : "pathA";
}

export function getOptimalDecreaseAndSwapAmounts(p: {
  marketInfo: MarketInfo;
  collateralToken: TokenData;
  isLong: boolean;
  position: PositionInfoLoaded | undefined;
  closeSizeUsd: bigint;
  keepLeverage: boolean;
  triggerPrice?: bigint;
  fixedAcceptablePriceImpactBps?: bigint;
  acceptablePriceImpactBuffer?: number;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  minCollateralUsd: bigint;
  minPositionSizeUsd: bigint;
  uiFeeFactor: bigint;
  triggerOrderType?: DecreasePositionAmounts["triggerOrderType"];
  isSetAcceptablePriceImpactEnabled: boolean;
  receiveToken: TokenData;
  forceDecreaseSwapType?: DecreasePositionSwapType;
  isTwap?: boolean;
  numberOfParts?: number;
  findSwapPath: FindSwapPath;
  findSwapPathFromPnl: FindSwapPath;
  marketsInfoData: MarketsInfoData | undefined;
  chainId: number;
}): {
  decreaseAmounts: DecreasePositionAmounts;
  swapAmounts: SwapAmounts | undefined;
} {
  const {
    marketInfo,
    collateralToken,
    isLong,
    position,
    closeSizeUsd,
    keepLeverage,
    triggerPrice,
    fixedAcceptablePriceImpactBps,
    acceptablePriceImpactBuffer,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    minCollateralUsd: suppliedMinCollateralUsd,
    minPositionSizeUsd: suppliedMinPositionSizeUsd,
    uiFeeFactor: suppliedUiFeeFactor,
    triggerOrderType,
    isSetAcceptablePriceImpactEnabled,
    receiveToken,
    forceDecreaseSwapType,
    isTwap,
    numberOfParts,
    findSwapPath,
    findSwapPathFromPnl,
    marketsInfoData,
    chainId,
  } = p;
  const minCollateralUsd =
    p.marketInfo.tradeMath === "gmsol"
      ? p.marketInfo.minCollateralUsd ?? suppliedMinCollateralUsd
      : suppliedMinCollateralUsd;
  const minPositionSizeUsd =
    p.marketInfo.tradeMath === "gmsol"
      ? p.marketInfo.minPositionSizeUsd ?? suppliedMinPositionSizeUsd
      : suppliedMinPositionSizeUsd;

  const uiFeeFactor = marketInfo.tradeMath === "gmsol" ? 0n : suppliedUiFeeFactor;

  const decreaseBaseParams = {
    marketInfo,
    collateralToken,
    isLong,
    position,
    closeSizeUsd,
    keepLeverage,
    triggerPrice,
    fixedAcceptablePriceImpactBps,
    acceptablePriceImpactBuffer,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    minCollateralUsd,
    minPositionSizeUsd,
    uiFeeFactor,
    triggerOrderType,
    isSetAcceptablePriceImpactEnabled,
    receiveToken,
    isTwap,
    numberOfParts,
  };

  if (forceDecreaseSwapType !== undefined) {
    return {
      decreaseAmounts: getDecreasePositionAmounts({
        ...decreaseBaseParams,
        forceDecreaseSwapType,
      }),
      swapAmounts: undefined,
    };
  }

  const pathADecrease = getDecreasePositionAmounts(decreaseBaseParams);

  const pnlToken = isLong ? marketInfo.longToken : marketInfo.shortToken;
  const shouldSwap = !getIsEquivalentTokens(collateralToken, receiveToken);

  if (!shouldSwap) {
    return { decreaseAmounts: pathADecrease, swapAmounts: undefined };
  }

  const isThirdToken = isThirdTokenDecreaseSwap(pnlToken, collateralToken, receiveToken);

  const pathASwap =
    pathADecrease.receiveTokenAmount > 0n
      ? getSwapAmountsByFromValue({
          tokenIn: collateralToken,
          tokenOut: receiveToken,
          amountIn: pathADecrease.receiveTokenAmount,
          isLimit: false,
          findSwapPath,
          uiFeeFactor,
          marketsInfoData,
          chainId,
          externalSwapQuoteParams: undefined,
          allowSameTokenSwap: false,
        })
      : undefined;

  if (!isThirdToken) {
    return { decreaseAmounts: pathADecrease, swapAmounts: pathASwap };
  }

  // Path B: force internal collateral→pnl swap, then external pnl→receive
  const pathBDecrease = getDecreasePositionAmounts({
    ...decreaseBaseParams,
    forceDecreaseSwapType: DecreasePositionSwapType.SwapCollateralTokenToPnlToken,
  });

  if (pathBDecrease.primaryOutput.usd <= 0n) {
    return { decreaseAmounts: pathADecrease, swapAmounts: pathASwap };
  }

  if (pathBDecrease.primaryOutput.amount <= 0n) {
    return { decreaseAmounts: pathADecrease, swapAmounts: pathASwap };
  }

  // the decrease already swapped the collateral to the pnl token at its max price, as the contract pays it out
  const pathBSwap = getSwapAmountsByFromValue({
    tokenIn: pnlToken,
    tokenOut: receiveToken,
    amountIn: pathBDecrease.primaryOutput.amount,
    isLimit: false,
    findSwapPath: findSwapPathFromPnl,
    uiFeeFactor,
    marketsInfoData,
    chainId,
    externalSwapQuoteParams: undefined,
    allowSameTokenSwap: false,
  });

  const winner = selectBetterDecreaseSwapType({
    pathAUsdOut: pathASwap?.usdOut ?? 0n,
    pathBUsdOut: pathBSwap.usdOut,
  });

  if (winner === "pathB") {
    return { decreaseAmounts: pathBDecrease, swapAmounts: pathBSwap };
  }

  return { decreaseAmounts: pathADecrease, swapAmounts: pathASwap };
}
