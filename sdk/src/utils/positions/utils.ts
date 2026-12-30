import { BASIS_POINTS_DIVISOR_BIGINT } from "configs/factors";
import { bigMath } from "utils/bigmath";
import {
  capPositionImpactUsdByMaxImpactPool,
  capPositionImpactUsdByMaxPriceImpactFactor,
  getMaxPositionImpactFactors,
  getPositionFee,
  getPriceImpactForPosition,
  getProportionalPendingImpactValues,
} from "utils/fees";
import { getGmsolUsdAmount } from "utils/gmsol";
import {
  getCappedPoolPnl,
  getMarketIndexName,
  getMarketPoolName,
  getMarketDivisor,
  getMaxAllowedLeverage,
  getOpenInterestForBalance,
  getOpenInterestUsd,
  getPoolUsdWithoutPnl,
  getPositiveMarketPnl,
  getMarketPnl,
  getPriceForPnl,
} from "utils/markets";
import { Market, MarketInfo } from "utils/markets/types";
import {
  applyExponentFactor,
  applyFactor,
  expandDecimals,
  FLOAT_PRECISION_SQRT,
  getBasisPoints,
  PRECISION,
  roundUpDivision,
  USD_DECIMALS,
} from "utils/numbers";
import { getAcceptablePriceInfo, getMarkPrice } from "utils/prices";
import { UserReferralInfo } from "utils/referrals/types";
import {
  convertToTokenAmount,
  convertToTokenAmountForIncrease,
  convertToUsd,
  getIsEquivalentTokens,
  getIsTokenTrackingPrice,
} from "utils/tokens";
import { Token, TokenData } from "utils/tokens/types";

import { Position, PositionCappedPnlHistory, PositionInfo, PositionInfoLoaded } from "./types";

export function getPositionKey(account: string, marketAddress: string, collateralAddress: string, isLong: boolean) {
  return `${account}:${marketAddress}:${collateralAddress}:${isLong}`;
}

export function parsePositionKey(positionKey: string) {
  const [account, marketAddress, collateralAddress, isLong] = positionKey.split(":");

  return { account, marketAddress, collateralAddress, isLong: isLong === "true" };
}

export function getEntryPrice(p: { sizeInUsd: bigint; sizeInTokens: bigint; indexToken: Token }) {
  const { sizeInUsd, sizeInTokens, indexToken } = p;

  if (sizeInTokens <= 0) {
    return undefined;
  }

  return bigMath.mulDiv(sizeInUsd, expandDecimals(1, indexToken.decimals), sizeInTokens);
}

type PositionPnlParams = {
  marketInfo: MarketInfo;
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  markPrice: bigint;
  isLong: boolean;
  cappedPnlHistory?: PositionCappedPnlHistory;
};

export function getPositionPnlUsd(p: PositionPnlParams) {
  return getCappedPositionPnl(p).pnlUsd;
}

function getCappedPositionPnl(p: PositionPnlParams): { pnlUsd: bigint; isCapped: boolean; isInProfit: boolean } {
  const { marketInfo, sizeInUsd, sizeInTokens, markPrice, isLong } = p;

  const positionValueUsd = getPositionValueUsd({ indexToken: marketInfo.indexToken, sizeInTokens, markPrice });

  const uncappedPnl = isLong ? positionValueUsd - sizeInUsd : sizeInUsd - positionValueUsd;
  let totalPnl = uncappedPnl;

  if (totalPnl <= 0) {
    return { pnlUsd: totalPnl, isCapped: false, isInProfit: false };
  }

  const history = marketInfo.tradeMath === "gmsol" ? undefined : p.cappedPnlHistory;
  const realizedPnlUsd = history?.realizedPnlUsd ?? 0n;
  const realizedUncappedPnlUsd = history?.realizedUncappedPnlUsd ?? 0n;
  const cappedPnlPoolTokenAmount = history?.cappedPnlPoolTokenAmount ?? 0n;

  // 2.2.1 rebuilds the pool as it was before this position's capped closes, so splitting a close can't refresh the cap
  const poolPnl =
    (marketInfo.tradeMath === "gmsol"
      ? getMarketPnl(marketInfo, isLong, false)
      : getPositiveMarketPnl(marketInfo, isLong, false)) +
    bigMath.max(realizedUncappedPnlUsd - realizedPnlUsd, 0n) +
    bigMath.max(realizedPnlUsd, 0n);
  let poolUsd = getPoolUsdWithoutPnl(marketInfo, isLong, "minPrice");

  if (cappedPnlPoolTokenAmount > 0n) {
    const pnlToken = isLong ? marketInfo.longToken : marketInfo.shortToken;
    poolUsd += convertToUsd(
      cappedPnlPoolTokenAmount / getMarketDivisor(marketInfo),
      pnlToken.decimals,
      pnlToken.prices.minPrice
    )!;
  }

  const cappedPnl = getCappedPoolPnl({
    marketInfo,
    poolUsd,
    poolPnl,
    isLong,
  });

  if (cappedPnl === poolPnl || (cappedPnl <= 0 && marketInfo.tradeMath !== "gmsol") || poolPnl <= 0) {
    return { pnlUsd: totalPnl, isCapped: false, isInProfit: true };
  }

  totalPnl = bigMath.mulDiv(totalPnl, cappedPnl, poolPnl);
  if (marketInfo.tradeMath === "gmsol") {
    return { pnlUsd: getGmsolUsdAmount(totalPnl), isCapped: true, isInProfit: true };
  }

  const allowancePerPrice = history?.cappedPnlAllowancePerPrice ?? 0n;
  const pnlToken = isLong ? marketInfo.longToken : marketInfo.shortToken;
  if (allowancePerPrice === 0n || pnlToken.prices.minPrice === 0n) {
    return { pnlUsd: totalPnl, isCapped: true, isInProfit: true };
  }

  // PositionUtils._boundHistoricalCappedPnl: earlier capped closes keep the cap ratio they settled at
  const historicalAllowanceUsd = bigMath.min(
    bigMath.mulDiv(allowancePerPrice, pnlToken.prices.minPrice, expandDecimals(1, USD_DECIMALS + pnlToken.decimals)),
    realizedUncappedPnlUsd
  );

  return {
    pnlUsd: bigMath.clamp(historicalAllowanceUsd + totalPnl - realizedPnlUsd, 0n, uncappedPnl),
    isCapped: true,
    isInProfit: true,
  };
}

export function getPositionValueUsd(p: { indexToken: Token; sizeInTokens: bigint; markPrice: bigint }) {
  const { indexToken, sizeInTokens, markPrice } = p;

  return convertToUsd(sizeInTokens, indexToken.decimals, markPrice)!;
}

export function getPositionPendingFeesUsd(p: { pendingFundingFeesUsd: bigint; pendingBorrowingFeesUsd: bigint }) {
  const { pendingFundingFeesUsd, pendingBorrowingFeesUsd } = p;

  return pendingBorrowingFeesUsd + pendingFundingFeesUsd;
}

export function getPositionNetValue(p: {
  collateralUsd: bigint;
  pendingFundingFeesUsd: bigint;
  pendingBorrowingFeesUsd: bigint;
  pnl: bigint;
}) {
  const { pnl, collateralUsd } = p;

  const pendingFeesUsd = getPositionPendingFeesUsd(p);

  return collateralUsd - pendingFeesUsd + pnl;
}

export function getPositionNetValueAfterAllFees(p: {
  collateralUsd: bigint;
  pnl: bigint;
  pendingBorrowingFeesUsd: bigint;
  pendingFundingFeesUsd: bigint;
  netPriceImpactDeltaUsd: bigint;
  closingFeeUsd: bigint;
}) {
  const { collateralUsd, pnl, pendingBorrowingFeesUsd, pendingFundingFeesUsd, netPriceImpactDeltaUsd, closingFeeUsd } =
    p;

  return collateralUsd + pnl - pendingBorrowingFeesUsd - pendingFundingFeesUsd + netPriceImpactDeltaUsd - closingFeeUsd;
}

export function getPositionPnlAfterFees({
  pnl,
  pendingBorrowingFeesUsd,
  pendingFundingFeesUsd,
}: {
  pnl: bigint;
  pendingBorrowingFeesUsd: bigint;
  pendingFundingFeesUsd: bigint;
}) {
  const pnlAfterFees = pnl - pendingBorrowingFeesUsd - pendingFundingFeesUsd;

  return pnlAfterFees;
}

export function getPositionPnlAfterAllFees({
  pnl,
  pendingBorrowingFeesUsd,
  pendingFundingFeesUsd,
  netPriceImpactDeltaUsd,
  closingFeeUsd,
}: {
  pnl: bigint;
  pendingBorrowingFeesUsd: bigint;
  pendingFundingFeesUsd: bigint;
  netPriceImpactDeltaUsd: bigint;
  closingFeeUsd: bigint;
}) {
  return pnl - pendingBorrowingFeesUsd - pendingFundingFeesUsd + netPriceImpactDeltaUsd - closingFeeUsd;
}

export function getLeverage(p: {
  sizeInUsd: bigint;
  collateralUsd: bigint;
  pnl: bigint | undefined;
  pendingFundingFeesUsd: bigint;
  pendingBorrowingFeesUsd: bigint;
}) {
  const { pnl, sizeInUsd, collateralUsd, pendingBorrowingFeesUsd, pendingFundingFeesUsd } = p;

  const totalPendingFeesUsd = getPositionPendingFeesUsd({ pendingFundingFeesUsd, pendingBorrowingFeesUsd });

  const remainingCollateralUsd = collateralUsd + (pnl ?? 0n) - totalPendingFeesUsd;

  if (remainingCollateralUsd <= 0) {
    return undefined;
  }

  return bigMath.mulDiv(sizeInUsd, BASIS_POINTS_DIVISOR_BIGINT, remainingCollateralUsd);
}

