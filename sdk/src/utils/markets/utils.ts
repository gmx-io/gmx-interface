import { zeroAddress, zeroHash } from "viem";

import type { ContractsChainId } from "configs/chains";
import { isContractsV2_2_1 } from "configs/contracts";
import { BASIS_POINTS_DIVISOR, BASIS_POINTS_DIVISOR_BIGINT } from "configs/factors";
import { UI_MAX_LEVERAGE_BY_MARKET, type MarketConfig as ConfigMarketConfig } from "configs/markets";
import { convertTokenAddress, getTokenVisualMultiplier, NATIVE_TOKEN_ADDRESS } from "configs/tokens";
import type { DayPriceCandle } from "utils/24h/types";
import { bigMath } from "utils/bigmath";
import { applySwapImpactWithCap, getBorrowingFactorPerPeriod, getFundingFactorPerPeriod } from "utils/fees";
import { getGmsolUsdAmount } from "utils/gmsol";
import { applyFactor, expandDecimals, PRECISION } from "utils/numbers";
import { getByKey } from "utils/objects";
import { periodToSeconds } from "utils/time";
import {
  convertToContractTokenPrices,
  convertToUsd,
  getContractMidPrice,
  getIsEquivalentTokens,
  getMidPrice,
} from "utils/tokens";
import type { Token, TokenPrices, TokensData } from "utils/tokens/types";
import type { SwapStats } from "utils/trade/types";

import type {
  ClaimableFundingData,
  ContractMarketPrices,
  LeverageTier,
  Market,
  MarketConfig,
  MarketInfo,
  MarketsData,
  MarketsInfoData,
  MarketTicker,
  MarketValues,
  MarketWithTiers,
  RawMarketConfig,
  RawMarketInfo,
  RawMarketsInfoData,
  RawMarketValues,
} from "./types";

export function getMarketFullName(p: { longToken: Token; shortToken: Token; indexToken: Token; isSpotOnly: boolean }) {
  const { indexToken, longToken, shortToken, isSpotOnly } = p;

  return `${getMarketIndexName({ indexToken, isSpotOnly })} [${getMarketPoolName({ longToken, shortToken })}]`;
}

export function getMarketIndexName(p: ({ indexToken: Token } | { glvToken: Token }) & { isSpotOnly: boolean }) {
  if (p.isSpotOnly) {
    return `SWAP-ONLY`;
  }

  return `${getMarketBaseName(p)}/USD`;
}

export function getMarketBaseName(p: ({ indexToken: Token } | { glvToken: Token }) & { isSpotOnly: boolean }) {
  const { isSpotOnly } = p;

  const firstToken = "indexToken" in p ? p.indexToken : p.glvToken;

  if (isSpotOnly) {
    return `SWAP-ONLY`;
  }

  const prefix = getTokenVisualMultiplier(firstToken);

  return `${prefix}${firstToken.baseSymbol || firstToken.symbol}`;
}

export function getMarketPoolName(p: { longToken: Token; shortToken: Token }, separator = "-") {
  const { longToken, shortToken } = p;

  return `${longToken.symbol}${separator}${shortToken.symbol}`;
}

export function getContractMarketPrices(tokensData: TokensData, market: Market): ContractMarketPrices | undefined {
  const indexToken = getByKey(tokensData, market.indexTokenAddress);
  const longToken = getByKey(tokensData, market.longTokenAddress);
  const shortToken = getByKey(tokensData, market.shortTokenAddress);

  if (!indexToken || !longToken || !shortToken) {
    return undefined;
  }

  return {
    indexTokenPrice: indexToken && convertToContractTokenPrices(indexToken.prices, indexToken.decimals),
    longTokenPrice: longToken && convertToContractTokenPrices(longToken.prices, longToken.decimals),
    shortTokenPrice: shortToken && convertToContractTokenPrices(shortToken.prices, shortToken.decimals),
  };
}

/**
 * Apart from usual cases, returns `long` for single token backed markets.
 */
export function getTokenPoolType(
  marketInfo: {
    longToken: Token;
    shortToken: Token;
  },
  tokenAddress: string
): "long" | "short" | undefined {
  const { longToken, shortToken } = marketInfo;

  if (longToken.address === shortToken.address && tokenAddress === longToken.address) {
    return "long";
  }

  if (tokenAddress === longToken.address || (tokenAddress === NATIVE_TOKEN_ADDRESS && longToken.isWrapped)) {
    return "long";
  }

  if (tokenAddress === shortToken.address || (tokenAddress === NATIVE_TOKEN_ADDRESS && shortToken.isWrapped)) {
    return "short";
  }

  return undefined;
}

