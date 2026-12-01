import { zeroHash } from "viem";

import { bigMath } from "utils/bigmath";
import { getGmsolMidPrice, getGmsolUsdAmount } from "utils/gmsol";
import {
  GMSOL_MAX_IMPACT_EXPONENT,
  GMSOL_MAX_SIGNED,
  GMSOL_MAX_UNSIGNED,
  GMSOL_PRECISION,
  GMSOL_PRECISION_SCALE,
} from "utils/gmsol/constants";
import { getGmsolFractionalPower } from "utils/gmsol/numbers";
import { getOpenInterestForBalance, getTokenPoolType } from "utils/markets";
import { MarketInfo } from "utils/markets/types";
import {
  applyExponentFactor,
  applyFactor,
  BASIS_POINTS_DECIMALS,
  expandDecimals,
  getBasisPoints,
  PRECISION,
  PRECISION_DECIMALS,
  roundUpMagnitudeDivision,
} from "utils/numbers";
import { TokenData } from "utils/tokens/types";
import { convertToTokenAmount, convertToTokenAmountForIncrease, convertToUsd, getMidPrice } from "utils/tokens/utils";
import { TradeFees } from "utils/trade/types";

export class GmsolPriceImpactError extends Error {
  override name = "GmsolPriceImpactError";
}

export function getPriceImpactByAcceptablePrice(p: {
  sizeDeltaUsd: bigint;
  acceptablePrice: bigint;
  indexPrice: bigint;
  isLong: boolean;
  isIncrease: boolean;
}) {
  const { sizeDeltaUsd, acceptablePrice, indexPrice: markPrice, isLong, isIncrease } = p;

  const shouldFlipPriceDiff = isIncrease ? !isLong : isLong;

  const priceDelta = (markPrice - acceptablePrice) * (shouldFlipPriceDiff ? -1n : 1n);
  const acceptablePriceDeltaBps = markPrice === 0n ? 0n : getBasisPoints(priceDelta, markPrice);

  const priceImpactDeltaUsd = acceptablePrice === 0n ? 0n : (sizeDeltaUsd * priceDelta) / acceptablePrice;

  const priceImpactDeltaAmount = markPrice === 0n ? 0n : priceImpactDeltaUsd / markPrice;

  return {
    priceImpactDeltaUsd,
    priceImpactDeltaAmount,
    priceDelta,
    acceptablePriceDeltaBps,
  };
}

export function applySwapImpactWithCap(marketInfo: MarketInfo, token: TokenData, priceImpactDeltaUsd: bigint) {
  const tokenPoolType = getTokenPoolType(marketInfo, token.address);

  if (!tokenPoolType) {
    throw new Error(`Token ${token.address} is not a collateral of the market ${marketInfo.marketTokenAddress}`);
  }

  const isLongCollateral = tokenPoolType === "long";
  const price = priceImpactDeltaUsd > 0 ? token.prices.maxPrice : token.prices.minPrice;

  let impactDeltaAmount: bigint;
  let cappedDiffUsd = 0n;

  if (priceImpactDeltaUsd > 0) {
    // round positive impactAmount down, this will be deducted from the swap impact pool for the user
    impactDeltaAmount = convertToTokenAmount(priceImpactDeltaUsd, token.decimals, price)!;

    const maxImpactAmount = isLongCollateral
      ? marketInfo.swapImpactPoolAmountLong
      : marketInfo.swapImpactPoolAmountShort;

    if (impactDeltaAmount > maxImpactAmount) {
      cappedDiffUsd = bigMath.mulDiv(impactDeltaAmount - maxImpactAmount, price, expandDecimals(1, token.decimals));
      impactDeltaAmount = maxImpactAmount;
    }
  } else {
    // round negative impactAmount up, this will be deducted from the user
    impactDeltaAmount = roundUpMagnitudeDivision(priceImpactDeltaUsd * expandDecimals(1, token.decimals), price);
  }

  return { impactDeltaAmount, cappedDiffUsd };
}