function getNegativeImpactCapUsd(marketInfo: MarketInfo, sizeInUsd: bigint, factor: bigint) {
  const capUsd = -1n * applyFactor(sizeInUsd, factor);

  return marketInfo.tradeMath === "gmsol" ? getGmsolUsdAmount(capUsd) : capUsd;
}

export function getLiquidationPriceImpact(p: {
  marketInfo: MarketInfo;
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  pendingImpactAmount: bigint;
  isLong: boolean;
  useMaxPriceImpact?: boolean;
}) {
  const { marketInfo, sizeInUsd, sizeInTokens, pendingImpactAmount, isLong } = p;

  const liquidationCapUsd = getNegativeImpactCapUsd(
    marketInfo,
    sizeInUsd,
    marketInfo.maxPositionImpactFactorForLiquidations
  );
  const capExitBeforePending = marketInfo.tradeMath !== "gmsol" && marketInfo.useV221LiquidationImpact;
  if (p.useMaxPriceImpact && !capExitBeforePending) {
    return { priceImpactDeltaUsd: liquidationCapUsd, balanceWasImproved: false };
  }
  const maxNegativeImpactUsd = capExitBeforePending
    ? getNegativeImpactCapUsd(marketInfo, sizeInUsd, marketInfo.maxPositionImpactFactorNegative)
    : liquidationCapUsd;

  const closeImpact = p.useMaxPriceImpact
    ? { priceImpactDeltaUsd: liquidationCapUsd, balanceWasImproved: false }
    : getPriceImpactForPosition(marketInfo, -sizeInUsd, isLong, {
        fallbackToZero: true,
        sizeDeltaInTokens: sizeInTokens,
      });

  let exitImpactUsd = closeImpact.priceImpactDeltaUsd;

  if (exitImpactUsd > 0) {
    exitImpactUsd = capPositionImpactUsdByMaxPriceImpactFactor(marketInfo, sizeInUsd, exitImpactUsd);
  } else if (capExitBeforePending && exitImpactUsd < liquidationCapUsd) {
    exitImpactUsd = liquidationCapUsd;
  }

  const pendingImpactUsd = convertToUsd(
    marketInfo.tradeMath === "gmsol" ? 0n : pendingImpactAmount,
    marketInfo.indexToken.decimals,
    pendingImpactAmount > 0 ? marketInfo.indexToken.prices.minPrice : marketInfo.indexToken.prices.maxPrice
  )!;

  let priceImpactDeltaUsd = exitImpactUsd + pendingImpactUsd;

  if (priceImpactDeltaUsd > 0) {
    priceImpactDeltaUsd = 0n;
  } else if (priceImpactDeltaUsd < maxNegativeImpactUsd) {
    priceImpactDeltaUsd = maxNegativeImpactUsd;
  }

  return { priceImpactDeltaUsd, balanceWasImproved: closeImpact.balanceWasImproved };
}

export function getLiquidationPriceImpactDeltaUsd(p: {
  marketInfo: MarketInfo;
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  pendingImpactAmount: bigint;
  isLong: boolean;
  useMaxPriceImpact?: boolean;
}) {
  return getLiquidationPriceImpact(p).priceImpactDeltaUsd;
}

export function getCollateralAmountInIndexTokens(p: {
  collateralToken: TokenData;
  indexToken: TokenData;
  collateralAmount: bigint;
  isLong: boolean;
}): bigint | undefined {
  const { collateralToken, indexToken, collateralAmount, isLong } = p;

  if (getIsEquivalentTokens(collateralToken, indexToken)) {
    return bigMath.mulDiv(
      collateralAmount,
      expandDecimals(1, indexToken.decimals),
      expandDecimals(1, collateralToken.decimals)
    );
  }

  if (!getIsTokenTrackingPrice(collateralToken, indexToken)) {
    return undefined;
  }

  const collateralUsd = convertToUsd(collateralAmount, collateralToken.decimals, collateralToken.prices.minPrice);
  const indexPrice = getMarkPrice({ prices: indexToken.prices, isIncrease: false, isLong });

  return convertToTokenAmount(collateralUsd, indexToken.decimals, indexPrice);
}

export function getTokenAtIndexPrice<T extends TokenData>(p: {
  token: T;
  collateralToken: TokenData;
  indexToken: TokenData;
  indexPrice: bigint;
  isLong: boolean;
  /** Move every token that follows the index token by the same ratio and keep its spread, as the liquidation price does */
  keepSpread?: boolean;
}): T {
  const { token, collateralToken, indexToken, indexPrice, isLong, keepSpread } = p;
  const isEquivalent = getIsEquivalentTokens(token, indexToken);

  if (isEquivalent && !keepSpread) {
    return { ...token, prices: { minPrice: indexPrice, maxPrice: indexPrice } };
  }

  if (
    (!isEquivalent && !getIsTokenTrackingPrice(token, indexToken)) ||
    (!keepSpread && token.address !== collateralToken.address)
  ) {
    return token;
  }

  const currentIndexPrice = getMarkPrice({ prices: indexToken.prices, isIncrease: false, isLong });

  if (currentIndexPrice <= 0n) {
    return token;
  }

  return {
    ...token,
    prices: {
      minPrice: bigMath.mulDiv(token.prices.minPrice, indexPrice, currentIndexPrice),
      maxPrice: bigMath.mulDiv(token.prices.maxPrice, indexPrice, currentIndexPrice),
    },
  };
}

export function getCollateralPriceAtIndexPrice(p: {
  collateralToken: TokenData;
  indexToken: TokenData;
  indexPrice: bigint;
  isLong: boolean;
}): bigint {
  return getTokenAtIndexPrice({ ...p, token: p.collateralToken }).prices.minPrice;
}

type LiquidationPriceParams = {
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  collateralAmount: bigint;
  collateralUsd: bigint;
  collateralToken: TokenData;
  marketInfo: MarketInfo;
  pendingFundingFeesUsd: bigint;
  fundingFeeAmount?: bigint;
  pendingBorrowingFeesUsd: bigint;
  pendingImpactAmount: bigint;
  minCollateralUsd: bigint;
  isLong: boolean;
  useMaxPriceImpact?: boolean;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  cappedPnlHistory?: PositionCappedPnlHistory;
};

function getLiquidationCloseCosts(p: LiquidationPriceParams) {
  const { marketInfo, sizeInUsd, sizeInTokens, pendingImpactAmount, isLong, useMaxPriceImpact } = p;

  const { priceImpactDeltaUsd, balanceWasImproved } = getLiquidationPriceImpact({
    marketInfo,
    sizeInUsd,
    sizeInTokens,
    pendingImpactAmount,
    isLong,
    useMaxPriceImpact,
  });
  const useImprovedFee =
    marketInfo.tradeMath === "gmsol" && useMaxPriceImpact
      ? getPriceImpactForPosition(marketInfo, -sizeInUsd, isLong, {
          fallbackToZero: true,
          sizeDeltaInTokens: sizeInTokens,
        }).balanceWasImproved
      : (marketInfo.tradeMath === "gmsol" || marketInfo.useV221LiquidationImpact === true) && balanceWasImproved;
  const closingFeeUsd = getPositionFee(
    marketInfo,
    sizeInUsd,
    useImprovedFee,
    p.userReferralInfo,
    undefined,
    p.proDiscountFactor,
    p.feeDiscountFactor
  ).positionFeeUsd;

  return { priceImpactDeltaUsd, closingFeeUsd };
}

/** PositionUtils.isPositionLiquidatable's remaining collateral once the close mark price is `indexPrice` */
function getRemainingCollateralUsdAtIndexPrice(p: LiquidationPriceParams, indexPrice: bigint) {
  const { marketInfo, collateralToken, sizeInUsd, sizeInTokens, isLong } = p;
  const { indexToken } = marketInfo;
  const atIndexPrice = <T extends TokenData>(token: T): T =>
    getTokenAtIndexPrice({ token, collateralToken, indexToken, indexPrice, isLong, keepSpread: true });
  const marketInfoAtPrice = {
    ...marketInfo,
    indexToken: atIndexPrice(indexToken),
    longToken: atIndexPrice(marketInfo.longToken),
    shortToken: atIndexPrice(marketInfo.shortToken),
  };

  const { priceImpactDeltaUsd, closingFeeUsd } = getLiquidationCloseCosts({ ...p, marketInfo: marketInfoAtPrice });
  const { pnlUsd, isCapped, isInProfit } = getCappedPositionPnl({
    marketInfo: marketInfoAtPrice,
    sizeInUsd,
    sizeInTokens,
    markPrice: getPriceForPnl(marketInfoAtPrice.indexToken.prices, isLong, false),
    isLong,
    cappedPnlHistory: p.cappedPnlHistory,
  });

  let collateralNetOfFundingUsd = p.collateralUsd - p.pendingFundingFeesUsd;

  if (getIsEquivalentTokens(collateralToken, indexToken) || getIsTokenTrackingPrice(collateralToken, indexToken)) {
    // funding is charged in collateral tokens, so it moves with the index price like the collateral
    const fundingFeeAmount =
      p.fundingFeeAmount ??
      (p.pendingFundingFeesUsd === 0n
        ? 0n
        : convertToTokenAmount(p.pendingFundingFeesUsd, collateralToken.decimals, collateralToken.prices.minPrice)!);
    const netCollateralAmount = p.collateralAmount - fundingFeeAmount;

    collateralNetOfFundingUsd = getIsEquivalentTokens(collateralToken, indexToken)
      ? convertToUsd(
          getCollateralAmountInIndexTokens({
            collateralToken,
            indexToken,
            collateralAmount: netCollateralAmount,
            isLong,
          })!,
          indexToken.decimals,
          marketInfoAtPrice.indexToken.prices.minPrice
        )!
      : convertToUsd(netCollateralAmount, collateralToken.decimals, atIndexPrice(collateralToken).prices.minPrice)!;
  }

  const countedPnlUsd = getCountedPnlUsd(marketInfoAtPrice, isLong, pnlUsd);

  return {
    remainingCollateralUsd:
      collateralNetOfFundingUsd + countedPnlUsd + priceImpactDeltaUsd - p.pendingBorrowingFeesUsd - closingFeeUsd,
    isPnlCapped: isCapped,
    isInProfit,
  };
}

