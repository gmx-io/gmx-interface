import { maxUint256 } from "viem";

import { NATIVE_TOKEN_ADDRESS } from "configs/tokens";
import { bigMath } from "utils/bigmath";
import {
  applySwapImpactWithCap,
  getNextPoolAmountsParams,
  getPriceImpactForSwap,
  getSwapFee,
  GmsolPriceImpactError,
} from "utils/fees";
import { getGmsolMidPrice } from "utils/gmsol";
import {
  getAvailableUsdLiquidityForCollateral,
  getMarketPnl,
  getOppositeCollateral,
  getPoolUsdWithoutPnl,
  getPositiveMarketPnl,
  getTokenPoolType,
} from "utils/markets";
import { MarketInfo, MarketsInfoData } from "utils/markets/types";
import { PRECISION } from "utils/numbers";
import { getByKey } from "utils/objects";
import { SwapPricingType } from "utils/orders/types";
import { convertToTokenAmount, convertToUsd, getContractMidPrice, getMidPrice } from "utils/tokens";
import { SwapPathStats, SwapStats } from "utils/trade/types";

import type { WithdrawnPool } from "./types";

export function getSwapCapacityUsd(marketInfo: MarketInfo, isLong: boolean) {
  const poolAmount = isLong ? marketInfo.longPoolAmount : marketInfo.shortPoolAmount;
  const maxPoolAmount = isLong ? marketInfo.maxLongPoolAmount : marketInfo.maxShortPoolAmount;

  const capacityAmount = maxPoolAmount - poolAmount;
  const token = isLong ? marketInfo.longToken : marketInfo.shortToken;

  const capacityUsd = convertToUsd(capacityAmount, token.decimals, getMidPrice(token.prices))!;

  return capacityUsd;
}

export function getTokenInPoolAmountBeforeWithdrawal(
  withdrawnPool: WithdrawnPool | undefined,
  marketAddress: string,
  tokenInAddress: string
) {
  return withdrawnPool?.marketAddress === marketAddress && withdrawnPool.tokenInAddress === tokenInAddress
    ? withdrawnPool.tokenInPoolAmountBeforeWithdrawal
    : undefined;
}

// A withdrawal's own swap skips the max pool amount while the pool stays within its amount before the withdrawal
// (SwapUtils._shouldSkipMaxPoolAmountValidationForTokenIn)
function getIsSwapOutOfCapacity({
  marketInfo,
  isLong,
  usdInAfterFees,
  poolAmountIn,
  tokenInPoolAmountBeforeWithdrawal,
}: {
  marketInfo: MarketInfo;
  isLong: boolean;
  usdInAfterFees: bigint;
  poolAmountIn: bigint;
  tokenInPoolAmountBeforeWithdrawal: bigint | undefined;
}) {
  if (tokenInPoolAmountBeforeWithdrawal !== undefined) {
    const poolAmount = isLong ? marketInfo.longPoolAmount : marketInfo.shortPoolAmount;
    const maxPoolAmount = isLong ? marketInfo.maxLongPoolAmount : marketInfo.maxShortPoolAmount;
    const nextPoolAmount = poolAmount + poolAmountIn;

    return nextPoolAmount > tokenInPoolAmountBeforeWithdrawal && nextPoolAmount > maxPoolAmount;
  }

  const capacityUsd = getSwapCapacityUsd(marketInfo, isLong);

  return capacityUsd < usdInAfterFees;
}