export function getPoolUsdWithoutPnl(
  marketInfo: MarketInfo,
  isLong: boolean,
  priceType: "minPrice" | "maxPrice" | "midPrice"
) {
  const poolAmount = isLong ? marketInfo.longPoolAmount : marketInfo.shortPoolAmount;
  const token = isLong ? marketInfo.longToken : marketInfo.shortToken;

  let price: bigint | undefined;

  if (priceType === "minPrice") {
    price = token.prices?.minPrice;
  } else if (priceType === "maxPrice") {
    price = token.prices?.maxPrice;
  } else {
    price = getMidPrice(token.prices);
  }

  return convertToUsd(poolAmount, token.decimals, price)!;
}

export function getCappedPoolPnl(p: { marketInfo: MarketInfo; poolUsd: bigint; poolPnl: bigint; isLong: boolean }) {
  const { marketInfo, poolUsd, poolPnl, isLong } = p;

  if (poolPnl < 0) {
    return poolPnl;
  }

  const maxPnlFactor: bigint = isLong ? marketInfo.maxPnlFactorForTradersLong : marketInfo.maxPnlFactorForTradersShort;
  const maxPnlUsd = applyFactor(poolUsd, maxPnlFactor);
  const maxPnl = marketInfo.tradeMath === "gmsol" ? getGmsolUsdAmount(maxPnlUsd) : maxPnlUsd;

  return poolPnl > maxPnl ? maxPnl : poolPnl;
}

/**
 * Theoretical max leverage derived purely from minCollateralFactor. Does not account for
 * fees or the liquidation safety buffer. Limits collateral deposits on GMX (Solana) only,
 * the EVM contracts check them with the liquidation factor.
 */
const ROUNDING_VALUE = 10000;
function capByUiMaxLeverageOverride(value: number, marketAddress?: string) {
  const uiMaxLeverageOverride = marketAddress ? UI_MAX_LEVERAGE_BY_MARKET[marketAddress] : undefined;

  return uiMaxLeverageOverride === undefined ? value : Math.min(value, uiMaxLeverageOverride * BASIS_POINTS_DIVISOR);
}

export function getMaxLeverageByMinCollateralFactor(minCollateralFactor: bigint | undefined, marketAddress?: string) {
  if (minCollateralFactor === undefined) return capByUiMaxLeverageOverride(100 * BASIS_POINTS_DIVISOR, marketAddress);
  if (minCollateralFactor === 0n) return capByUiMaxLeverageOverride(100 * BASIS_POINTS_DIVISOR, marketAddress);

  const x = bigMath.mulDiv(PRECISION, BASIS_POINTS_DIVISOR_BIGINT, minCollateralFactor);
  const rounded = Math.round(Number(x) / ROUNDING_VALUE) * ROUNDING_VALUE;
  return capByUiMaxLeverageOverride(rounded, marketAddress);
}

const MAX_ALLOWED_LEVERAGE_STEP_BP = 5 * BASIS_POINTS_DIVISOR;
export function getMaxAllowedLeverage({
  marketAddress,
  minCollateralFactor,
  minCollateralFactorForLiquidation,
  positionFeeFactorForBalanceWasNotImproved,
}: {
  marketAddress?: string;
  minCollateralFactor: bigint | undefined;
  minCollateralFactorForLiquidation: bigint | undefined;
  positionFeeFactorForBalanceWasNotImproved: bigint | undefined;
}): number {
  if (
    minCollateralFactor === undefined ||
    minCollateralFactor === 0n ||
    minCollateralFactorForLiquidation === undefined ||
    minCollateralFactorForLiquidation === 0n ||
    positionFeeFactorForBalanceWasNotImproved === undefined
  ) {
    return capByUiMaxLeverageOverride(100 * BASIS_POINTS_DIVISOR, marketAddress);
  }

  const openingDenominator = minCollateralFactor + 2n * positionFeeFactorForBalanceWasNotImproved;
  const openingMaxBp = bigMath.mulDiv(PRECISION, BASIS_POINTS_DIVISOR_BIGINT, openingDenominator);

  const liquidationDenominator = 2n * minCollateralFactorForLiquidation;
  const liquidationMaxBp = bigMath.mulDiv(PRECISION, BASIS_POINTS_DIVISOR_BIGINT, liquidationDenominator);

  const rawMaxBp = bigMath.min(openingMaxBp, liquidationMaxBp);

  const maxAllowedLeverage = Math.floor(Number(rawMaxBp) / MAX_ALLOWED_LEVERAGE_STEP_BP) * MAX_ALLOWED_LEVERAGE_STEP_BP;

  return capByUiMaxLeverageOverride(maxAllowedLeverage, marketAddress);
}