// 0.00001 bps, far below what a price display shows
const LIQUIDATION_PRICE_PRECISION = 10n ** 9n;
// the first step away from the mark is 0.1% of it, every next one doubles
const LIQUIDATION_SCAN_FIRST_STEP_DIVISOR = 1000n;
const MAX_LIQUIDATION_SCAN_STEPS = 24n;
const MAX_LIQUIDATION_REFINE_STEPS = 64;
const MAX_LIQUIDATION_DIP_STEPS = 64;

// steps inside a scan segment where the trader pnl cap binds: they keep the chords short where the exit impact on token
// open interest or a capped-close history bends the margin away from convex
const LIQUIDATION_SEGMENT_STEPS = 8n;

const getIsBetween = (price: bigint, a: bigint, b: bigint) => (price >= a && price <= b) || (price >= b && price <= a);

type LiquidationMargin = { price: bigint; marginUsd: bigint; isPnlCapped: boolean; isInProfit: boolean };

type LiquidationSearch = {
  getMargin: (price: bigint) => LiquidationMargin;
  getIsFlipped: (margin: LiquidationMargin) => boolean;
  /** Changes where the margin can jump */
  getJumpRegime: (margin: LiquidationMargin) => string;
  /** How far from the mark a price is, in the direction of the search */
  getDistance: (price: bigint) => bigint;
  getPriceAt: (distance: bigint) => bigint;
  /** The margin, below 0 where the check flips */
  getSignedMarginUsd: (margin: LiquidationMargin) => bigint;
  dipSteps: number;
};

const getIsNarrow = (from: LiquidationMargin, to: LiquidationMargin) =>
  bigMath.abs(to.price - from.price) * LIQUIDATION_PRICE_PRECISION <= to.price;

/**
 * The points after `from` up to `to`, in search order. A jump of the margin between them is narrowed down and both
 * sides are returned
 */
function* walkBetween(
  from: LiquidationMargin,
  to: LiquidationMargin,
  s: LiquidationSearch
): Generator<LiquidationMargin> {
  if (s.getJumpRegime(from) === s.getJumpRegime(to) || getIsNarrow(from, to)) {
    yield to;
    return;
  }

  const middle = s.getMargin((from.price + to.price) / 2n);

  yield* walkBetween(from, middle, s);
  yield* walkBetween(middle, to, s);
}

/** The scan from the mark: 0.1% of it, every next step doubles, with sub-steps where the cap binds */
function* walkFromMark(mark: LiquidationMargin, isStepDown: boolean, s: LiquidationSearch) {
  let near = mark;

  for (let step = 0n; step < MAX_LIQUIDATION_SCAN_STEPS; step++) {
    const stepFactor = LIQUIDATION_SCAN_FIRST_STEP_DIVISOR + (1n << step);
    const price = isStepDown
      ? bigMath.mulDiv(mark.price, LIQUIDATION_SCAN_FIRST_STEP_DIVISOR, stepFactor)
      : bigMath.mulDiv(mark.price, stepFactor, LIQUIDATION_SCAN_FIRST_STEP_DIVISOR);

    if (price <= 0n) {
      return;
    }

    const point = s.getMargin(price);
    const segmentSteps = near.isPnlCapped || point.isPnlCapped ? LIQUIDATION_SEGMENT_STEPS : 1n;
    let previous = near;

    for (let segmentStep = 1n; segmentStep <= segmentSteps; segmentStep++) {
      const next =
        segmentStep === segmentSteps
          ? point
          : s.getMargin(near.price + ((price - near.price) * segmentStep) / segmentSteps);

      yield* walkBetween(previous, next, s);
      previous = next;
    }

    near = point;
  }
}

/**
 * The distances from the mark between `b` and `c`, two points short of the flip, where the margin could reach it.
 * Without a capped-close history the capped pnl is (linear × linear) / linear in the price and the rest of the margin
 * is linear in it, but for the exit impact on token open interest. So where the cap binds, and where it doesn't, the
 * margin is convex or concave: a convex margin stays above the chords before `b` and after `c` extended into the
 * interval, a concave one never dips between its ends. Where the cap starts binding the margin is continuous with a
 * concave kink, so each side stays above its own chord. `a` and `d` are the points around them
 */
function getDipRange(
  s: LiquidationSearch,
  a: LiquidationMargin | undefined,
  b: LiquidationMargin,
  c: LiquidationMargin,
  d: LiquidationMargin | undefined
): [bigint, bigint] | undefined {
  const [distanceB, distanceC] = [s.getDistance(b.price), s.getDistance(c.price)];
  const [marginB, marginC] = [s.getSignedMarginUsd(b), s.getSignedMarginUsd(c)];
  // where each chord reaches the flip, rounded toward the other end; undefined when it turns away from it
  let leftReach: bigint | undefined = distanceB;
  let rightReach: bigint | undefined = distanceC;

  if (a !== undefined && a.isPnlCapped === b.isPnlCapped) {
    const marginA = s.getSignedMarginUsd(a);

    leftReach =
      marginA > marginB
        ? distanceB + bigMath.mulDiv(marginB, distanceB - s.getDistance(a.price), marginA - marginB)
        : undefined;
  }

  if (d !== undefined && d.isPnlCapped === c.isPnlCapped) {
    const marginD = s.getSignedMarginUsd(d);

    rightReach =
      marginD > marginC
        ? distanceC - bigMath.mulDiv(marginC, s.getDistance(d.price) - distanceC, marginD - marginC)
        : undefined;
  }

  if (b.isPnlCapped === c.isPnlCapped) {
    return leftReach !== undefined && rightReach !== undefined && leftReach < rightReach
      ? [leftReach, rightReach]
      : undefined;
  }

  return (leftReach !== undefined && leftReach < distanceC) || (rightReach !== undefined && rightReach > distanceB)
    ? [distanceB, distanceC]
    : undefined;
}

/** The first flip between `b`, short of it, and `c`, past it, with the point before it */
function findFirstFlip(
  s: LiquidationSearch,
  a: LiquidationMargin | undefined,
  b: LiquidationMargin,
  c: LiquidationMargin
): [LiquidationMargin, LiquidationMargin] {
  // with the cap binding at both or at neither, the margin is convex or concave and crosses once between them
  if (b.isPnlCapped === c.isPnlCapped || getIsNarrow(b, c)) {
    return [b, c];
  }

  const middle = s.getMargin((b.price + c.price) / 2n);

  if (s.getIsFlipped(middle)) {
    return findFirstFlip(s, a, b, middle);
  }

  return findDipBetween(s, a, b, middle, c) ?? findFirstFlip(s, b, middle, c);
}

/** A flip between `b` and `c`, two points short of it, inside the range from `getDipRange`, with the point before it */
function findDipBetween(
  s: LiquidationSearch,
  a: LiquidationMargin | undefined,
  b: LiquidationMargin,
  c: LiquidationMargin,
  d: LiquidationMargin | undefined
): [LiquidationMargin, LiquidationMargin] | undefined {
  const range = getDipRange(s, a, b, c, d);

  if (range === undefined || getIsNarrow(b, c) || s.dipSteps >= MAX_LIQUIDATION_DIP_STEPS) {
    return undefined;
  }

  s.dipSteps++;
  const middle = s.getMargin(s.getPriceAt((range[0] + range[1]) / 2n));

  if (s.getIsFlipped(middle)) {
    return findFirstFlip(s, a, b, middle);
  }

  // the margin jumps between them, the chords don't hold across: walk through as the scan does
  if (s.getJumpRegime(middle) !== s.getJumpRegime(b) || s.getJumpRegime(middle) !== s.getJumpRegime(c)) {
    let previous = b;

    for (const end of [middle, c]) {
      for (const point of walkBetween(previous, end, s)) {
        if (s.getIsFlipped(point)) {
          return findFirstFlip(s, undefined, previous, point);
        }

        previous = point;
      }
    }

    return undefined;
  }

  return findDipBetween(s, a, b, middle, c) ?? findDipBetween(s, b, middle, c, d);
}

/**
 * The price where the contract's liquidation check flips nearest to the mark: as the mark moves against a healthy
 * position, or toward safety for one the contract already liquidates. The trader pnl cap can turn the margin
 * negative and back, so the search steps out from the mark instead of starting at the estimate, and checks the
 * margin between its points
 */