export function getSwapPathOutputAddresses(p: {
  marketsInfoData: MarketsInfoData;
  initialCollateralAddress: string;
  swapPath: string[];
  wrappedNativeTokenAddress: string;
  shouldUnwrapNativeToken: boolean;
  isIncrease: boolean;
}) {
  const {
    marketsInfoData,
    initialCollateralAddress,
    swapPath,
    wrappedNativeTokenAddress,
    shouldUnwrapNativeToken,
    isIncrease,
  } = p;

  if (swapPath.length === 0) {
    // Increase
    if (isIncrease) {
      // During increase target collateral token is always ERC20 token, it can not be native token.
      // Thus we do not need to check if initial collateral token is wrapped token to unwrap it.
      // So we can safely return initial collateral token address as out token address, when there is no swap path.

      return {
        outTokenAddress: initialCollateralAddress,
        outMarketAddress: undefined,
      };
    }

    // Decrease
    if (shouldUnwrapNativeToken && initialCollateralAddress === wrappedNativeTokenAddress) {
      return {
        outTokenAddress: NATIVE_TOKEN_ADDRESS,
        outMarketAddress: undefined,
      };
    }

    return {
      outTokenAddress: initialCollateralAddress,
      outMarketAddress: undefined,
    };
  }

  const [firstMarketAddress, ...marketAddresses] = swapPath;

  let outMarket = getByKey(marketsInfoData, firstMarketAddress);

  if (!outMarket) {
    return {
      outTokenAddress: undefined,
      outMarketAddress: undefined,
    };
  }

  let outTokenType = getTokenPoolType(outMarket, initialCollateralAddress);
  let outToken = outTokenType === "long" ? outMarket.shortToken : outMarket.longToken;

  for (const marketAddress of marketAddresses) {
    outMarket = getByKey(marketsInfoData, marketAddress);

    if (!outMarket) {
      return {
        outTokenAddress: undefined,
        outMarketAddress: undefined,
      };
    }

    outTokenType = outMarket.longTokenAddress === outToken.address ? "short" : "long";
    outToken = outTokenType === "long" ? outMarket.longToken : outMarket.shortToken;
  }

  let outTokenAddress: string;
  if (isIncrease) {
    // Here swap path is not empty, this means out token came from swapping tokens,
    // thus it can not be native token by design.
    outTokenAddress = outToken.address;
  } else {
    if (shouldUnwrapNativeToken && outToken.address === wrappedNativeTokenAddress) {
      outTokenAddress = NATIVE_TOKEN_ADDRESS;
    } else {
      outTokenAddress = outToken.address;
    }
  }

  return {
    outTokenAddress,
    outMarketAddress: outMarket.marketTokenAddress,
  };
}

export function getSwapPathStats(p: {
  marketsInfoData: MarketsInfoData;
  swapPath: string[];
  initialCollateralAddress: string;
  wrappedNativeTokenAddress: string;
  usdIn: bigint;
  shouldUnwrapNativeToken: boolean;
  shouldApplyPriceImpact: boolean;
  swapPricingType: SwapPricingType;
  withdrawnPool?: WithdrawnPool;
}): SwapPathStats | undefined {
  const {
    marketsInfoData,
    swapPath,
    initialCollateralAddress,
    usdIn,
    shouldUnwrapNativeToken,
    shouldApplyPriceImpact,
    wrappedNativeTokenAddress,
    swapPricingType,
    withdrawnPool,
  } = p;

  if (swapPath.length === 0) {
    return undefined;
  }

  const swapSteps: SwapStats[] = [];

  let stepUsdIn = usdIn;

  let tokenInAddress = initialCollateralAddress;
  let tokenOutAddress = initialCollateralAddress;

  let totalSwapPriceImpactDeltaUsd = 0n;
  let totalSwapFeeUsd = 0n;

  for (let i = 0; i < swapPath.length; i++) {
    const marketAddress = swapPath[i];
    const marketInfo = marketsInfoData[marketAddress];

    if (!marketInfo) {
      return undefined;
    }

    const tokenOut = getOppositeCollateral(marketInfo, tokenInAddress);

    if (!tokenOut) {
      return undefined;
    }

    tokenOutAddress = tokenOut.address;

    if (i === swapPath.length - 1 && shouldUnwrapNativeToken && tokenOutAddress === wrappedNativeTokenAddress) {
      tokenOutAddress = NATIVE_TOKEN_ADDRESS;
    }

    const swapStep = getSwapStats({
      marketInfo,
      tokenInAddress,
      tokenOutAddress,
      usdIn: stepUsdIn,
      shouldApplyPriceImpact,
      swapPricingType,
      // the contract relaxes the limit only for the first market of the path
      tokenInPoolAmountBeforeWithdrawal: getTokenInPoolAmountBeforeWithdrawal(
        i === 0 ? withdrawnPool : undefined,
        marketAddress,
        tokenInAddress
      ),
    });

    tokenInAddress = swapStep.tokenOutAddress;
    // usdOut values the tokens out at the max price, the next market takes them in at the min price like SwapUtils
    stepUsdIn = convertToUsd(swapStep.amountOut, tokenOut.decimals, tokenOut.prices.minPrice)!;

    totalSwapPriceImpactDeltaUsd = totalSwapPriceImpactDeltaUsd + swapStep.priceImpactDeltaUsd;
    totalSwapFeeUsd = totalSwapFeeUsd + swapStep.swapFeeUsd;

    swapSteps.push(swapStep);
  }

  const lastStep = swapSteps[swapSteps.length - 1];
  const targetMarketAddress = lastStep.marketAddress;
  const usdOut = lastStep.usdOut;
  const amountOut = lastStep.amountOut;

  const totalFeesDeltaUsd = 0n - totalSwapFeeUsd + totalSwapPriceImpactDeltaUsd;

  return {
    swapPath,
    tokenInAddress: initialCollateralAddress,
    tokenOutAddress,
    targetMarketAddress,
    swapSteps,
    usdOut,
    amountOut,
    totalSwapFeeUsd,
    totalSwapPriceImpactDeltaUsd,
    totalFeesDeltaUsd,
  };
}