export function getOppositeCollateral(marketInfo: MarketInfo, tokenAddress: string) {
  const poolType = getTokenPoolType(marketInfo, tokenAddress);

  if (poolType === "long") {
    return marketInfo.shortToken;
  }

  if (poolType === "short") {
    return marketInfo.longToken;
  }

  return undefined;
}

export function getOppositeCollateralFromConfig(marketConfig: ConfigMarketConfig, tokenAddress: string) {
  return marketConfig.shortTokenAddress === tokenAddress
    ? marketConfig.longTokenAddress
    : marketConfig.shortTokenAddress;
}

export function getAvailableUsdLiquidityForCollateral(marketInfo: MarketInfo, isLong: boolean) {
  const poolUsd = getPoolUsdWithoutPnl(marketInfo, isLong, "minPrice");

  if (marketInfo.isSpotOnly) {
    return poolUsd;
  }

  const reservedUsd = getReservedUsd(marketInfo, isLong);
  const maxReserveFactor = isLong ? marketInfo.reserveFactorLong : marketInfo.reserveFactorShort;

  if (maxReserveFactor === 0n) {
    return 0n;
  }

  const minPoolUsd = (reservedUsd * PRECISION) / maxReserveFactor;

  const liquidity = poolUsd - minPoolUsd;

  return liquidity;
}

export function getReservedUsd(marketInfo: MarketInfo, isLong: boolean) {
  const { indexToken } = marketInfo;

  if (isLong) {
    return convertToUsd(marketInfo.longInterestInTokens, marketInfo.indexToken.decimals, indexToken.prices.maxPrice)!;
  } else {
    return marketInfo.shortInterestUsd;
  }
}

export function getMarketDivisor({
  longTokenAddress,
  shortTokenAddress,
}: {
  longTokenAddress: string;
  shortTokenAddress: string;
}) {
  return longTokenAddress === shortTokenAddress ? 2n : 1n;
}

export function getOiUsdFromRawValues(
  rawValues: {
    longInterestUsingLongToken: bigint;
    longInterestUsingShortToken: bigint;
    shortInterestUsingLongToken: bigint;
    shortInterestUsingShortToken: bigint;
  },
  marketDivisor: bigint
): Pick<
  MarketInfo,
  | "longInterestUsd"
  | "shortInterestUsd"
  | "longInterestUsdUsingLongToken"
  | "longInterestUsdUsingShortToken"
  | "shortInterestUsdUsingLongToken"
  | "shortInterestUsdUsingShortToken"
> {
  const longInterestUsdUsingLongToken = rawValues.longInterestUsingLongToken / marketDivisor;
  const longInterestUsdUsingShortToken = rawValues.longInterestUsingShortToken / marketDivisor;
  const shortInterestUsdUsingLongToken = rawValues.shortInterestUsingLongToken / marketDivisor;
  const shortInterestUsdUsingShortToken = rawValues.shortInterestUsingShortToken / marketDivisor;

  const longInterestUsd = longInterestUsdUsingLongToken + longInterestUsdUsingShortToken;
  const shortInterestUsd = shortInterestUsdUsingLongToken + shortInterestUsdUsingShortToken;

  return {
    longInterestUsd,
    shortInterestUsd,
    longInterestUsdUsingLongToken,
    longInterestUsdUsingShortToken,
    shortInterestUsdUsingLongToken,
    shortInterestUsdUsingShortToken,
  };
}

export function getOiInTokensFromRawValues(
  rawValues: {
    longInterestInTokensUsingLongToken: bigint;
    longInterestInTokensUsingShortToken: bigint;
    shortInterestInTokensUsingLongToken: bigint;
    shortInterestInTokensUsingShortToken: bigint;
  },
  marketDivisor: bigint
): Pick<
  MarketInfo,
  | "longInterestInTokens"
  | "shortInterestInTokens"
  | "longInterestInTokensUsingLongToken"
  | "longInterestInTokensUsingShortToken"
  | "shortInterestInTokensUsingLongToken"
  | "shortInterestInTokensUsingShortToken"
> {
  const longInterestInTokensUsingLongToken = rawValues.longInterestInTokensUsingLongToken / marketDivisor;
  const longInterestInTokensUsingShortToken = rawValues.longInterestInTokensUsingShortToken / marketDivisor;
  const shortInterestInTokensUsingLongToken = rawValues.shortInterestInTokensUsingLongToken / marketDivisor;
  const shortInterestInTokensUsingShortToken = rawValues.shortInterestInTokensUsingShortToken / marketDivisor;

  const longInterestInTokens = longInterestInTokensUsingLongToken + longInterestInTokensUsingShortToken;
  const shortInterestInTokens = shortInterestInTokensUsingLongToken + shortInterestInTokensUsingShortToken;

  return {
    longInterestInTokens,
    shortInterestInTokens,
    longInterestInTokensUsingLongToken,
    longInterestInTokensUsingShortToken,
    shortInterestInTokensUsingLongToken,
    shortInterestInTokensUsingShortToken,
  };
}