function solveLiquidationPrice(p: {
  estimate: bigint | undefined;
  markPrice: bigint;
  isLong: boolean;
  hasCappedPnlHistory: boolean;
  getMargin: (price: bigint) => LiquidationMargin;
}): bigint | undefined {
  const { estimate, markPrice, isLong, hasCappedPnlHistory, getMargin } = p;
  const getMarginUsd = (price: bigint) => getMargin(price).marginUsd;
  const getIsPastMark = (price: bigint | undefined) =>
    price !== undefined && (isLong ? price > markPrice : price < markPrice);
  const mark = getMargin(markPrice);
  const isLiquidatedAtMark = mark.marginUsd < 0n;
  // a long is liquidated as the price falls, a short as it rises
  const isStepDown = isLong !== isLiquidatedAtMark;
  const s: LiquidationSearch = {
    getMargin,
    getIsFlipped: ({ marginUsd }) => marginUsd < 0n !== isLiquidatedAtMark,
    // with a capped-close history the margin jumps where the cap starts or stops binding and where the profit starts
    getJumpRegime: ({ isPnlCapped, isInProfit }) => (hasCappedPnlHistory ? `${isPnlCapped} ${isInProfit}` : ""),
    getDistance: (price) => (isStepDown ? markPrice - price : price - markPrice),
    getPriceAt: (distance) => (isStepDown ? markPrice - distance : markPrice + distance),
    getSignedMarginUsd: ({ marginUsd }) => (isLiquidatedAtMark ? -marginUsd : marginUsd),
    dipSteps: 0,
  };
  let bracket: [LiquidationMargin, LiquidationMargin] | undefined;
  // the last points of the scan, the newest last
  let [first, second, last]: [LiquidationMargin | undefined, LiquidationMargin | undefined, LiquidationMargin] = [
    undefined,
    undefined,
    mark,
  ];

  for (const next of walkFromMark(mark, isStepDown, s)) {
    bracket =
      (second && findDipBetween(s, first, second, last, next)) ||
      (s.getIsFlipped(next) ? findFirstFlip(s, second, last, next) : undefined);

    if (bracket) {
      break;
    }

    [first, second, last] = [second, last, next];
  }

  if (!bracket && second) {
    bracket = findDipBetween(s, first, second, last, undefined);
  }

  const priceJustPastMark = isLong ? markPrice + 1n : markPrice - 1n;

  // no flip in reach: keep the estimate only on the side of the mark the contract agrees with
  if (bracket === undefined) {
    if (getIsPastMark(estimate) === isLiquidatedAtMark) {
      return estimate;
    }

    return isLiquidatedAtMark ? priceJustPastMark : undefined;
  }

  const [safe, liquidated] = isLiquidatedAtMark ? [bracket[1], bracket[0]] : bracket;
  let safePrice = safe.price;
  let liquidatedPrice = liquidated.price;
  const { marginUsd: safeMarginUsd } = safe;
  const { marginUsd: liquidatedMarginUsd } = liquidated;

  // secant steps kept inside the bracket, a bisection when one leaves it or two stop halving it. Once a step is tiny,
  // a probe just across the point closes the bracket
  let previousPrice = liquidatedPrice;
  let previousMarginUsd = liquidatedMarginUsd;
  let halvedWidth = bigMath.abs(liquidatedPrice - safePrice);
  let stepsWithoutHalving = 0;
  let price: bigint =
    estimate !== undefined && getIsBetween(estimate, safePrice, liquidatedPrice)
      ? estimate
      : safePrice + bigMath.mulDiv(safeMarginUsd, liquidatedPrice - safePrice, safeMarginUsd - liquidatedMarginUsd);

  for (let step = 0; step < MAX_LIQUIDATION_REFINE_STEPS; step++) {
    const width = bigMath.abs(liquidatedPrice - safePrice);

    if (width * LIQUIDATION_PRICE_PRECISION <= liquidatedPrice) {
      break;
    }

    if (stepsWithoutHalving >= 2 || price === safePrice || price === liquidatedPrice) {
      price = (safePrice + liquidatedPrice) / 2n;
    } else if (!getIsBetween(price, safePrice, liquidatedPrice)) {
      price = (safePrice + liquidatedPrice) / 2n;
    }

    const marginUsd = getMarginUsd(price);

    if (marginUsd < 0n) {
      liquidatedPrice = price;
    } else {
      safePrice = price;
    }

    const nextWidth = bigMath.abs(liquidatedPrice - safePrice);

    if (nextWidth * 2n <= halvedWidth) {
      halvedWidth = nextWidth;
      stepsWithoutHalving = 0;
    } else {
      stepsWithoutHalving++;
    }

    const stepSize = bigMath.abs(price - previousPrice);
    const probeOffset = bigMath.max(price / (2n * LIQUIDATION_PRICE_PRECISION), 1n);
    const otherEnd = marginUsd < 0n ? safePrice : liquidatedPrice;
    const nextPrice =
      stepSize * LIQUIDATION_PRICE_PRECISION <= price * 1000n
        ? otherEnd > price
          ? price + probeOffset
          : price - probeOffset
        : marginUsd === previousMarginUsd
          ? (safePrice + liquidatedPrice) / 2n
          : price - bigMath.mulDiv(marginUsd, price - previousPrice, marginUsd - previousMarginUsd);

    previousPrice = price;
    previousMarginUsd = marginUsd;
    price = nextPrice;
  }

  const liquidationPrice =
    estimate !== undefined && getIsBetween(estimate, safePrice, liquidatedPrice) ? estimate : liquidatedPrice;

  return isLiquidatedAtMark && !getIsPastMark(liquidationPrice) ? priceJustPastMark : liquidationPrice;
}

/**
 * The closed-form liquidation price with today's price impact and the pnl in full: the search's seed, and the result
 * for GMX Solana. Undefined when the formula has no answer, e.g. a short's index-token collateral covering exactly its
 * size in tokens, which doesn't mean the contract can't liquidate the position
 */
function getLiquidationPriceEstimate(
  p: LiquidationPriceParams,
  costs: {
    liquidationCollateralUsd: bigint;
    priceImpactDeltaUsd: bigint;
    closingFeeUsd: bigint;
    totalPendingFeesUsd: bigint;
  }
): bigint | undefined {
  const {
    sizeInUsd,
    sizeInTokens,
    collateralUsd,
    collateralAmount,
    marketInfo,
    collateralToken,
    pendingFundingFeesUsd,
    pendingBorrowingFeesUsd,
    isLong,
  } = p;
  const { liquidationCollateralUsd, priceImpactDeltaUsd, closingFeeUsd, totalPendingFeesUsd } = costs;
  const { indexToken } = marketInfo;
  const totalFeesUsd = totalPendingFeesUsd + closingFeeUsd;

  if (marketInfo.tradeMath === "gmsol" && getIsEquivalentTokens(collateralToken, indexToken)) {
    const fundingAmount =
      p.fundingFeeAmount ??
      convertToTokenAmount(pendingFundingFeesUsd, collateralToken.decimals, collateralToken.prices.minPrice);
    if (fundingAmount === undefined || collateralUsd + priceImpactDeltaUsd - totalFeesUsd < 0n) {
      return undefined;
    }

    // Collateral and funding both move with the index price being solved for.
    const netCollateralAmount = collateralAmount - fundingAmount;
    const denominator = isLong ? sizeInTokens + netCollateralAmount : sizeInTokens - netCollateralAmount;
    if (denominator <= 0n) {
      return undefined;
    }

    const surchargeUsd = pendingBorrowingFeesUsd + closingFeeUsd - priceImpactDeltaUsd;
    const numerator = isLong
      ? sizeInUsd + liquidationCollateralUsd + surchargeUsd
      : sizeInUsd - liquidationCollateralUsd - surchargeUsd;
    return bigMath.mulDiv(numerator, expandDecimals(1, indexToken.decimals), denominator);
  } else if (getIsEquivalentTokens(collateralToken, indexToken)) {
    const fundingFeeAmount =
      p.fundingFeeAmount ??
      (pendingFundingFeesUsd === 0n
        ? 0n
        : convertToTokenAmount(pendingFundingFeesUsd, collateralToken.decimals, collateralToken.prices.minPrice));
    if (fundingFeeAmount === undefined) {
      return undefined;
    }
    // the contract charges funding in collateral tokens, so it moves with the index price like the collateral
    const netCollateralAmount = getCollateralAmountInIndexTokens({
      collateralToken,
      indexToken,
      collateralAmount: collateralAmount - fundingFeeAmount,
      isLong,
    })!;
    const denominator = isLong ? sizeInTokens + netCollateralAmount : sizeInTokens - netCollateralAmount;

    if (denominator === 0n) {
      return undefined;
    }

    const fixedFeesUsd = pendingBorrowingFeesUsd + closingFeeUsd;
    const numerator = isLong
      ? sizeInUsd + liquidationCollateralUsd - priceImpactDeltaUsd + fixedFeesUsd
      : sizeInUsd - liquidationCollateralUsd + priceImpactDeltaUsd - fixedFeesUsd;

    return bigMath.mulDiv(numerator, expandDecimals(1, indexToken.decimals), denominator);
  } else if (getIsTokenTrackingPrice(collateralToken, indexToken)) {
    const indexPrice = getMarkPrice({ prices: indexToken.prices, isIncrease: false, isLong });
    const positionValueUsd = convertToUsd(sizeInTokens, indexToken.decimals, indexPrice)!;
    const collateralValueUsd =
      convertToUsd(collateralAmount, collateralToken.decimals, collateralToken.prices.minPrice)! -
      pendingFundingFeesUsd;
    const fixedFeesUsd = pendingBorrowingFeesUsd + closingFeeUsd;

    const denominator = isLong ? positionValueUsd + collateralValueUsd : positionValueUsd - collateralValueUsd;

    if (denominator == 0n) {
      return undefined;
    }

    const numerator = isLong
      ? sizeInUsd + liquidationCollateralUsd - priceImpactDeltaUsd + fixedFeesUsd
      : sizeInUsd - liquidationCollateralUsd + priceImpactDeltaUsd - fixedFeesUsd;

    return bigMath.mulDiv(indexPrice, numerator, denominator);
  } else {
    if (sizeInTokens == 0n) {
      return undefined;
    }

    const remainingCollateralUsd = collateralUsd + priceImpactDeltaUsd - totalPendingFeesUsd - closingFeeUsd;

    return isLong
      ? ((liquidationCollateralUsd - remainingCollateralUsd + sizeInUsd) / sizeInTokens) *
          expandDecimals(1, indexToken.decimals)
      : ((liquidationCollateralUsd - remainingCollateralUsd - sizeInUsd) / -sizeInTokens) *
          expandDecimals(1, indexToken.decimals);
  }
}