export function getSwapStats(p: {
  marketInfo: MarketInfo;
  tokenInAddress: string;
  tokenOutAddress: string;
  usdIn: bigint;
  shouldApplyPriceImpact: boolean;
  swapPricingType: SwapPricingType;
  tokenInPoolAmountBeforeWithdrawal?: bigint;
}): SwapStats {
  const {
    marketInfo,
    tokenInAddress,
    tokenOutAddress,
    usdIn,
    shouldApplyPriceImpact,
    swapPricingType,
    tokenInPoolAmountBeforeWithdrawal,
  } = p;

  const isWrap = tokenInAddress === NATIVE_TOKEN_ADDRESS;
  const isUnwrap = tokenOutAddress === NATIVE_TOKEN_ADDRESS;
  const isFromLongToShort = getTokenPoolType(marketInfo, tokenInAddress) === "long";

  const tokenIn = isFromLongToShort ? marketInfo.longToken : marketInfo.shortToken;

  const tokenOut = isFromLongToShort ? marketInfo.shortToken : marketInfo.longToken;

  const priceIn = tokenIn.prices.minPrice;
  const priceOut = tokenOut.prices.maxPrice;

  const amountIn = convertToTokenAmount(usdIn, tokenIn.decimals, priceIn)!;

  let priceImpactDeltaUsd: bigint;
  let balanceWasImproved: boolean;

  try {
    const midPriceIn = marketInfo.tradeMath === "gmsol" ? getGmsolMidPrice(tokenIn) : getContractMidPrice(tokenIn);
    const impactUsd = convertToUsd(amountIn, tokenIn.decimals, midPriceIn)!;
    const priceImpactValues = getPriceImpactForSwap(marketInfo, tokenIn, tokenOut, impactUsd, -impactUsd);
    priceImpactDeltaUsd = priceImpactValues.priceImpactDeltaUsd;
    balanceWasImproved = priceImpactValues.balanceWasImproved;
  } catch (e) {
    if (e instanceof GmsolPriceImpactError) {
      throw e;
    }

    // Approximate if the market would be out of capacity
    const swapFeeUsd = getSwapFee(marketInfo, usdIn, false, swapPricingType);
    const usdInAfterFees = usdIn - swapFeeUsd;
    const isOutCapacity = getIsSwapOutOfCapacity({
      marketInfo,
      isLong: isFromLongToShort,
      usdInAfterFees,
      poolAmountIn: amountIn,
      tokenInPoolAmountBeforeWithdrawal,
    });

    return {
      swapFeeUsd: 0n,
      swapFeeAmount: 0n,
      isWrap,
      isUnwrap,
      marketAddress: marketInfo.marketTokenAddress,
      tokenInAddress,
      tokenOutAddress,
      priceImpactDeltaUsd: 0n,
      amountIn,
      amountInAfterFees: amountIn,
      usdIn,
      amountOut: 0n,
      usdOut: 0n,
      isOutLiquidity: true,
      isOutCapacity,
    };
  }

  const swapFeeAmount = getSwapFee(marketInfo, amountIn, balanceWasImproved, swapPricingType);
  const swapFeeUsd = getSwapFee(marketInfo, usdIn, balanceWasImproved, swapPricingType);

  const amountInAfterFees = amountIn - swapFeeAmount;
  const usdInAfterFees = usdIn - swapFeeUsd;

  let usdOut = usdInAfterFees;
  let amountOut = convertToTokenAmount(usdOut, tokenOut.decimals, priceOut)!;

  let cappedImpactDeltaUsd: bigint;
  let poolUsdOut: bigint;
  // counts the whole swap fee, though the part for the fee receiver doesn't stay in the pool
  let poolAmountIn = amountIn;

  if (priceImpactDeltaUsd > 0) {
    const { impactDeltaAmount: positiveImpactAmountTokenOut, cappedDiffUsd } = applySwapImpactWithCap(
      marketInfo,
      tokenOut,
      priceImpactDeltaUsd
    );
    cappedImpactDeltaUsd = convertToUsd(positiveImpactAmountTokenOut, tokenOut.decimals, priceOut)!;
    poolUsdOut = usdInAfterFees;

    // https://github.com/gmx-io/gmx-synthetics/blob/3df10f1eab2734cf1b5f0a5dff12b79cbb19907d/contracts/swap/SwapUtils.sol#L290-L291
    if (cappedDiffUsd > 0) {
      const { impactDeltaAmount: positiveImpactAmountTokenIn } = applySwapImpactWithCap(
        marketInfo,
        tokenIn,
        cappedDiffUsd
      );
      if (positiveImpactAmountTokenIn > 0) {
        const positiveImpactUsdTokenIn = convertToUsd(positiveImpactAmountTokenIn, tokenIn.decimals, priceIn)!;
        cappedImpactDeltaUsd += positiveImpactUsdTokenIn;
        poolUsdOut += positiveImpactUsdTokenIn;
        poolAmountIn += positiveImpactAmountTokenIn;
      }
    }
  } else {
    const { impactDeltaAmount: negativeImpactAmount } = applySwapImpactWithCap(
      marketInfo,
      tokenIn,
      priceImpactDeltaUsd
    );
    cappedImpactDeltaUsd = convertToUsd(negativeImpactAmount, tokenIn.decimals, priceIn)!;
    poolUsdOut = usdInAfterFees + cappedImpactDeltaUsd;
    poolAmountIn += negativeImpactAmount;
  }

  const maxPnlFactorExceededStats = getMaxPnlFactorExceededSwapStats({
    marketInfo,
    isLong: isFromLongToShort,
    usdIn,
    poolAmountOut: convertToTokenAmount(poolUsdOut, tokenOut.decimals, priceOut)!,
    amountIn,
    tokenInAddress,
    tokenOutAddress,
    isWrap,
    isUnwrap,
    swapPricingType,
    tokenInPoolAmountBeforeWithdrawal,
  });

  if (maxPnlFactorExceededStats) {
    return maxPnlFactorExceededStats;
  }

  if (shouldApplyPriceImpact) {
    usdOut = usdOut + cappedImpactDeltaUsd;
  }

  if (usdOut < 0) {
    usdOut = 0n;
  }

  amountOut = convertToTokenAmount(usdOut, tokenOut.decimals, priceOut)!;

  const isOutCapacity = getIsSwapOutOfCapacity({
    marketInfo,
    isLong: isFromLongToShort,
    usdInAfterFees,
    poolAmountIn,
    tokenInPoolAmountBeforeWithdrawal,
  });

  const liquidity = getAvailableUsdLiquidityForCollateral(marketInfo, !isFromLongToShort);

  const isOutLiquidity = liquidity < usdOut;

  return {
    swapFeeUsd,
    swapFeeAmount,
    isWrap,
    isUnwrap,
    marketAddress: marketInfo.marketTokenAddress,
    tokenInAddress,
    tokenOutAddress,
    priceImpactDeltaUsd: cappedImpactDeltaUsd,
    amountIn,
    amountInAfterFees,
    usdIn,
    amountOut,
    usdOut,
    isOutLiquidity,
    isOutCapacity,
  };
}