export function getCappedPositionImpactUsd(
  marketInfo: MarketInfo,
  sizeDeltaUsd: bigint,
  isLong: boolean,
  isIncrease: boolean,
  opts: { fallbackToZero?: boolean; shouldCapNegativeImpact?: boolean; sizeDeltaInTokens?: bigint } = {}
) {
  if (marketInfo.tradeMath === "gmsol") {
    sizeDeltaUsd = getGmsolUsdAmount(sizeDeltaUsd);
  }
  sizeDeltaUsd = isIncrease ? sizeDeltaUsd : sizeDeltaUsd * -1n;

  const { priceImpactDeltaUsd, balanceWasImproved } = getPriceImpactForPosition(marketInfo, sizeDeltaUsd, isLong, opts);

  if (priceImpactDeltaUsd < 0 && !opts.shouldCapNegativeImpact) {
    return { priceImpactDeltaUsd, balanceWasImproved };
  }

  let cappedImpactUsd = capPositionImpactUsdByMaxPriceImpactFactor(marketInfo, sizeDeltaUsd, priceImpactDeltaUsd);
  if (marketInfo.tradeMath === "gmsol") {
    cappedImpactUsd = capPositionImpactUsdByMaxImpactPool(marketInfo, cappedImpactUsd);
  }

  return {
    priceImpactDeltaUsd: cappedImpactUsd,
    balanceWasImproved,
  };
}

export function capPositionImpactUsdByMaxImpactPool(marketInfo: MarketInfo, positionImpactDeltaUsd: bigint) {
  if (positionImpactDeltaUsd < 0) {
    return positionImpactDeltaUsd;
  }

  const { indexToken } = marketInfo;
  const impactPoolAmount = marketInfo.positionImpactPoolAmount;
  let maxPriceImpactUsdBasedOnImpactPool = convertToUsd(
    impactPoolAmount,
    indexToken.decimals,
    indexToken.prices.minPrice
  )!;

  if (positionImpactDeltaUsd > maxPriceImpactUsdBasedOnImpactPool && marketInfo.tradeMath !== "gmsol") {
    maxPriceImpactUsdBasedOnImpactPool += getMaxLendableImpactUsdAvailable(marketInfo);
  }

  if (positionImpactDeltaUsd > maxPriceImpactUsdBasedOnImpactPool) {
    positionImpactDeltaUsd = maxPriceImpactUsdBasedOnImpactPool;
  }

  return positionImpactDeltaUsd;
}

/** MarketUtils.getMaxLendableUsdAvailable: what the market still lends to pay a positive impact the impact pool lacks */
function getMaxLendableImpactUsdAvailable(marketInfo: MarketInfo) {
  const { longToken, shortToken, indexToken } = marketInfo;
  const poolUsd =
    convertToUsd(marketInfo.longPoolAmount, longToken.decimals, longToken.prices.minPrice)! +
    convertToUsd(marketInfo.shortPoolAmount, shortToken.decimals, shortToken.prices.minPrice)!;
  const maxLendableUsd = bigMath.min(
    applyFactor(poolUsd, marketInfo.maxLendableImpactFactor),
    marketInfo.maxLendableImpactUsd
  );
  const lentUsd = convertToUsd(
    marketInfo.lentPositionImpactPoolAmount,
    indexToken.decimals,
    indexToken.prices.maxPrice
  )!;

  return lentUsd > maxLendableUsd ? 0n : maxLendableUsd - lentUsd;
}

export function capPositionImpactUsdByMaxPriceImpactFactor(
  marketInfo: MarketInfo,
  sizeDeltaUsd: bigint,
  positionImpactDeltaUsd: bigint
) {
  const { maxPositiveImpactFactor, maxNegativeImpactFactor } = getMaxPositionImpactFactors(marketInfo);

  const maxPriceImapctFactor = positionImpactDeltaUsd > 0 ? maxPositiveImpactFactor : maxNegativeImpactFactor;

  const maxImpactUsd = applyFactor(bigMath.abs(sizeDeltaUsd), maxPriceImapctFactor);
  const maxPriceImpactUsdBasedOnMaxPriceImpactFactor =
    marketInfo.tradeMath === "gmsol" ? getGmsolUsdAmount(maxImpactUsd) : maxImpactUsd;

  if (bigMath.abs(positionImpactDeltaUsd) > maxPriceImpactUsdBasedOnMaxPriceImpactFactor) {
    positionImpactDeltaUsd = maxPriceImpactUsdBasedOnMaxPriceImpactFactor * (positionImpactDeltaUsd > 0 ? 1n : -1n);
  }

  return positionImpactDeltaUsd;
}