export function getLiquidationPrice(p: LiquidationPriceParams) {
  const {
    sizeInUsd,
    sizeInTokens,
    marketInfo,
    collateralToken,
    pendingFundingFeesUsd,
    pendingBorrowingFeesUsd,
    minCollateralUsd,
    isLong,
  } = p;

  if (sizeInUsd <= 0 || sizeInTokens <= 0) {
    return undefined;
  }

  const { indexToken } = marketInfo;

  const { priceImpactDeltaUsd, closingFeeUsd } = getLiquidationCloseCosts(p);
  const totalPendingFeesUsd = getPositionPendingFeesUsd({ pendingFundingFeesUsd, pendingBorrowingFeesUsd });

  const effectiveMinCollateralUsd =
    marketInfo.tradeMath === "gmsol" ? marketInfo.minCollateralUsd ?? minCollateralUsd : minCollateralUsd;
  let liquidationCollateralUsd = applyFactor(sizeInUsd, marketInfo.minCollateralFactorForLiquidation);
  if (marketInfo.tradeMath === "gmsol") {
    liquidationCollateralUsd = getGmsolUsdAmount(liquidationCollateralUsd);
  }
  if (liquidationCollateralUsd < effectiveMinCollateralUsd) {
    liquidationCollateralUsd = effectiveMinCollateralUsd;
  }

  const liquidationPrice = getLiquidationPriceEstimate(p, {
    liquidationCollateralUsd,
    priceImpactDeltaUsd,
    closingFeeUsd,
    totalPendingFeesUsd,
  });
  const estimate = liquidationPrice !== undefined && liquidationPrice > 0n ? liquidationPrice : undefined;
  const markPrice = getMarkPrice({ prices: indexToken.prices, isIncrease: false, isLong });

  if (marketInfo.tradeMath === "gmsol" || markPrice <= 0n || collateralToken.prices.minPrice <= 0n) {
    return estimate;
  }

  // the estimate above takes the impact at today's prices and the pnl in full, the contract takes the impact, the
  // trader pnl cap and the collateral's min price at the liquidation price itself
  const history = p.cappedPnlHistory;

  return solveLiquidationPrice({
    estimate,
    markPrice,
    isLong,
    hasCappedPnlHistory: [
      history?.realizedPnlUsd,
      history?.realizedUncappedPnlUsd,
      history?.cappedPnlPoolTokenAmount,
      history?.cappedPnlAllowancePerPrice,
    ].some((value) => value !== undefined && value !== 0n),
    getMargin: (price) => {
      const { remainingCollateralUsd, isPnlCapped, isInProfit } = getRemainingCollateralUsdAtIndexPrice(p, price);

      return { price, marginUsd: remainingCollateralUsd - liquidationCollateralUsd, isPnlCapped, isInProfit };
    },
  });
}

/**
 * The contract pays a profit in the pnl token, so it counts only profit * min price / max price of that token
 * (PositionUtils.isPositionLiquidatable)
 */
export function getCountedPnlUsd(marketInfo: MarketInfo, isLong: boolean, pnl: bigint): bigint {
  if (marketInfo.tradeMath === "gmsol" || pnl <= 0n) {
    return pnl;
  }

  const pnlToken = isLong ? marketInfo.longToken : marketInfo.shortToken;
  const pnlInPnlToken = convertToTokenAmount(pnl, pnlToken.decimals, pnlToken.prices.maxPrice)!;

  return convertToUsd(pnlInPnlToken, pnlToken.decimals, pnlToken.prices.minPrice)!;
}

export function getMinCollateralUsdForLiquidationPrice(p: {
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  marketInfo: MarketInfo;
  pendingImpactAmount: bigint;
  minCollateralUsd: bigint;
  pnl: bigint;
  isLong: boolean;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
}): bigint {
  const { sizeInUsd, sizeInTokens, marketInfo, pendingImpactAmount, minCollateralUsd, pnl, isLong, userReferralInfo } =
    p;

  if (sizeInUsd <= 0 || sizeInTokens <= 0) {
    return 0n;
  }

  const closingFeeUsd = getPositionFee(
    marketInfo,
    sizeInUsd,
    marketInfo.tradeMath === "gmsol" &&
      getPriceImpactForPosition(marketInfo, -sizeInUsd, isLong, {
        fallbackToZero: true,
        sizeDeltaInTokens: sizeInTokens,
      }).balanceWasImproved,
    userReferralInfo,
    undefined,
    p.proDiscountFactor,
    p.feeDiscountFactor
  ).positionFeeUsd;

  const priceImpactDeltaUsd = getLiquidationPriceImpactDeltaUsd({
    marketInfo,
    sizeInUsd,
    sizeInTokens,
    pendingImpactAmount,
    isLong,
  });

  const effectiveMinCollateralUsd =
    marketInfo.tradeMath === "gmsol" ? marketInfo.minCollateralUsd ?? minCollateralUsd : minCollateralUsd;
  let liquidationCollateralUsd = applyFactor(sizeInUsd, marketInfo.minCollateralFactorForLiquidation);
  if (marketInfo.tradeMath === "gmsol") {
    liquidationCollateralUsd = getGmsolUsdAmount(liquidationCollateralUsd);
  }
  if (liquidationCollateralUsd < effectiveMinCollateralUsd) {
    liquidationCollateralUsd = effectiveMinCollateralUsd;
  }

  const countedPnlUsd = getCountedPnlUsd(marketInfo, isLong, pnl);

  return liquidationCollateralUsd - countedPnlUsd - priceImpactDeltaUsd + closingFeeUsd;
}

export function getIsPositionBelowMinCollateralForLeverage(position: PositionInfoLoaded, collateralDeltaAmount = 0n) {
  const {
    marketInfo,
    sizeInUsd,
    sizeInTokens,
    isLong,
    pendingImpactAmount,
    pnl,
    closingFeeUsd,
    remainingCollateralUsd,
    collateralAmount,
    collateralToken,
  } = position;

  if (sizeInUsd <= 0 || sizeInTokens <= 0) {
    return false;
  }

  if (collateralAmount < collateralDeltaAmount) {
    return true;
  }

  const collateralUsdAfterDelta = convertToUsd(
    collateralAmount - collateralDeltaAmount,
    collateralToken.decimals,
    collateralToken.prices.minPrice
  )!;

  let minCollateralUsdForOpenInterest = applyFactor(sizeInUsd, getMinCollateralFactorForPosition(position, 0n));
  if (marketInfo.tradeMath === "gmsol") {
    minCollateralUsdForOpenInterest = getGmsolUsdAmount(minCollateralUsdForOpenInterest);
  }
  if (collateralUsdAfterDelta < minCollateralUsdForOpenInterest) {
    return true;
  }

  const collateralDeltaUsd = convertToUsd(
    collateralDeltaAmount,
    collateralToken.decimals,
    collateralToken.prices.minPrice
  )!;

  const priceImpactDeltaUsd = getLiquidationPriceImpactDeltaUsd({
    marketInfo,
    sizeInUsd,
    sizeInTokens,
    pendingImpactAmount,
    isLong,
  });

  const countedPnlUsd = getCountedPnlUsd(marketInfo, isLong, pnl);
  const marginUsd = remainingCollateralUsd - collateralDeltaUsd + countedPnlUsd + priceImpactDeltaUsd - closingFeeUsd;

  let minCollateralUsdForLeverage = applyFactor(sizeInUsd, marketInfo.minCollateralFactor);
  if (marketInfo.tradeMath === "gmsol") {
    minCollateralUsdForLeverage = getGmsolUsdAmount(minCollateralUsdForLeverage);
  }
  return marginUsd <= 0n || marginUsd < minCollateralUsdForLeverage;
}

export function getNetPriceImpactDeltaUsdForDecrease({
  marketInfo,
  sizeInUsd,
  pendingImpactAmount,
  priceImpactDeltaUsd,
  sizeDeltaUsd,
}: {
  marketInfo: MarketInfo;
  sizeInUsd: bigint;
  pendingImpactAmount: bigint;
  sizeDeltaUsd: bigint;
  priceImpactDeltaUsd: bigint;
}) {
  const { proportionalPendingImpactDeltaUsd } = getProportionalPendingImpactValues({
    sizeInUsd,
    sizeDeltaUsd,
    pendingImpactAmount: marketInfo.tradeMath === "gmsol" ? 0n : pendingImpactAmount,
    indexToken: marketInfo.indexToken,
  });

  let totalImpactDeltaUsd = priceImpactDeltaUsd + proportionalPendingImpactDeltaUsd;

  const priceImpactDiffUsd = getPriceImpactDiffUsd({
    totalImpactDeltaUsd,
    marketInfo,
    sizeDeltaUsd,
  });

  if (totalImpactDeltaUsd > 0) {
    totalImpactDeltaUsd = capPositionImpactUsdByMaxPriceImpactFactor(marketInfo, sizeDeltaUsd, totalImpactDeltaUsd);
  }

  totalImpactDeltaUsd = capPositionImpactUsdByMaxImpactPool(marketInfo, totalImpactDeltaUsd);
  if (marketInfo.tradeMath === "gmsol") {
    totalImpactDeltaUsd = capPositionImpactUsdByMaxPriceImpactFactor(marketInfo, sizeDeltaUsd, totalImpactDeltaUsd);
  }

  return {
    totalImpactDeltaUsd,
    proportionalPendingImpactDeltaUsd,
    priceImpactDiffUsd,
  };
}