export function getIsMaxPnlFactorExceededForSwap(p: {
  marketInfo: MarketInfo;
  /**
   * Money in long side and out from short side
   */
  isLong: boolean;
  usdIn: bigint;
  poolAmountOut: bigint;
}): boolean {
  const { marketInfo, isLong, usdIn, poolAmountOut } = p;

  if (marketInfo.tradeMath === "gmsol") {
    return getIsMaxPnlFactorExceededAfterGmsolSwap({ marketInfo, isLong, usdIn });
  }

  const marketInfoAfterSwap = isLong
    ? { ...marketInfo, shortPoolAmount: marketInfo.shortPoolAmount - poolAmountOut }
    : { ...marketInfo, longPoolAmount: marketInfo.longPoolAmount - poolAmountOut };

  return getIsPositivePnlFactorExceeded(marketInfo) || getIsPositivePnlFactorExceeded(marketInfoAfterSwap);
}

/** @deprecated Use getIsMaxPnlFactorExceededForSwap */
export function getIsMaxPnlFactorExceededAfterSwap(p: { marketInfo: MarketInfo; isLong: boolean; usdIn: bigint }) {
  return getIsMaxPnlFactorExceededAfterGmsolSwap(p);
}

function getIsPositivePnlFactorExceeded(marketInfo: MarketInfo): boolean {
  return (
    isPositivePnlFactorExceeded(
      getPositiveMarketPnl(marketInfo, true, false),
      getPoolUsdWithoutPnl(marketInfo, true, "minPrice"),
      marketInfo.maxPnlFactorForWithdrawalsLong
    ) ||
    isPositivePnlFactorExceeded(
      getPositiveMarketPnl(marketInfo, false, false),
      getPoolUsdWithoutPnl(marketInfo, false, "minPrice"),
      marketInfo.maxPnlFactorForWithdrawalsShort
    )
  );
}