export function getMaxPositionImpactFactors(marketInfo: MarketInfo) {
  let maxPositiveImpactFactor = marketInfo.maxPositionImpactFactorPositive;
  const maxNegativeImpactFactor = marketInfo.maxPositionImpactFactorNegative;

  if (marketInfo.tradeMath !== "gmsol" && maxPositiveImpactFactor > maxNegativeImpactFactor) {
    maxPositiveImpactFactor = maxNegativeImpactFactor;
  }

  return { maxPositiveImpactFactor, maxNegativeImpactFactor };
}

export function getPriceImpactForPosition(
  marketInfo: MarketInfo,
  sizeDeltaUsd: bigint,
  isLong: boolean,
  opts: { fallbackToZero?: boolean; sizeDeltaInTokens?: bigint } = {}
) {
  if (marketInfo.tradeMath === "gmsol") {
    sizeDeltaUsd = getGmsolUsdAmount(sizeDeltaUsd);
  }
  const longInterestUsd = getOpenInterestForBalance(marketInfo, true);
  const shortInterestUsd = getOpenInterestForBalance(marketInfo, false);

  let effectiveUsdDelta = sizeDeltaUsd;

  if (marketInfo.tradeMath !== "gmsol" && marketInfo.useOpenInterestInTokensForBalance) {
    if (sizeDeltaUsd < 0n && opts.sizeDeltaInTokens === undefined) {
      throw new Error(`Missing sizeDeltaInTokens for token-OI decrease market ${marketInfo.marketTokenAddress}`);
    }

    const midPrice = getMidPrice(marketInfo.indexToken.prices);
    const sizeDeltaInTokens =
      opts.sizeDeltaInTokens ??
      (midPrice > 0n
        ? convertToTokenAmountForIncrease(
            sizeDeltaUsd,
            marketInfo.indexToken.decimals,
            isLong ? marketInfo.indexToken.prices.maxPrice : marketInfo.indexToken.prices.minPrice,
            isLong
          )!
        : 0n);

    effectiveUsdDelta = convertToUsd(sizeDeltaInTokens, marketInfo.indexToken.decimals, midPrice) ?? 0n;

    if (sizeDeltaUsd < 0n && effectiveUsdDelta > 0n) {
      effectiveUsdDelta = -effectiveUsdDelta;
    } else if (sizeDeltaUsd > 0n && effectiveUsdDelta < 0n) {
      effectiveUsdDelta = -effectiveUsdDelta;
    }
  }

  const { currentLongUsd, currentShortUsd, nextLongUsd, nextShortUsd } = getNextOpenInterestParams({
    currentLongUsd: longInterestUsd,
    currentShortUsd: shortInterestUsd,
    usdDelta: effectiveUsdDelta,
    isLong: isLong!,
  });

  const { priceImpactDeltaUsd, balanceWasImproved } = getPriceImpactUsd({
    currentLongUsd,
    currentShortUsd,
    nextLongUsd,
    nextShortUsd,
    factorPositive: marketInfo.positionImpactFactorPositive,
    factorNegative: marketInfo.positionImpactFactorNegative,
    exponentFactorPositive: marketInfo.positionImpactExponentFactorPositive,
    exponentFactorNegative: marketInfo.positionImpactExponentFactorNegative,
    fallbackToZero: opts.fallbackToZero,
    tradeMath: marketInfo.tradeMath,
  });

  if (priceImpactDeltaUsd >= 0n) {
    return {
      priceImpactDeltaUsd,
      balanceWasImproved,
    };
  }

  const { hasVirtualInventory, virtualInventory } = getVirtualInventoryForPositionImpact(marketInfo);

  if (!hasVirtualInventory) {
    return {
      priceImpactDeltaUsd,
      balanceWasImproved,
    };
  }

  const virtualInventoryParams = getNextOpenInterestForVirtualInventory({
    virtualInventory,
    usdDelta: effectiveUsdDelta,
    isLong: isLong!,
  });

  const { priceImpactDeltaUsd: priceImpactUsdForVirtualInventory, balanceWasImproved: virtualBalanceWasImproved } =
    getPriceImpactUsd({
      currentLongUsd: virtualInventoryParams.currentLongUsd,
      currentShortUsd: virtualInventoryParams.currentShortUsd,
      nextLongUsd: virtualInventoryParams.nextLongUsd,
      nextShortUsd: virtualInventoryParams.nextShortUsd,
      factorPositive: marketInfo.positionImpactFactorPositive,
      factorNegative: marketInfo.positionImpactFactorNegative,
      exponentFactorPositive: marketInfo.positionImpactExponentFactorPositive,
      exponentFactorNegative: marketInfo.positionImpactExponentFactorNegative,
      fallbackToZero: opts.fallbackToZero,
      tradeMath: marketInfo.tradeMath,
    });

  if (priceImpactUsdForVirtualInventory < priceImpactDeltaUsd) {
    return {
      priceImpactDeltaUsd: priceImpactUsdForVirtualInventory,
      balanceWasImproved: virtualBalanceWasImproved,
    };
  }

  return {
    priceImpactDeltaUsd,
    balanceWasImproved,
  };
}