export function getMarketPnl(marketInfo: MarketInfo, isLong: boolean, forMaxPoolValue: boolean) {
  const maximize = !forMaxPoolValue;
  const openInterestUsd = getOpenInterestUsd(marketInfo, isLong);
  const openInterestInTokens = getOpenInterestInTokens(marketInfo, isLong);

  if (
    marketInfo.tradeMath === "gmsol"
      ? openInterestUsd === 0n && openInterestInTokens === 0n
      : openInterestUsd === 0n || openInterestInTokens === 0n
  ) {
    return 0n;
  }

  const price = getPriceForPnl(marketInfo.indexToken.prices, isLong, maximize);

  const openInterestValue = convertToUsd(openInterestInTokens, marketInfo.indexToken.decimals, price)!;
  const pnl = isLong ? openInterestValue - openInterestUsd : openInterestUsd - openInterestValue;

  return pnl;
}

function getMarketPnlByCollateralToken(
  marketInfo: MarketInfo,
  isLong: boolean,
  isLongCollateral: boolean,
  forMaxPoolValue: boolean
) {
  const maximize = !forMaxPoolValue;

  let openInterestUsd: bigint | undefined;
  let openInterestInTokens: bigint | undefined;

  if (isLong) {
    openInterestUsd = isLongCollateral
      ? marketInfo.longInterestUsdUsingLongToken
      : marketInfo.longInterestUsdUsingShortToken;
    openInterestInTokens = isLongCollateral
      ? marketInfo.longInterestInTokensUsingLongToken
      : marketInfo.longInterestInTokensUsingShortToken;
  } else {
    openInterestUsd = isLongCollateral
      ? marketInfo.shortInterestUsdUsingLongToken
      : marketInfo.shortInterestUsdUsingShortToken;
    openInterestInTokens = isLongCollateral
      ? marketInfo.shortInterestInTokensUsingLongToken
      : marketInfo.shortInterestInTokensUsingShortToken;
  }

  if (openInterestUsd === undefined || openInterestInTokens === undefined) {
    return undefined;
  }

  if (
    marketInfo.tradeMath === "gmsol"
      ? openInterestUsd === 0n && openInterestInTokens === 0n
      : openInterestUsd === 0n || openInterestInTokens === 0n
  ) {
    return 0n;
  }

  const price = getPriceForPnl(marketInfo.indexToken.prices, isLong, maximize);
  const openInterestValue = convertToUsd(openInterestInTokens, marketInfo.indexToken.decimals, price)!;

  return isLong ? openInterestValue - openInterestUsd : openInterestUsd - openInterestValue;
}

/**
 * Mirrors MarketUtils.getPositivePnl, the denominator of the per-position pnl cap since v2.2c.
 * Pool value keeps using the net {@link getMarketPnl}. Falls back to it without the collateral split.
 */
export function getPositiveMarketPnl(marketInfo: MarketInfo, isLong: boolean, forMaxPoolValue: boolean) {
  const pnlUsingLongTokenAsCollateral = getMarketPnlByCollateralToken(marketInfo, isLong, true, forMaxPoolValue);
  const pnlUsingShortTokenAsCollateral = getMarketPnlByCollateralToken(marketInfo, isLong, false, forMaxPoolValue);

  if (pnlUsingLongTokenAsCollateral === undefined || pnlUsingShortTokenAsCollateral === undefined) {
    return getMarketPnl(marketInfo, isLong, forMaxPoolValue);
  }

  return (
    (pnlUsingLongTokenAsCollateral > 0 ? pnlUsingLongTokenAsCollateral : 0n) +
    (pnlUsingShortTokenAsCollateral > 0 ? pnlUsingShortTokenAsCollateral : 0n)
  );
}

export function getOpenInterestUsd(marketInfo: MarketInfo, isLong: boolean) {
  return isLong ? marketInfo.longInterestUsd : marketInfo.shortInterestUsd;
}

export function getOpenInterestInTokens(marketInfo: MarketInfo, isLong: boolean) {
  return isLong ? marketInfo.longInterestInTokens : marketInfo.shortInterestInTokens;
}