function isPositivePnlFactorExceeded(pnl: bigint, poolUsd: bigint, maxFactor: bigint | undefined): boolean {
  return poolUsd > 0n && isSideExceeded(pnl, poolUsd, maxFactor);
}

function getIsMaxPnlFactorExceededAfterGmsolSwap(p: { marketInfo: MarketInfo; isLong: boolean; usdIn: bigint }) {
  const { marketInfo, isLong, usdIn } = p;

  const { nextLongPoolUsd, nextShortPoolUsd } = getNextPoolAmountsParams({
    longToken: marketInfo.longToken,
    shortToken: marketInfo.shortToken,
    longPoolAmount: marketInfo.longPoolAmount,
    shortPoolAmount: marketInfo.shortPoolAmount,
    longDeltaUsd: isLong ? usdIn : usdIn * -1n,
    shortDeltaUsd: isLong ? usdIn * -1n : usdIn,
  });

  // Long side is growing when isLong=true (tokenIn is long), so compare against
  // the deposits cap in that case, and the withdrawals cap when it's shrinking.
  const longPnl = getMarketPnl(marketInfo, true, false);
  const maxLongFactor = isLong ? marketInfo.maxPnlFactorForDepositsLong : marketInfo.maxPnlFactorForWithdrawalsLong;

  const shortPnl = getMarketPnl(marketInfo, false, false);
  const maxShortFactor = isLong ? marketInfo.maxPnlFactorForWithdrawalsShort : marketInfo.maxPnlFactorForDepositsShort;

  return (
    isSideExceeded(longPnl, nextLongPoolUsd, maxLongFactor) ||
    isSideExceeded(shortPnl, nextShortPoolUsd, maxShortFactor)
  );
}