function getVirtualInventoryForPositionImpact(marketInfo: MarketInfo) {
  const hasConfiguredVirtualInventory =
    typeof marketInfo.virtualIndexTokenId === "string" ? marketInfo.virtualIndexTokenId !== zeroHash : undefined;

  if (hasConfiguredVirtualInventory === false) {
    return { hasVirtualInventory: false, virtualInventory: 0n };
  }

  let virtualInventory = marketInfo.virtualInventoryForPositions;

  if (marketInfo.tradeMath !== "gmsol" && marketInfo.useOpenInterestInTokensForBalance) {
    if (typeof marketInfo.virtualInventoryForPositionsInTokens !== "bigint") {
      throw new Error(
        `Missing virtualInventoryForPositionsInTokens for token-OI market ${marketInfo.marketTokenAddress}`
      );
    }

    virtualInventory = convertToUsd(
      marketInfo.virtualInventoryForPositionsInTokens,
      marketInfo.indexToken.decimals,
      getMidPrice(marketInfo.indexToken.prices)
    )!;
  }

  return {
    hasVirtualInventory: hasConfiguredVirtualInventory ?? virtualInventory !== 0n,
    virtualInventory,
  };
}

export function getProportionalPendingImpactValues({
  sizeInUsd,
  pendingImpactAmount,
  sizeDeltaUsd,
  indexToken,
}: {
  sizeInUsd: bigint;
  pendingImpactAmount: bigint;
  sizeDeltaUsd: bigint;
  indexToken: TokenData;
}) {
  const proportionalPendingImpactDeltaAmount =
    sizeDeltaUsd !== 0n && sizeInUsd !== 0n
      ? bigMath.mulDiv(pendingImpactAmount, sizeDeltaUsd, sizeInUsd, pendingImpactAmount < 0n)
      : 0n;

  const proportionalPendingImpactDeltaUsd = convertToUsd(
    proportionalPendingImpactDeltaAmount,
    indexToken.decimals,
    proportionalPendingImpactDeltaAmount > 0 ? indexToken.prices.minPrice : indexToken.prices.maxPrice
  )!;

  return { proportionalPendingImpactDeltaAmount, proportionalPendingImpactDeltaUsd };
}

export function getPriceImpactDeltaAmount(indexToken: TokenData, priceImpactDeltaUsd: bigint) {
  if (priceImpactDeltaUsd > 0n) {
    return convertToTokenAmount(priceImpactDeltaUsd, indexToken.decimals, indexToken.prices.maxPrice) ?? 0n;
  }

  if (indexToken.prices.minPrice <= 0n) {
    return 0n;
  }

  return roundUpMagnitudeDivision(
    priceImpactDeltaUsd * expandDecimals(1, indexToken.decimals),
    indexToken.prices.minPrice
  );
}