export function getMarketInfoWithOpenInterestDelta({
  marketInfo,
  collateralToken,
  isLong,
  sizeDeltaUsd,
  sizeDeltaInTokens,
}: {
  marketInfo: MarketInfo;
  collateralToken: Token;
  isLong: boolean;
  sizeDeltaUsd: bigint;
  sizeDeltaInTokens: bigint;
}): MarketInfo {
  if (sizeDeltaUsd === 0n && sizeDeltaInTokens === 0n) {
    return marketInfo;
  }

  const next = isLong
    ? {
        ...marketInfo,
        longInterestUsd: marketInfo.longInterestUsd + sizeDeltaUsd,
        longInterestInTokens: marketInfo.longInterestInTokens + sizeDeltaInTokens,
      }
    : {
        ...marketInfo,
        shortInterestUsd: marketInfo.shortInterestUsd + sizeDeltaUsd,
        shortInterestInTokens: marketInfo.shortInterestInTokens + sizeDeltaInTokens,
      };

  const isLongTokenCollateral = getIsEquivalentTokens(collateralToken, marketInfo.longToken);

  const usdByCollateralKey = isLong
    ? isLongTokenCollateral
      ? "longInterestUsdUsingLongToken"
      : "longInterestUsdUsingShortToken"
    : isLongTokenCollateral
      ? "shortInterestUsdUsingLongToken"
      : "shortInterestUsdUsingShortToken";

  const tokensByCollateralKey = isLong
    ? isLongTokenCollateral
      ? "longInterestInTokensUsingLongToken"
      : "longInterestInTokensUsingShortToken"
    : isLongTokenCollateral
      ? "shortInterestInTokensUsingLongToken"
      : "shortInterestInTokensUsingShortToken";

  const usdByCollateral = marketInfo[usdByCollateralKey];
  const tokensByCollateral = marketInfo[tokensByCollateralKey];

  if (usdByCollateral !== undefined) {
    next[usdByCollateralKey] = usdByCollateral + sizeDeltaUsd;
  }

  if (tokensByCollateral !== undefined) {
    next[tokensByCollateralKey] = tokensByCollateral + sizeDeltaInTokens;
  }

  const hasVirtualInventory =
    typeof marketInfo.virtualIndexTokenId === "string"
      ? marketInfo.virtualIndexTokenId !== zeroHash
      : marketInfo.useOpenInterestInTokensForBalance
        ? marketInfo.virtualInventoryForPositionsInTokens !== 0n
        : marketInfo.virtualInventoryForPositions !== 0n;

  if (hasVirtualInventory) {
    if (marketInfo.tradeMath !== "gmsol" && marketInfo.useOpenInterestInTokensForBalance) {
      next.virtualInventoryForPositionsInTokens =
        marketInfo.virtualInventoryForPositionsInTokens + (isLong ? -sizeDeltaInTokens : sizeDeltaInTokens);
    } else {
      next.virtualInventoryForPositions =
        marketInfo.virtualInventoryForPositions + (isLong ? -sizeDeltaUsd : sizeDeltaUsd);
    }
  }

  return next;
}

/** The market a swap step leaves: the pools and the swap impact pools move as in `SwapUtils._swap`. */
export function getMarketInfoWithSwapDelta(marketInfo: MarketInfo, swapStep: SwapStats): MarketInfo {
  const isLongTokenIn = getTokenPoolType(marketInfo, swapStep.tokenInAddress) === "long";
  const tokenIn = isLongTokenIn ? marketInfo.longToken : marketInfo.shortToken;
  const tokenOut = isLongTokenIn ? marketInfo.shortToken : marketInfo.longToken;

  let poolAmountIn = swapStep.amountInAfterFees;
  let poolAmountOut = swapStep.amountOut;
  let impactPoolDeltaIn = 0n;
  let impactPoolDeltaOut = 0n;

  if (swapStep.priceImpactDeltaUsd > 0n) {
    const { impactDeltaAmount, cappedDiffUsd } = applySwapImpactWithCap(
      marketInfo,
      tokenOut,
      swapStep.priceImpactDeltaUsd
    );
    poolAmountOut -= impactDeltaAmount;
    impactPoolDeltaOut = -impactDeltaAmount;

    if (cappedDiffUsd > 0n) {
      const tokenInImpactAmount = applySwapImpactWithCap(marketInfo, tokenIn, cappedDiffUsd).impactDeltaAmount;
      poolAmountIn += tokenInImpactAmount;
      impactPoolDeltaIn = -tokenInImpactAmount;
    }
  } else if (swapStep.priceImpactDeltaUsd < 0n) {
    const { impactDeltaAmount } = applySwapImpactWithCap(marketInfo, tokenIn, swapStep.priceImpactDeltaUsd);
    poolAmountIn += impactDeltaAmount;
    impactPoolDeltaIn = -impactDeltaAmount;
  }

  const [longDelta, shortDelta] = isLongTokenIn ? [poolAmountIn, -poolAmountOut] : [-poolAmountOut, poolAmountIn];
  const [longImpactDelta, shortImpactDelta] = isLongTokenIn
    ? [impactPoolDeltaIn, impactPoolDeltaOut]
    : [impactPoolDeltaOut, impactPoolDeltaIn];

  const next: MarketInfo = {
    ...marketInfo,
    longPoolAmount: marketInfo.longPoolAmount + longDelta,
    shortPoolAmount: marketInfo.shortPoolAmount + shortDelta,
    swapImpactPoolAmountLong: marketInfo.swapImpactPoolAmountLong + longImpactDelta,
    swapImpactPoolAmountShort: marketInfo.swapImpactPoolAmountShort + shortImpactDelta,
  };

  if (marketInfo.virtualPoolAmountForLongToken > 0n) {
    next.virtualPoolAmountForLongToken = marketInfo.virtualPoolAmountForLongToken + longDelta;
  }

  if (marketInfo.virtualPoolAmountForShortToken > 0n) {
    next.virtualPoolAmountForShortToken = marketInfo.virtualPoolAmountForShortToken + shortDelta;
  }

  return next;
}