export function getExecutionPriceForIncrease(p: {
  marketInfo: MarketInfo;
  isLimit: boolean;
  isLong: boolean;
  indexPrice: bigint;
  sizeDeltaUsd: bigint;
}) {
  const { marketInfo, isLimit, isLong, indexPrice, sizeDeltaUsd } = p;

  const sizeDeltaInTokens =
    convertToTokenAmountForIncrease(sizeDeltaUsd, marketInfo.indexToken.decimals, indexPrice, isLong) ?? 0n;

  const acceptablePriceInfo = getAcceptablePriceInfo({
    marketInfo,
    isIncrease: true,
    isLimit,
    isLong,
    indexPrice,
    sizeDeltaUsd,
    sizeDeltaInTokens,
  });

  return { sizeDeltaInTokens, acceptablePriceInfo };
}

export function getExecutionPriceForDecrease(p: {
  marketInfo: MarketInfo;
  isLimit: boolean;
  isLong: boolean;
  indexPrice: bigint;
  sizeDeltaUsd: bigint;
  sizeDeltaInTokens: bigint;
  positionSizeInUsd: bigint | undefined;
  positionSizeInTokens: bigint | undefined;
  pendingImpactAmount: bigint;
}) {
  const {
    marketInfo,
    isLimit,
    isLong,
    indexPrice,
    sizeDeltaUsd,
    sizeDeltaInTokens,
    positionSizeInUsd,
    positionSizeInTokens,
    pendingImpactAmount,
  } = p;

  const acceptablePriceInfo = getAcceptablePriceInfo({
    marketInfo,
    isIncrease: false,
    isLimit,
    isLong,
    indexPrice,
    sizeDeltaUsd,
    sizeDeltaInTokens,
    positionSizeInUsd,
    positionSizeInTokens,
  });

  const netPriceImpactValues = getNetPriceImpactDeltaUsdForDecrease({
    marketInfo,
    sizeInUsd: positionSizeInUsd ?? 0n,
    pendingImpactAmount,
    sizeDeltaUsd,
    priceImpactDeltaUsd: acceptablePriceInfo.priceImpactDeltaUsd,
  });

  return { acceptablePriceInfo, netPriceImpactValues };
}

export function getPriceImpactDiffUsd({
  totalImpactDeltaUsd,
  marketInfo,
  sizeDeltaUsd,
}: {
  totalImpactDeltaUsd: bigint;
  marketInfo: MarketInfo;
  sizeDeltaUsd: bigint;
}) {
  if (totalImpactDeltaUsd > 0) {
    return 0n;
  }

  if (marketInfo.tradeMath === "gmsol") {
    return (
      capPositionImpactUsdByMaxPriceImpactFactor(marketInfo, sizeDeltaUsd, totalImpactDeltaUsd) - totalImpactDeltaUsd
    );
  }

  const { maxNegativeImpactFactor } = getMaxPositionImpactFactors(marketInfo);

  const maxNegativeImpactUsd = -applyFactor(sizeDeltaUsd, maxNegativeImpactFactor);

  let priceImpactDiffUsd = 0n;

  if (totalImpactDeltaUsd < maxNegativeImpactUsd) {
    priceImpactDiffUsd = maxNegativeImpactUsd - totalImpactDeltaUsd;
  }

  return priceImpactDiffUsd;
}

export function getMinCollateralFactorForPosition(position: PositionInfoLoaded, openInterestDelta: bigint) {
  const marketInfo = position.marketInfo;

  const isLong = position.isLong;
  const openInterest = getOpenInterestUsd(marketInfo, isLong) + openInterestDelta;
  const minCollateralFactorMultiplier = isLong
    ? marketInfo.minCollateralFactorForOpenInterestLong
    : marketInfo.minCollateralFactorForOpenInterestShort;
  let minCollateralFactor = bigMath.mulDiv(openInterest, minCollateralFactorMultiplier, PRECISION);
  if (marketInfo.tradeMath === "gmsol") {
    minCollateralFactor = getGmsolUsdAmount(minCollateralFactor);
  }
  const minCollateralFactorForMarket = marketInfo.minCollateralFactor;

  if (minCollateralFactorForMarket > minCollateralFactor) {
    minCollateralFactor = minCollateralFactorForMarket;
  }

  return minCollateralFactor;
}

function getFundingAmount({
  latestFundingAmountPerSize,
  positionFundingAmountPerSize,
  positionSizeInUsd,
  roundUpMagnitude,
}: {
  latestFundingAmountPerSize: bigint;
  positionFundingAmountPerSize: bigint;
  positionSizeInUsd: bigint;
  roundUpMagnitude: boolean;
}): bigint {
  const fundingDiffFactor = latestFundingAmountPerSize - positionFundingAmountPerSize;
  // fundingAmountPerSize values are stored with FLOAT_PRECISION_SQRT precision
  return bigMath.mulDiv(positionSizeInUsd, fundingDiffFactor, PRECISION * FLOAT_PRECISION_SQRT, roundUpMagnitude);
}

export type MarketAccrualState = {
  /** the block time the fees are for, in seconds */
  timestamp: bigint;
  fundingUpdatedAt: bigint;
  savedFundingFactorPerSecond: bigint;
  cumulativeBorrowingFactorUpdatedAtLong: bigint;
  cumulativeBorrowingFactorUpdatedAtShort: bigint;
  /** 2.2.1 contracts charge funding at the interval's average rate, earlier ones at its end rate */
  isContractsV2_2_1: boolean;
};

function getSecondsSince(updatedAt: bigint, timestamp: bigint) {
  return updatedAt === 0n || timestamp <= updatedAt ? 0n : timestamp - updatedAt;
}

// Calc.boundMagnitude
function boundMagnitude({ value, min, max }: { value: bigint; min: bigint; max: bigint }) {
  let magnitude = bigMath.abs(value);

  if (magnitude < min) {
    magnitude = min;
  }

  if (magnitude > max) {
    magnitude = max;
  }

  return value < 0n ? -magnitude : magnitude;
}

/**
 * MarketUtils.getNextFundingFactorPerSecond: the side that pays and the rate it pays since the last update, the average
 * of the start and end rates on 2.2.1 contracts and the end rate before them
 */
function getAccruedFundingFactorPerSecond({
  marketInfo,
  savedFundingFactorPerSecond,
  durationInSeconds,
  isContractsV2_2_1,
}: {
  marketInfo: MarketInfo;
  savedFundingFactorPerSecond: bigint;
  durationInSeconds: bigint;
  isContractsV2_2_1: boolean;
}) {
  const longOpenInterest = getOpenInterestForBalance(marketInfo, true);
  const shortOpenInterest = getOpenInterestForBalance(marketInfo, false);
  const diffUsd = bigMath.abs(longOpenInterest - shortOpenInterest);
  const totalOpenInterest = longOpenInterest + shortOpenInterest;

  if ((diffUsd === 0n && marketInfo.fundingIncreaseFactorPerSecond === 0n) || totalOpenInterest === 0n) {
    return { longsPayShorts: true, fundingFactorPerSecond: 0n };
  }

  const diffUsdToOpenInterestFactor = bigMath.mulDiv(
    applyExponentFactor(diffUsd, marketInfo.fundingExponentFactor),
    PRECISION,
    totalOpenInterest
  );

  if (marketInfo.fundingIncreaseFactorPerSecond === 0n) {
    const isLongSkewed = longOpenInterest > shortOpenInterest;

    return {
      longsPayShorts: isLongSkewed,
      fundingFactorPerSecond: bigMath.min(
        applyFactor(diffUsdToOpenInterestFactor, marketInfo.fundingFactor),
        isLongSkewed ? marketInfo.maxFundingFactorPerSecondLong : marketInfo.maxFundingFactorPerSecondShort
      ),
    };
  }

  const saved = savedFundingFactorPerSecond;
  const isSkewedWithFunding =
    (saved > 0n && longOpenInterest > shortOpenInterest) || (saved < 0n && shortOpenInterest > longOpenInterest);
  const shouldIncrease = !isSkewedWithFunding || diffUsdToOpenInterestFactor > marketInfo.thresholdForStableFunding;
  const shouldDecrease =
    !shouldIncrease && diffUsdToOpenInterestFactor < marketInfo.thresholdForDecreaseFunding && saved !== 0n;
  let nextSaved = saved;

  if (shouldIncrease) {
    let increaseFactorPerSecond = applyFactor(diffUsdToOpenInterestFactor, marketInfo.fundingIncreaseFactorPerSecond);

    if (diffUsdToOpenInterestFactor > 0n && increaseFactorPerSecond < marketInfo.minFundingIncreaseRatePerSecond) {
      increaseFactorPerSecond = marketInfo.minFundingIncreaseRatePerSecond;
    }

    const increaseValue = increaseFactorPerSecond * durationInSeconds;
    nextSaved = saved + (longOpenInterest < shortOpenInterest ? -increaseValue : increaseValue);
  } else if (shouldDecrease) {
    const decreaseValue = marketInfo.fundingDecreaseFactorPerSecond * durationInSeconds;
    const sign = saved > 0n ? 1n : -1n;
    nextSaved = bigMath.abs(saved) <= decreaseValue ? sign : (bigMath.abs(saved) - decreaseValue) * sign;
  }

  if (nextSaved === 0n) {
    return { longsPayShorts: true, fundingFactorPerSecond: 0n };
  }

  const isLongFunding = nextSaved > 0n;
  const minFundingFactorPerSecond = isLongFunding
    ? marketInfo.minFundingFactorPerSecondLong
    : marketInfo.minFundingFactorPerSecondShort;
  const maxFundingFactorPerSecond = isLongFunding
    ? marketInfo.maxFundingFactorPerSecondLong
    : marketInfo.maxFundingFactorPerSecondShort;
  nextSaved = boundMagnitude({ value: nextSaved, min: 0n, max: maxFundingFactorPerSecond });
  const endRate = boundMagnitude({ value: nextSaved, min: minFundingFactorPerSecond, max: maxFundingFactorPerSecond });
  // a rate that crossed zero during the interval is charged at its end value
  const isAveraged = isContractsV2_2_1 && (saved === 0n || saved > 0n === nextSaved > 0n);
  const startRate = boundMagnitude({ value: saved, min: minFundingFactorPerSecond, max: maxFundingFactorPerSecond });

  return {
    longsPayShorts: endRate > 0n,
    fundingFactorPerSecond: isAveraged ? (bigMath.abs(startRate) + bigMath.abs(endRate)) / 2n : bigMath.abs(endRate),
  };
}