export function getPriceImpactForSwap(
  marketInfo: MarketInfo,
  tokenA: TokenData,
  tokenB: TokenData,
  usdDeltaTokenA: bigint,
  usdDeltaTokenB: bigint,
  opts: { fallbackToZero?: boolean } = {}
) {
  const tokenAPoolType = getTokenPoolType(marketInfo, tokenA.address);
  const tokenBPoolType = getTokenPoolType(marketInfo, tokenB.address);

  if (
    tokenAPoolType === undefined ||
    tokenBPoolType === undefined ||
    (tokenAPoolType === tokenBPoolType && !marketInfo.isSameCollaterals)
  ) {
    throw new Error(`Invalid tokens to swap ${marketInfo.marketTokenAddress} ${tokenA.address} ${tokenB.address}`);
  }

  const [longToken, shortToken] = tokenAPoolType === "long" ? [tokenA, tokenB] : [tokenB, tokenA];
  const [longDeltaUsd, shortDeltaUsd] =
    tokenAPoolType === "long" ? [usdDeltaTokenA, usdDeltaTokenB] : [usdDeltaTokenB, usdDeltaTokenA];

  const { longPoolUsd, shortPoolUsd, nextLongPoolUsd, nextShortPoolUsd } = getNextPoolAmountsParams({
    longToken,
    shortToken,
    longPoolAmount: marketInfo.longPoolAmount,
    shortPoolAmount: marketInfo.shortPoolAmount,
    longDeltaUsd,
    shortDeltaUsd,
    tradeMath: marketInfo.tradeMath,
  });

  const { priceImpactDeltaUsd, balanceWasImproved } = getPriceImpactUsd({
    currentLongUsd: longPoolUsd,
    currentShortUsd: shortPoolUsd,
    nextLongUsd: nextLongPoolUsd,
    nextShortUsd: nextShortPoolUsd,
    factorPositive: marketInfo.swapImpactFactorPositive,
    factorNegative: marketInfo.swapImpactFactorNegative,
    exponentFactorPositive: marketInfo.swapImpactExponentFactor,
    exponentFactorNegative: marketInfo.swapImpactExponentFactor,
    fallbackToZero: opts.fallbackToZero,
    tradeMath: marketInfo.tradeMath,
  });

  if (priceImpactDeltaUsd >= 0) {
    return {
      priceImpactDeltaUsd,
      balanceWasImproved,
    };
  }

  const virtualInventoryLong = marketInfo.virtualPoolAmountForLongToken;
  const virtualInventoryShort = marketInfo.virtualPoolAmountForShortToken;

  if (virtualInventoryLong <= 0 || virtualInventoryShort <= 0) {
    return {
      priceImpactDeltaUsd,
      balanceWasImproved,
    };
  }

  const virtualInventoryParams = getNextPoolAmountsParams({
    longToken,
    shortToken,
    longPoolAmount: virtualInventoryLong,
    shortPoolAmount: virtualInventoryShort,
    longDeltaUsd,
    shortDeltaUsd,
    tradeMath: marketInfo.tradeMath,
  });

  const { priceImpactDeltaUsd: priceImpactUsdForVirtualInventory, balanceWasImproved: virtualBalanceWasImproved } =
    getPriceImpactUsd({
      currentLongUsd: virtualInventoryParams.longPoolUsd,
      currentShortUsd: virtualInventoryParams.shortPoolUsd,
      nextLongUsd: virtualInventoryParams.nextLongPoolUsd,
      nextShortUsd: virtualInventoryParams.nextShortPoolUsd,
      factorPositive: marketInfo.swapImpactFactorPositive,
      factorNegative: marketInfo.swapImpactFactorNegative,
      exponentFactorPositive: marketInfo.swapImpactExponentFactor,
      exponentFactorNegative: marketInfo.swapImpactExponentFactor,
      fallbackToZero: opts.fallbackToZero,
      tradeMath: marketInfo.tradeMath,
    });

  if (priceImpactUsdForVirtualInventory < priceImpactDeltaUsd!) {
    return {
      priceImpactDeltaUsd: priceImpactUsdForVirtualInventory,
      balanceWasImproved: virtualBalanceWasImproved,
    };
  }

  return {
    priceImpactDeltaUsd,
    balanceWasImproved,
  };
}

/**
 * A positive deposit impact is paid out of the swap impact pool into the market pool, which takes back part of the
 * balance improvement, so the contract prices it again with that rebate included
 * @see https://github.com/gmx-io/gmx-synthetics/blob/973adf75/contracts/pricing/SwapPricingUtils.sol#L122
 */