export function getOpenInterestForBalance(marketInfo: MarketInfo, isLong: boolean): bigint {
  if (marketInfo.tradeMath !== "gmsol" && marketInfo.useOpenInterestInTokensForBalance) {
    const interestInTokens = isLong ? marketInfo.longInterestInTokens : marketInfo.shortInterestInTokens;
    const indexTokenPrice = getContractMidPrice(marketInfo.indexToken);

    return convertToUsd(interestInTokens, marketInfo.indexToken.decimals, indexTokenPrice)!;
  }

  return isLong ? marketInfo.longInterestUsd : marketInfo.shortInterestUsd;
}

export function getPriceForPnl(prices: TokenPrices, isLong: boolean, maximize: boolean) {
  // for long positions, pick the larger price to maximize pnl
  // for short positions, pick the smaller price to maximize pnl
  if (isLong) {
    return maximize ? prices.maxPrice : prices.minPrice;
  }

  return maximize ? prices.minPrice : prices.maxPrice;
}

export function getIsMarketAvailableForExpressSwaps(marketInfo: MarketInfo) {
  return [marketInfo.indexToken, marketInfo.longToken, marketInfo.shortToken].every(
    (token) => token.hasPriceFeedProvider
  );
}

export function getIsMarketDeprecated(marketInfo: MarketInfo) {
  return (
    marketInfo.maxOpenInterestLong <= expandDecimals(1n, 30) &&
    marketInfo.maxOpenInterestShort <= expandDecimals(1n, 30)
  );
}

export function getMarket24Stats(dayPriceCandle: DayPriceCandle) {
  const open24h = dayPriceCandle.open;
  const high24h = dayPriceCandle.high;
  const low24h = dayPriceCandle.low;
  const close24h = dayPriceCandle.close;
  const priceChange24h = close24h - open24h;
  const priceChangePercent24hBps = open24h !== 0n ? (priceChange24h * BASIS_POINTS_DIVISOR_BIGINT) / open24h : 0n;

  return {
    open24h,
    high24h,
    low24h,
    close24h,
    priceChange24h,
    priceChangePercent24hBps,
  };
}