// MarketUtils.getFundingAmountPerSizeDelta
function getFundingAmountPerSizeDelta({
  fundingUsd,
  openInterest,
  token,
  roundUp,
}: {
  fundingUsd: bigint;
  openInterest: bigint;
  token: TokenData;
  roundUp: boolean;
}) {
  if (fundingUsd === 0n || openInterest === 0n) {
    return 0n;
  }

  const fundingUsdPerSize = bigMath.mulDiv(fundingUsd, PRECISION * FLOAT_PRECISION_SQRT, openInterest, roundUp);
  const numerator = fundingUsdPerSize * expandDecimals(1, token.decimals);

  return roundUp ? roundUpDivision(numerator, token.prices.maxPrice) : numerator / token.prices.maxPrice;
}

/**
 * The funding per size MarketUtils.getNextFundingAmountPerSize adds since the market's last update, for the position's
 * side and collateral, as ReaderPositionUtils applies it
 */
function getAccruedFundingAmountPerSize(p: {
  marketInfo: MarketInfo;
  isLong: boolean;
  isCollateralLongToken: boolean;
  state: MarketAccrualState;
}) {
  const { marketInfo, isLong, isCollateralLongToken, state } = p;
  const none = {
    fundingFeeAmountPerSize: 0n,
    longTokenClaimableAmountPerSize: 0n,
    shortTokenClaimableAmountPerSize: 0n,
  };
  const {
    longInterestUsdUsingLongToken: longLong,
    longInterestUsdUsingShortToken: longShort,
    shortInterestUsdUsingLongToken: shortLong,
    shortInterestUsdUsingShortToken: shortShort,
  } = marketInfo;

  if (longLong === undefined || longShort === undefined || shortLong === undefined || shortShort === undefined) {
    return none;
  }

  const longOpenInterest = longLong + longShort;
  const shortOpenInterest = shortLong + shortShort;

  if (longOpenInterest === 0n || shortOpenInterest === 0n) {
    return none;
  }

  const durationInSeconds = getSecondsSince(state.fundingUpdatedAt, state.timestamp);
  const { longsPayShorts, fundingFactorPerSecond } = getAccruedFundingFactorPerSecond({
    marketInfo,
    savedFundingFactorPerSecond: state.savedFundingFactorPerSecond,
    durationInSeconds,
    isContractsV2_2_1: state.isContractsV2_2_1,
  });
  const divisor = getMarketDivisor(marketInfo);
  const [payingLong, payingShort, payingOpenInterest] = longsPayShorts
    ? [longLong, longShort, longOpenInterest]
    : [shortLong, shortShort, shortOpenInterest];
  const fundingUsd = applyFactor(payingOpenInterest, durationInSeconds * fundingFactorPerSecond) / divisor;
  const fundingUsdForLongCollateral = bigMath.mulDiv(fundingUsd, payingLong, payingOpenInterest);
  const fundingUsdForShortCollateral = bigMath.mulDiv(fundingUsd, payingShort, payingOpenInterest);
  const { longToken, shortToken } = marketInfo;

  // a single token market halves each delta because it applies them once per collateral token, the Reader doubles them back
  if (isLong === longsPayShorts) {
    const fundingFeeAmountPerSize = isCollateralLongToken
      ? getFundingAmountPerSizeDelta({
          fundingUsd: fundingUsdForLongCollateral,
          openInterest: payingLong,
          token: longToken,
          roundUp: true,
        })
      : getFundingAmountPerSizeDelta({
          fundingUsd: fundingUsdForShortCollateral,
          openInterest: payingShort,
          token: shortToken,
          roundUp: true,
        });

    return { ...none, fundingFeeAmountPerSize: fundingFeeAmountPerSize * divisor };
  }

  const receivingOpenInterest = longsPayShorts ? shortOpenInterest : longOpenInterest;

  return {
    ...none,
    longTokenClaimableAmountPerSize:
      getFundingAmountPerSizeDelta({
        fundingUsd: fundingUsdForLongCollateral,
        openInterest: receivingOpenInterest,
        token: longToken,
        roundUp: false,
      }) * divisor,
    shortTokenClaimableAmountPerSize:
      getFundingAmountPerSizeDelta({
        fundingUsd: fundingUsdForShortCollateral,
        openInterest: receivingOpenInterest,
        token: shortToken,
        roundUp: false,
      }) * divisor,
  };
}

export function getContractPositionDynamicFees({
  position,
  marketInfo,
  marketFeeState,
  accrualState,
  referralInfo,
  proDiscountFactor,
  feeDiscountFactor,
}: {
  position: {
    sizeInUsd: bigint;
    sizeInTokens: bigint;
    collateralTokenAddress: string;
    isLong: boolean;
    borrowingFactor: bigint;
    fundingFeeAmountPerSize: bigint;
    longTokenClaimableFundingAmountPerSize: bigint;
    shortTokenClaimableFundingAmountPerSize: bigint;
  };
  marketInfo: MarketInfo;
  marketFeeState: {
    cumulativeBorrowingFactorLong: bigint;
    cumulativeBorrowingFactorShort: bigint;
    fundingFeeAmountPerSizeLongLong: bigint;
    fundingFeeAmountPerSizeLongShort: bigint;
    fundingFeeAmountPerSizeShortLong: bigint;
    fundingFeeAmountPerSizeShortShort: bigint;
    claimableFundingAmountPerSizeLongLong: bigint;
    claimableFundingAmountPerSizeLongShort: bigint;
    claimableFundingAmountPerSizeShortLong: bigint;
    claimableFundingAmountPerSizeShortShort: bigint;
  };
  /** With it the fees include what accrued since the market's last update, as the Reader charges them */
  accrualState?: MarketAccrualState;
  referralInfo?: UserReferralInfo;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
}) {
  const { sizeInUsd, isLong, borrowingFactor } = position;
  const isCollateralLongToken = position.collateralTokenAddress === marketInfo.longToken.address;
  const collateralToken = isCollateralLongToken ? marketInfo.longToken : marketInfo.shortToken;
  const collateralMinPrice = collateralToken.prices.minPrice;

  // MarketUtils.getNextCumulativeBorrowingFactor, at the Reader's borrowing factor per second
  const accruedBorrowingFactor = accrualState
    ? getSecondsSince(
        isLong
          ? accrualState.cumulativeBorrowingFactorUpdatedAtLong
          : accrualState.cumulativeBorrowingFactorUpdatedAtShort,
        accrualState.timestamp
      ) * (isLong ? marketInfo.borrowingFactorPerSecondForLongs : marketInfo.borrowingFactorPerSecondForShorts)
    : 0n;
  const accruedFunding = accrualState
    ? getAccruedFundingAmountPerSize({ marketInfo, isLong, isCollateralLongToken, state: accrualState })
    : undefined;

  const cumulativeBorrowingFactor =
    (isLong ? marketFeeState.cumulativeBorrowingFactorLong : marketFeeState.cumulativeBorrowingFactorShort) +
    accruedBorrowingFactor;

  const borrowingDiffFactor =
    cumulativeBorrowingFactor > borrowingFactor ? cumulativeBorrowingFactor - borrowingFactor : 0n;
  const pendingBorrowingFeesUsd = applyFactor(sizeInUsd, borrowingDiffFactor);

  let latestFundingFeeAmountPerSize = accruedFunding?.fundingFeeAmountPerSize ?? 0n;
  if (isLong) {
    latestFundingFeeAmountPerSize += isCollateralLongToken
      ? marketFeeState.fundingFeeAmountPerSizeLongLong
      : marketFeeState.fundingFeeAmountPerSizeLongShort;
  } else {
    latestFundingFeeAmountPerSize += isCollateralLongToken
      ? marketFeeState.fundingFeeAmountPerSizeShortLong
      : marketFeeState.fundingFeeAmountPerSizeShortShort;
  }

  const fundingFeeAmount = getFundingAmount({
    latestFundingAmountPerSize: latestFundingFeeAmountPerSize,
    positionFundingAmountPerSize: position.fundingFeeAmountPerSize,
    positionSizeInUsd: sizeInUsd,
    roundUpMagnitude: true,
  });

  let latestLongTokenClaimableFundingAmountPerSize = accruedFunding?.longTokenClaimableAmountPerSize ?? 0n;
  let latestShortTokenClaimableFundingAmountPerSize = accruedFunding?.shortTokenClaimableAmountPerSize ?? 0n;

  if (isLong) {
    latestLongTokenClaimableFundingAmountPerSize += marketFeeState.claimableFundingAmountPerSizeLongLong;
    latestShortTokenClaimableFundingAmountPerSize += marketFeeState.claimableFundingAmountPerSizeLongShort;
  } else {
    latestLongTokenClaimableFundingAmountPerSize += marketFeeState.claimableFundingAmountPerSizeShortLong;
    latestShortTokenClaimableFundingAmountPerSize += marketFeeState.claimableFundingAmountPerSizeShortShort;
  }

  const claimableLongTokenAmount = getFundingAmount({
    latestFundingAmountPerSize: latestLongTokenClaimableFundingAmountPerSize,
    positionFundingAmountPerSize: position.longTokenClaimableFundingAmountPerSize,
    positionSizeInUsd: sizeInUsd,
    roundUpMagnitude: false,
  });

  const claimableShortTokenAmount = getFundingAmount({
    latestFundingAmountPerSize: latestShortTokenClaimableFundingAmountPerSize,
    positionFundingAmountPerSize: position.shortTokenClaimableFundingAmountPerSize,
    positionSizeInUsd: sizeInUsd,
    roundUpMagnitude: false,
  });

  const { balanceWasImproved } = getPriceImpactForPosition(marketInfo, -sizeInUsd, isLong, {
    fallbackToZero: true,
    sizeDeltaInTokens: position.sizeInTokens,
  });
  const { positionFeeUsd, discountUsd, uiFeeUsd } = getPositionFee(
    marketInfo,
    sizeInUsd,
    balanceWasImproved,
    referralInfo,
    undefined,
    proDiscountFactor,
    feeDiscountFactor
  );

  const positionFeeAmount = convertToTokenAmount(positionFeeUsd, collateralToken.decimals, collateralMinPrice) ?? 0n;
  const traderDiscountAmount = convertToTokenAmount(discountUsd, collateralToken.decimals, collateralMinPrice) ?? 0n;
  const uiFeeAmount = convertToTokenAmount(uiFeeUsd, collateralToken.decimals, collateralMinPrice) ?? 0n;

  return {
    pendingBorrowingFeesUsd,
    fundingFeeAmount,
    claimableLongTokenAmount,
    claimableShortTokenAmount,
    positionFeeAmount,
    traderDiscountAmount,
    uiFeeAmount,
  };
}