function isSideExceeded(pnl: bigint, nextPoolUsd: bigint, maxFactor: bigint | undefined): boolean {
  // Cap not known yet (fast path before multicall refresh) — skip this side.
  if (maxFactor === undefined) {
    return false;
  }

  if (pnl <= 0n) {
    return false;
  }

  if (nextPoolUsd <= 0n) {
    return true;
  }

  return bigMath.mulDiv(pnl, PRECISION, nextPoolUsd, false) > maxFactor;
}

function getMaxPnlFactorExceededSwapStats(p: {
  marketInfo: MarketInfo;
  /**
   * Money in long side and out from short side
   */
  isLong: boolean;
  usdIn: bigint;
  poolAmountOut: bigint;
  amountIn: bigint;
  tokenInAddress: string;
  tokenOutAddress: string;
  isWrap: boolean;
  isUnwrap: boolean;
  swapPricingType: SwapPricingType;
  tokenInPoolAmountBeforeWithdrawal: bigint | undefined;
}): SwapStats | undefined {
  const {
    marketInfo,
    isLong,
    usdIn,
    poolAmountOut,
    amountIn,
    tokenInAddress,
    tokenOutAddress,
    isWrap,
    isUnwrap,
    swapPricingType,
    tokenInPoolAmountBeforeWithdrawal,
  } = p;

  if (!getIsMaxPnlFactorExceededForSwap({ marketInfo, isLong, usdIn, poolAmountOut })) {
    return undefined;
  }

  const swapFeeUsd = getSwapFee(marketInfo, usdIn, false, swapPricingType);
  const usdInAfterFees = usdIn - swapFeeUsd;
  const isOutCapacity = getIsSwapOutOfCapacity({
    marketInfo,
    isLong,
    usdInAfterFees,
    poolAmountIn: amountIn,
    tokenInPoolAmountBeforeWithdrawal,
  });

  return {
    swapFeeUsd: 0n,
    swapFeeAmount: 0n,
    isWrap,
    isUnwrap,
    marketAddress: marketInfo.marketTokenAddress,
    tokenInAddress,
    tokenOutAddress,
    priceImpactDeltaUsd: 0n,
    amountIn,
    amountInAfterFees: amountIn,
    usdIn,
    amountOut: 0n,
    usdOut: 0n,
    isOutLiquidity: false,
    isOutCapacity,
    isOutMaxFactor: true,
  };
}

export function getMaxSwapPathLiquidity(p: {
  marketsInfoData: MarketsInfoData;
  swapPath: string[];
  initialCollateralAddress: string;
}) {
  const { marketsInfoData, swapPath, initialCollateralAddress } = p;

  if (swapPath.length === 0) {
    return 0n;
  }

  let minMarketLiquidity = maxUint256;
  let tokenInAddress = initialCollateralAddress;

  for (const marketAddress of swapPath) {
    const marketInfo = getByKey(marketsInfoData, marketAddress);

    if (!marketInfo) {
      return 0n;
    }

    const tokenOut = getOppositeCollateral(marketInfo, tokenInAddress);

    if (!tokenOut) {
      return 0n;
    }

    const isTokenOutLong = getTokenPoolType(marketInfo, tokenOut.address) === "long";
    const liquidity = getAvailableUsdLiquidityForCollateral(marketInfo, isTokenOutLong);

    if (liquidity < minMarketLiquidity) {
      minMarketLiquidity = liquidity;
    }

    tokenInAddress = tokenOut.address;
  }

  if (minMarketLiquidity === maxUint256) {
    return 0n;
  }

  return minMarketLiquidity;
}