export function getPriceImpactForDeposit(
  marketInfo: MarketInfo,
  tokenA: TokenData,
  tokenB: TokenData,
  usdDeltaTokenA: bigint,
  usdDeltaTokenB: bigint
) {
  const priceImpactValues = getPriceImpactForSwap(marketInfo, tokenA, tokenB, usdDeltaTokenA, usdDeltaTokenB);
  const totalUsdDelta = usdDeltaTokenA + usdDeltaTokenB;

  if (priceImpactValues.priceImpactDeltaUsd <= 0n || totalUsdDelta === 0n) {
    return priceImpactValues;
  }

  // Each side's rebate is paid in the other token, so it is the other side's share of the impact
  const { priceImpactDeltaUsd } = getPriceImpactForSwap(
    marketInfo,
    tokenA,
    tokenB,
    usdDeltaTokenA + bigMath.mulDiv(priceImpactValues.priceImpactDeltaUsd, usdDeltaTokenB, totalUsdDelta),
    usdDeltaTokenB + bigMath.mulDiv(priceImpactValues.priceImpactDeltaUsd, usdDeltaTokenA, totalUsdDelta)
  );

  return {
    priceImpactDeltaUsd: bigMath.max(priceImpactDeltaUsd, 0n),
    balanceWasImproved: priceImpactValues.balanceWasImproved,
  };
}

function getNextOpenInterestForVirtualInventory(p: { virtualInventory: bigint; usdDelta: bigint; isLong: boolean }) {
  const { virtualInventory, usdDelta, isLong } = p;

  let currentLongUsd = 0n;
  let currentShortUsd = 0n;

  if (virtualInventory > 0) {
    currentShortUsd = virtualInventory;
  } else {
    currentLongUsd = virtualInventory * -1n;
  }

  if (usdDelta < 0) {
    const offset = bigMath.abs(usdDelta);
    currentLongUsd = currentLongUsd + offset;
    currentShortUsd = currentShortUsd + offset;
  }

  return getNextOpenInterestParams({
    currentLongUsd,
    currentShortUsd,
    usdDelta,
    isLong,
  });
}

function getNextOpenInterestParams(p: {
  currentLongUsd: bigint;
  currentShortUsd: bigint;
  usdDelta: bigint;
  isLong: boolean;
}) {
  const { currentLongUsd, currentShortUsd, usdDelta, isLong } = p;

  let nextLongUsd = currentLongUsd;
  let nextShortUsd = currentShortUsd;

  if (isLong) {
    nextLongUsd = usdDelta < 0n && -usdDelta > currentLongUsd ? 0n : currentLongUsd + usdDelta;
  } else {
    nextShortUsd = usdDelta < 0n && -usdDelta > currentShortUsd ? 0n : currentShortUsd + usdDelta;
  }

  return {
    currentLongUsd,
    currentShortUsd,
    nextLongUsd,
    nextShortUsd,
  };
}

export function getNextPoolAmountsParams(p: {
  longToken: TokenData;
  shortToken: TokenData;
  longPoolAmount: bigint;
  shortPoolAmount: bigint;
  longDeltaUsd: bigint;
  shortDeltaUsd: bigint;
  tradeMath?: MarketInfo["tradeMath"];
}) {
  const { longToken, shortToken, longPoolAmount, shortPoolAmount, longDeltaUsd, shortDeltaUsd } = p;

  const longPrice = p.tradeMath === "gmsol" ? getGmsolMidPrice(longToken) : getMidPrice(longToken.prices);
  const shortPrice = p.tradeMath === "gmsol" ? getGmsolMidPrice(shortToken) : getMidPrice(shortToken.prices);

  const longPoolUsd = convertToUsd(longPoolAmount, longToken.decimals, longPrice)!;
  const shortPoolUsd = convertToUsd(shortPoolAmount, shortToken.decimals, shortPrice)!;

  const nextLongPoolUsd = longPoolUsd + longDeltaUsd;
  const nextShortPoolUsd = shortPoolUsd + shortDeltaUsd;

  return {
    longPoolUsd,
    shortPoolUsd,
    nextLongPoolUsd,
    nextShortPoolUsd,
  };
}