export function getPositionInfo(p: {
  position: Position;
  marketInfo: MarketInfo;
  minCollateralUsd: bigint;
  userReferralInfo?: UserReferralInfo;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  showPnlInLeverage?: boolean;
  uiFeeFactor?: bigint;
}): PositionInfo {
  const { position, marketInfo, minCollateralUsd, userReferralInfo, showPnlInLeverage = true, uiFeeFactor } = p;

  const { indexToken, longToken, shortToken } = marketInfo;
  const isCollateralLongToken = position.collateralTokenAddress === longToken.address;
  const collateralToken = isCollateralLongToken ? longToken : shortToken;
  const pnlToken = position.isLong ? longToken : shortToken;
  const collateralMinPrice = collateralToken.prices.minPrice;

  const markPrice = getMarkPrice({ prices: indexToken.prices, isLong: position.isLong, isIncrease: false });

  const entryPrice = getEntryPrice({
    sizeInTokens: position.sizeInTokens,
    sizeInUsd: position.sizeInUsd,
    indexToken,
  });

  const pendingFundingFeesUsd = convertToUsd(position.fundingFeeAmount, collateralToken.decimals, collateralMinPrice)!;

  const pendingClaimableFundingFeesLongUsd = convertToUsd(
    position.claimableLongTokenAmount,
    longToken.decimals,
    longToken.prices.minPrice
  )!;

  const pendingClaimableFundingFeesShortUsd = convertToUsd(
    position.claimableShortTokenAmount,
    shortToken.decimals,
    shortToken.prices.minPrice
  )!;

  const pendingClaimableFundingFeesUsd = pendingClaimableFundingFeesLongUsd + pendingClaimableFundingFeesShortUsd;

  const totalPendingFeesUsd = getPositionPendingFeesUsd({
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
  });

  const collateralUsd = convertToUsd(position.collateralAmount, collateralToken.decimals, collateralMinPrice)!;
  const remainingCollateralUsd = collateralUsd - totalPendingFeesUsd;
  const remainingCollateralAmount = convertToTokenAmount(
    remainingCollateralUsd,
    collateralToken.decimals,
    collateralMinPrice
  )!;

  const pnl = getPositionPnlUsd({
    marketInfo,
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    markPrice,
    isLong: position.isLong,
    cappedPnlHistory: position,
  });

  const pnlPercentage = collateralUsd !== 0n ? getBasisPoints(pnl, collateralUsd) : 0n;

  const { acceptablePriceInfo: closeAcceptablePriceInfo, netPriceImpactValues } = getExecutionPriceForDecrease({
    marketInfo,
    isLimit: false,
    isLong: position.isLong,
    indexPrice: markPrice,
    sizeDeltaUsd: position.sizeInUsd,
    sizeDeltaInTokens: position.sizeInTokens,
    positionSizeInUsd: position.sizeInUsd,
    positionSizeInTokens: position.sizeInTokens,
    pendingImpactAmount: position.pendingImpactAmount,
  });

  const positionFeeInfo = getPositionFee(
    marketInfo,
    position.sizeInUsd,
    closeAcceptablePriceInfo.balanceWasImproved,
    userReferralInfo,
    uiFeeFactor,
    p.proDiscountFactor,
    p.feeDiscountFactor
  );

  const closingFeeUsd = positionFeeInfo.positionFeeUsd;
  const uiFeeUsd = positionFeeInfo.uiFeeUsd ?? 0n;

  // gmsol withholds the impact beyond the cap from the close output
  const closeCostImpactDeltaUsd =
    netPriceImpactValues.totalImpactDeltaUsd -
    (marketInfo.tradeMath === "gmsol" ? netPriceImpactValues.priceImpactDiffUsd : 0n);

  const netValue = getPositionNetValue({
    collateralUsd,
    pnl,
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
  });

  const pnlAfterFees = getPositionPnlAfterFees({
    pnl,
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
  });

  const pnlAfterFeesPercentage = collateralUsd !== 0n ? getBasisPoints(pnlAfterFees, collateralUsd) : 0n;

  const netValueAfterAllFees = getPositionNetValueAfterAllFees({
    collateralUsd,
    pnl,
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
    netPriceImpactDeltaUsd: closeCostImpactDeltaUsd,
    closingFeeUsd,
  });

  const pnlAfterAllFees = getPositionPnlAfterAllFees({
    pnl,
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
    netPriceImpactDeltaUsd: closeCostImpactDeltaUsd,
    closingFeeUsd,
  });

  const pnlAfterAllFeesPercentage = collateralUsd !== 0n ? getBasisPoints(pnlAfterAllFees, collateralUsd) : 0n;

  const leverage = getLeverage({
    sizeInUsd: position.sizeInUsd,
    collateralUsd,
    pnl: showPnlInLeverage ? pnl : undefined,
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
  });

  const leverageWithPnl = getLeverage({
    sizeInUsd: position.sizeInUsd,
    collateralUsd,
    pnl,
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
  });

  const leverageWithoutPnl = getLeverage({
    sizeInUsd: position.sizeInUsd,
    collateralUsd,
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
    pnl: undefined,
  });

  const maxAllowedLeverage = getMaxAllowedLeverage({
    marketAddress: marketInfo.marketTokenAddress,
    minCollateralFactor: marketInfo.minCollateralFactor,
    minCollateralFactorForLiquidation: marketInfo.minCollateralFactorForLiquidation,
    positionFeeFactorForBalanceWasNotImproved: marketInfo.positionFeeFactorForBalanceWasNotImproved,
  });
  const hasLowCollateral = (leverage !== undefined && leverage > maxAllowedLeverage) || false;

  const liquidationPrice = getLiquidationPrice({
    marketInfo,
    collateralToken,
    sizeInUsd: position.sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    collateralUsd,
    collateralAmount: position.collateralAmount,
    pendingImpactAmount: position.pendingImpactAmount,
    userReferralInfo,
    proDiscountFactor: p.proDiscountFactor,
    feeDiscountFactor: p.feeDiscountFactor,
    minCollateralUsd,
    pendingBorrowingFeesUsd: position.pendingBorrowingFeesUsd,
    pendingFundingFeesUsd,
    fundingFeeAmount: position.fundingFeeAmount,
    isLong: position.isLong,
    cappedPnlHistory: position,
  });

  const indexName = getMarketIndexName({ indexToken, isSpotOnly: false });
  const poolName = getMarketPoolName({ longToken, shortToken });

  const market: Market = {
    marketTokenAddress: marketInfo.marketTokenAddress,
    indexTokenAddress: marketInfo.indexTokenAddress,
    longTokenAddress: marketInfo.longTokenAddress,
    shortTokenAddress: marketInfo.shortTokenAddress,
    isSameCollaterals: marketInfo.isSameCollaterals,
    isSpotOnly: marketInfo.isSpotOnly,
    name: marketInfo.name,
    data: marketInfo.data,
  };

  return {
    ...position,
    pendingImpactAmount: marketInfo.tradeMath === "gmsol" ? 0n : position.pendingImpactAmount,
    market,
    marketInfo,
    indexName,
    poolName,
    indexToken,
    collateralToken,
    pnlToken,
    longToken,
    shortToken,
    markPrice,
    entryPrice,
    liquidationPrice,
    collateralUsd,
    remainingCollateralUsd,
    remainingCollateralAmount,
    hasLowCollateral,
    leverage,
    leverageWithPnl,
    leverageWithoutPnl,
    pnl,
    pnlPercentage,
    pnlAfterFees,
    pnlAfterFeesPercentage,
    netValueAfterAllFees,
    pnlAfterAllFees,
    pnlAfterAllFeesPercentage,
    netValue,
    netPriceImapctDeltaUsd: netPriceImpactValues.totalImpactDeltaUsd,
    priceImpactDiffUsd: netPriceImpactValues.priceImpactDiffUsd,
    pendingImpactUsd: netPriceImpactValues.proportionalPendingImpactDeltaUsd,
    closePriceImpactDeltaUsd: closeAcceptablePriceInfo.priceImpactDeltaUsd,
    closingFeeUsd,
    uiFeeUsd,
    pendingFundingFeesUsd,
    pendingClaimableFundingFeesUsd,
    ...(marketInfo.tradeMath === "gmsol" ? { fundingSettlement: "nextOrder" as const } : {}),
  };
}