export function getMarketTicker(marketInfo: MarketInfo, dayPriceCandle: DayPriceCandle): MarketTicker {
  const { minPrice, maxPrice } = marketInfo.indexToken.prices;
  const markPrice = getMidPrice(marketInfo.indexToken.prices);

  const SECONDS_PER_HOUR = BigInt(periodToSeconds(1, "1h"));
  const fundingRateLong = getFundingFactorPerPeriod(marketInfo, true, SECONDS_PER_HOUR);
  const fundingRateShort = getFundingFactorPerPeriod(marketInfo, false, SECONDS_PER_HOUR);
  const borrowingRateLong = getBorrowingFactorPerPeriod(marketInfo, true, SECONDS_PER_HOUR);
  const borrowingRateShort = getBorrowingFactorPerPeriod(marketInfo, false, SECONDS_PER_HOUR);

  const netRateLong = fundingRateLong - borrowingRateLong;
  const netRateShort = fundingRateShort - borrowingRateShort;

  const longInterestInTokens = getOpenInterestInTokens(marketInfo, true);
  const shortInterestInTokens = getOpenInterestInTokens(marketInfo, false);
  const longInterestUsd = getOpenInterestUsd(marketInfo, true);
  const shortInterestUsd = getOpenInterestUsd(marketInfo, false);
  const longInterestUsdMark = convertToUsd(longInterestInTokens, marketInfo.indexToken.decimals, markPrice)!;
  const shortInterestUsdMark = convertToUsd(shortInterestInTokens, marketInfo.indexToken.decimals, markPrice)!;

  const availableLiquidityLong = getAvailableUsdLiquidityForCollateral(marketInfo, true);
  const availableLiquidityShort = getAvailableUsdLiquidityForCollateral(marketInfo, false);

  const poolAmountLongUsd = getPoolUsdWithoutPnl(marketInfo, true, "midPrice");
  const poolAmountShortUsd = getPoolUsdWithoutPnl(marketInfo, false, "midPrice");

  const { high24h, low24h, open24h, close24h, priceChange24h, priceChangePercent24hBps } =
    getMarket24Stats(dayPriceCandle);

  return {
    symbol: marketInfo.name,
    marketTokenAddress: marketInfo.marketTokenAddress,
    minPrice,
    maxPrice,
    markPrice,
    high24h,
    low24h,
    open24h,
    close24h,
    priceChange24h,
    priceChangePercent24hBps,
    longInterestInTokens,
    shortInterestInTokens,
    longInterestUsd,
    shortInterestUsd,
    longInterestUsdMark,
    shortInterestUsdMark,
    availableLiquidityLong,
    availableLiquidityShort,
    poolAmountLongUsd,
    poolAmountShortUsd,
    fundingRateLong,
    fundingRateShort,
    borrowingRateLong,
    borrowingRateShort,
    netRateLong,
    netRateShort,
  };
}

export function composeRawMarketInfo({
  market,
  marketValues,
  marketConfig,
  marketsConstants,
}: {
  market: Market;
  marketValues: MarketValues;
  marketConfig: MarketConfig;
  marketsConstants: { useOpenInterestInTokensForBalance: boolean };
}): RawMarketInfo {
  return {
    ...marketValues,
    ...marketConfig,
    ...market,
    ...marketsConstants,
  };
}

export function composeRawMarketsInfoData({
  marketsAddresses,
  marketsData,
  marketsValuesData,
  marketsConfigsData,
  marketsConstants,
}: {
  marketsAddresses: string[];
  marketsData: MarketsData;
  marketsValuesData: Record<string, MarketValues>;
  marketsConfigsData: Record<string, MarketConfig>;
  marketsConstants: { useOpenInterestInTokensForBalance: boolean };
}): RawMarketsInfoData {
  const data: RawMarketsInfoData = {};

  for (const marketAddress of marketsAddresses) {
    const market = getByKey(marketsData, marketAddress);
    const marketValues = getByKey(marketsValuesData, marketAddress);
    const marketConfig = getByKey(marketsConfigsData, marketAddress);

    if (!market || !marketValues || !marketConfig) {
      continue;
    }

    data[marketAddress] = composeRawMarketInfo({
      market,
      marketValues,
      marketConfig,
      marketsConstants,
    });
  }

  return data;
}

export function mergeMarketsConfigValues(configs: RawMarketConfig[], values: RawMarketValues[]): RawMarketsInfoData {
  const valuesByAddress = new Map(values.map((value) => [value.marketTokenAddress, value]));
  const data: RawMarketsInfoData = {};

  for (const config of configs) {
    const value = valuesByAddress.get(config.marketTokenAddress);
    if (!value) {
      continue;
    }

    const { updatedAt: _updatedAt, ...valueFields } = value;
    data[config.marketTokenAddress] = { ...config, ...valueFields } as RawMarketInfo;
  }

  return data;
}

export function hydrateMarketInfo({
  chainId,
  rawMarketInfo,
  tokensData,
  claimableFundingData,
}: {
  chainId?: ContractsChainId;
  rawMarketInfo: RawMarketInfo;
  tokensData: TokensData;
  claimableFundingData?: ClaimableFundingData[string];
}): MarketInfo | undefined {
  const longToken = getByKey(tokensData, rawMarketInfo.longTokenAddress);
  const shortToken = getByKey(tokensData, rawMarketInfo.shortTokenAddress);
  const indexTokenAddress =
    chainId === undefined
      ? rawMarketInfo.indexTokenAddress
      : convertTokenAddress(chainId, rawMarketInfo.indexTokenAddress, "native");
  const indexToken = getByKey(tokensData, indexTokenAddress);

  if (!longToken || !shortToken || !indexToken) {
    return undefined;
  }

  return {
    ...rawMarketInfo,
    ...(claimableFundingData || {}),
    useV221LiquidationImpact: chainId !== undefined && isContractsV2_2_1(chainId),
    longToken,
    shortToken,
    indexToken,
  };
}