/**
 * @see https://github.com/gmx-io/gmx-synthetics/blob/updates/contracts/pricing/SwapPricingUtils.sol
 */
export function getPriceImpactUsd(p: {
  currentLongUsd: bigint;
  currentShortUsd: bigint;
  nextLongUsd: bigint;
  nextShortUsd: bigint;
  factorPositive: bigint;
  factorNegative: bigint;
  exponentFactorPositive: bigint;
  exponentFactorNegative: bigint;
  tradeMath?: MarketInfo["tradeMath"];
  fallbackToZero?: boolean;
}) {
  const { nextLongUsd, nextShortUsd } = p;

  if (nextLongUsd < 0 || nextShortUsd < 0) {
    if (p.fallbackToZero) {
      return {
        priceImpactDeltaUsd: 0n,
        balanceWasImproved: false,
      };
    } else {
      throw new Error("Negative pool amount");
    }
  }

  const currentDiff = bigMath.abs(p.currentLongUsd - p.currentShortUsd);
  const nextDiff = bigMath.abs(nextLongUsd - nextShortUsd);
  const isSameSideRebalance = p.currentLongUsd <= p.currentShortUsd === nextLongUsd <= nextShortUsd;
  const balanceWasImproved = nextDiff < currentDiff;

  let priceImpactDeltaUsd: bigint;

  if (isSameSideRebalance) {
    const hasPositiveImpact = nextDiff < currentDiff;
    const factor = hasPositiveImpact ? p.factorPositive : p.factorNegative;
    const exponentFactor = hasPositiveImpact ? p.exponentFactorPositive : p.exponentFactorNegative;

    priceImpactDeltaUsd = calculateImpactForSameSideRebalance({
      currentDiff,
      nextDiff,
      hasPositiveImpact,
      factor,
      exponentFactor,
      tradeMath: p.tradeMath,
    });
  } else {
    priceImpactDeltaUsd = calculateImpactForCrossoverRebalance({
      currentDiff,
      nextDiff,
      factorPositive: p.factorPositive,
      factorNegative: p.factorNegative,
      exponentFactorPositive: p.exponentFactorPositive,
      exponentFactorNegative: p.exponentFactorNegative,
      tradeMath: p.tradeMath,
    });
  }

  return {
    priceImpactDeltaUsd,
    balanceWasImproved,
  };
}

/**
 *  @see https://github.com/gmx-io/gmx-synthetics/blob/5fd9991ff2c37ae5f24f03bc9c132730b012ebf2/contracts/pricing/PricingUtils.sol
 */
export function calculateImpactForSameSideRebalance(p: {
  currentDiff: bigint;
  nextDiff: bigint;
  hasPositiveImpact: boolean;
  factor: bigint;
  exponentFactor: bigint;
  tradeMath?: MarketInfo["tradeMath"];
}) {
  const { currentDiff, nextDiff, hasPositiveImpact, factor, exponentFactor } = p;

  const currentImpact = applyMarketImpactFactor({
    diff: currentDiff,
    factor,
    exponent: exponentFactor,
    tradeMath: p.tradeMath,
  });
  const nextImpact = applyMarketImpactFactor({
    diff: nextDiff,
    factor,
    exponent: exponentFactor,
    tradeMath: p.tradeMath,
  });

  const deltaDiff = bigMath.abs(currentImpact - nextImpact);

  if (p.tradeMath === "gmsol" && deltaDiff > GMSOL_MAX_SIGNED * GMSOL_PRECISION_SCALE) {
    throw new GmsolPriceImpactError("Solana price impact exceeds native signed range");
  }

  return hasPositiveImpact ? deltaDiff : -deltaDiff;
}

/**
 *  @see  https://github.com/gmx-io/gmx-synthetics/blob/5fd9991ff2c37ae5f24f03bc9c132730b012ebf2/contracts/pricing/PricingUtils.sol
 */
export function calculateImpactForCrossoverRebalance(p: {
  currentDiff: bigint;
  nextDiff: bigint;
  factorPositive: bigint;
  factorNegative: bigint;
  exponentFactorPositive: bigint;
  exponentFactorNegative: bigint;
  tradeMath?: MarketInfo["tradeMath"];
}) {
  const { currentDiff, nextDiff, factorNegative, factorPositive, exponentFactorPositive, exponentFactorNegative } = p;

  const positiveImpact = applyMarketImpactFactor({
    diff: currentDiff,
    factor: factorPositive,
    exponent: exponentFactorPositive,
    tradeMath: p.tradeMath,
  });
  const negativeImpactUsd = applyMarketImpactFactor({
    diff: nextDiff,
    factor: factorNegative,
    exponent: exponentFactorNegative,
    tradeMath: p.tradeMath,
  });

  const deltaDiffUsd = bigMath.abs(positiveImpact - negativeImpactUsd);

  if (p.tradeMath === "gmsol" && deltaDiffUsd > GMSOL_MAX_SIGNED * GMSOL_PRECISION_SCALE) {
    throw new GmsolPriceImpactError("Solana price impact exceeds native signed range");
  }

  return positiveImpact > negativeImpactUsd ? deltaDiffUsd : -deltaDiffUsd;
}

function applyMarketImpactFactor(p: {
  diff: bigint;
  factor: bigint;
  exponent: bigint;
  tradeMath?: MarketInfo["tradeMath"];
}) {
  if (p.tradeMath !== "gmsol") {
    return applyImpactFactor(p.diff, p.factor, p.exponent);
  }

  for (const value of [p.diff, p.factor, p.exponent]) {
    if (value < 0n || value % GMSOL_PRECISION_SCALE !== 0n || value > GMSOL_MAX_UNSIGNED * GMSOL_PRECISION_SCALE) {
      throw new GmsolPriceImpactError("Solana impact input is outside native precision or range");
    }
  }
  const base = bigMath.mulDiv(p.diff, 1n, GMSOL_PRECISION_SCALE);
  const factor = bigMath.mulDiv(p.factor, 1n, GMSOL_PRECISION_SCALE);
  const power = getGmsolImpactPower(base, p.exponent);
  const impact = bigMath.mulDiv(power, factor, GMSOL_PRECISION);
  if (impact > GMSOL_MAX_UNSIGNED) {
    throw new GmsolPriceImpactError("Solana impact factor exceeds native range");
  }
  return impact * GMSOL_PRECISION_SCALE;
}

function getGmsolImpactPower(base: bigint, exponent: bigint) {
  if (base < GMSOL_PRECISION) {
    return 0n;
  }

  if (base === GMSOL_PRECISION || exponent === 0n) {
    return GMSOL_PRECISION;
  }

  const hasFractionalExponent = exponent % PRECISION !== 0n;
  if (hasFractionalExponent) {
    try {
      return getGmsolFractionalPower(base, exponent / GMSOL_PRECISION_SCALE);
    } catch (error) {
      throw new GmsolPriceImpactError(error instanceof Error ? error.message : "Solana fractional power failed");
    }
  }

  if (exponent > GMSOL_MAX_IMPACT_EXPONENT) {
    throw new GmsolPriceImpactError("Solana impact exponent is unsupported for exact calculation");
  }

  let power = GMSOL_PRECISION;
  for (let remaining = exponent; remaining > 0n; remaining -= PRECISION) {
    power = bigMath.mulDiv(power, base, GMSOL_PRECISION);
    if (power > GMSOL_MAX_UNSIGNED) {
      throw new GmsolPriceImpactError("Solana impact power exceeds native range");
    }
  }
  return power;
}

export function applyImpactFactor(diff: bigint, factor: bigint, exponent: bigint) {
  try {
    return applyFactor(applyExponentFactor(diff, exponent), factor);
  } catch {
    return 0n;
  }
}

export function getCappedPriceImpactPercentageFromFees({
  fees,
  isSwap,
}: {
  fees: TradeFees | undefined;
  isSwap: boolean;
}): bigint | undefined {
  if (isSwap) {
    return fees?.swapPriceImpact?.precisePercentage ?? 0n;
  }

  return fees?.positionNetPriceImpact?.precisePercentage ?? 0n;
}

export function getMaxNegativeImpactBps(marketInfo: MarketInfo): bigint {
  const factor = marketInfo.maxPositionImpactFactorNegative;
  return factor / expandDecimals(1, PRECISION_DECIMALS - BASIS_POINTS_DECIMALS);
}