export function composeFullMarketsInfoData({
  chainId,
  marketsAddresses,
  rawMarketsInfoData,
  tokensData,
  claimableFundingData,
}: {
  chainId?: ContractsChainId;
  marketsAddresses: string[];
  rawMarketsInfoData: RawMarketsInfoData;
  tokensData: TokensData;
  claimableFundingData?: ClaimableFundingData;
}): MarketsInfoData {
  const data: MarketsInfoData = {};

  for (const marketAddress of marketsAddresses) {
    const rawMarketInfo = getByKey(rawMarketsInfoData, marketAddress);

    if (!rawMarketInfo) {
      continue;
    }

    const fullMarketInfo = hydrateMarketInfo({
      chainId,
      rawMarketInfo,
      tokensData,
      claimableFundingData: claimableFundingData?.[marketAddress],
    });

    if (fullMarketInfo) {
      data[marketAddress] = fullMarketInfo;
    }
  }

  return data;
}

export function getMarketPositionLimits(
  market: Pick<MarketInfo, "minCollateralUsd" | "minPositionSizeUsd"> | undefined,
  defaults?: Pick<MarketInfo, "minCollateralUsd" | "minPositionSizeUsd">
) {
  return {
    minCollateralUsd: market?.minCollateralUsd ?? defaults?.minCollateralUsd,
    minPositionSizeUsd: market?.minPositionSizeUsd ?? defaults?.minPositionSizeUsd,
  };
}

export function getMarketWithTiers(
  marketInfo: MarketInfo,
  constants: {
    minCollateralUsd: bigint;
    minPositionSizeUsd: bigint;
  }
): MarketWithTiers {
  const maxLeverage = getMaxLeverageByMinCollateralFactor(
    marketInfo.minCollateralFactor,
    marketInfo.marketTokenAddress
  );
  const maxLeverageBigint = BigInt(maxLeverage);

  const leverageTiers: LeverageTier[] = [
    {
      maxLeverage: maxLeverageBigint,
      minCollateralFactor: marketInfo.minCollateralFactor,
      maxPositionSize: undefined,
    },
  ];

  return {
    symbol: marketInfo.name,
    marketTokenAddress: marketInfo.marketTokenAddress,
    indexTokenAddress: marketInfo.indexTokenAddress,
    longTokenAddress: marketInfo.longTokenAddress,
    shortTokenAddress: marketInfo.shortTokenAddress,
    isListed: !marketInfo.isDisabled,
    listingDate: undefined,
    isSpotOnly: marketInfo.isSpotOnly,
    leverageTiers,
    minPositionSizeUsd: marketInfo.minPositionSizeUsd ?? constants.minPositionSizeUsd,
    minCollateralUsd: marketInfo.minCollateralUsd ?? constants.minCollateralUsd,
  };
}

export function getMarketAddressByName(marketsInfoData: MarketsInfoData, name: string): string | undefined {
  const poolMatch = name.match(/\[([^\]]+)\]/);
  if (!poolMatch) {
    return undefined;
  }

  const poolTokens = poolMatch[1].split("-");

  if (poolTokens.length !== 2) {
    return undefined;
  }

  const [longTokenSymbol, shortTokenSymbol] = poolTokens.map((s) => s.trim());

  const isSpotOnly = name.startsWith("SWAP-ONLY");
  let indexTokenSymbol: string | undefined;

  if (!isSpotOnly) {
    const indexMatch = name.match(/^([^/]+)\/USD/);
    if (!indexMatch) {
      return undefined;
    }
    indexTokenSymbol = indexMatch[1].trim();
  }

  for (const [marketAddress, marketInfo] of Object.entries(marketsInfoData)) {
    const matchesLong =
      marketInfo.longToken.symbol === longTokenSymbol || marketInfo.longToken.baseSymbol === longTokenSymbol;
    const matchesShort =
      marketInfo.shortToken.symbol === shortTokenSymbol || marketInfo.shortToken.baseSymbol === shortTokenSymbol;
    const matchesIndex = isSpotOnly
      ? marketInfo.isSpotOnly && marketInfo.indexTokenAddress === zeroAddress
      : (marketInfo.indexToken.symbol === indexTokenSymbol || marketInfo.indexToken.baseSymbol === indexTokenSymbol) &&
        !marketInfo.isSpotOnly;

    if (matchesLong && matchesShort && matchesIndex) {
      return marketAddress;
    }
  }

  return undefined;
}
