import mapValues from "lodash/mapValues";
import { zeroHash } from "viem";

import { getSwapFee } from "domain/synthetics/fees";
import { GlvInfo, MarketInfo, MarketsInfoData } from "domain/synthetics/markets";
import { TokenData, convertToTokenAmount, convertToUsd } from "domain/synthetics/tokens";
import { ERC20Address } from "domain/tokens";
import { PRECISION, applyFactor, roundUpDivision } from "lib/numbers";
import { getWrappedToken } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { getMarketPnl, getPoolUsdWithoutPnl } from "sdk/utils/markets";
import { SwapPricingType } from "sdk/utils/orders/types";
import { getSwapPathStats } from "sdk/utils/swap/swapStats";
import type { WithdrawnPool } from "sdk/utils/swap/types";
import { FindSwapPath, SwapPathStats, WithdrawalAmounts } from "sdk/utils/trade/types";

export function getWithdrawalAmounts(p: {
  marketInfo: MarketInfo;
  marketToken: TokenData;
  marketTokenAmount: bigint;
  longTokenAmount: bigint;
  shortTokenAmount: bigint;
  wrappedReceiveTokenAddress?: ERC20Address;
  receiveToken?: TokenData;
  receiveTokenAmount?: bigint;
  uiFeeFactor: bigint;
  strategy: "byMarketToken" | "byLongCollateral" | "byShortCollateral" | "byCollaterals";
  forShift?: boolean;
  glvInfo?: GlvInfo;
  glvTokenAmount?: bigint;
  glvToken?: TokenData;
  findSwapPath?: FindSwapPath;
  createFindSwapPath?: (marketsInfoData: MarketsInfoData, withdrawnPool: WithdrawnPool) => FindSwapPath;
  chainId?: number;
  marketsInfoData?: MarketsInfoData;
  swapFeeReceiverFactor?: bigint;
  isSameCollaterals?: boolean;
}): WithdrawalAmounts {
  const {
    marketInfo,
    marketToken,
    marketTokenAmount,
    longTokenAmount,
    shortTokenAmount,
    uiFeeFactor,
    strategy,
    glvInfo,
    glvToken,
    glvTokenAmount,
    findSwapPath,
    wrappedReceiveTokenAddress,
    receiveToken,
    receiveTokenAmount,
    isSameCollaterals,
  } = p;

  const { longToken, shortToken } = marketInfo;

  const longPoolAmount = marketInfo.longPoolAmount;
  const shortPoolAmount = marketInfo.shortPoolAmount;

  const longPoolUsd = convertToUsd(longPoolAmount, longToken.decimals, longToken.prices.maxPrice)!;
  const shortPoolUsd = convertToUsd(shortPoolAmount, shortToken.decimals, shortToken.prices.maxPrice)!;

  const totalPoolUsd = longPoolUsd + shortPoolUsd;

  const values: WithdrawalAmounts = {
    marketTokenAmount: 0n,
    marketTokenUsd: 0n,
    longTokenAmount: 0n,
    longTokenBeforeSwapAmount: 0n,
    longTokenUsd: 0n,
    shortTokenAmount: 0n,
    shortTokenBeforeSwapAmount: 0n,
    shortTokenUsd: 0n,
    glvTokenAmount: 0n,
    glvTokenUsd: 0n,
    swapFeeUsd: 0n,
    uiFeeUsd: 0n,
    swapPriceImpactDeltaUsd: 0n,
    longTokenSwapPathStats: undefined,
    shortTokenSwapPathStats: undefined,
  };

  if (totalPoolUsd == 0n) {
    if (strategy === "byMarketToken") {
      values.marketTokenAmount = marketTokenAmount;
      values.glvTokenAmount = glvTokenAmount ?? 0n;
    }

    return values;
  }

  if (strategy === "byMarketToken") {
    if (glvInfo) {
      values.glvTokenAmount = glvTokenAmount!;
      values.glvTokenUsd = convertToUsd(glvTokenAmount, glvToken?.decimals, glvToken?.prices.minPrice)!;
      values.marketTokenAmount = convertToTokenAmount(
        values.glvTokenUsd,
        marketToken.decimals,
        marketToken.prices.maxPrice
      )!;
    } else {
      values.marketTokenAmount = marketTokenAmount;
    }

    values.marketTokenUsd = convertToUsd(values.marketTokenAmount, marketToken.decimals, marketToken.prices.minPrice)!;

    const { longSwapFeeUsd, shortSwapFeeUsd, longPoolDecreaseUsd, shortPoolDecreaseUsd, ...outputs } =
      getWithdrawalOutputs({
        marketInfo,
        marketTokenUsd: values.marketTokenUsd,
        swapFeeReceiverFactor: p.swapFeeReceiverFactor ?? 0n,
        forShift: p.forShift,
      });

    const longUiFeeUsd = applyFactor(outputs.longTokenUsd, uiFeeFactor);
    const shortUiFeeUsd = applyFactor(outputs.shortTokenUsd, uiFeeFactor);

    values.uiFeeUsd = applyFactor(values.marketTokenUsd, uiFeeFactor);
    values.swapFeeUsd = longSwapFeeUsd + shortSwapFeeUsd;

    values.longTokenUsd = outputs.longTokenUsd - longSwapFeeUsd - longUiFeeUsd;
    values.shortTokenUsd = outputs.shortTokenUsd - shortSwapFeeUsd - shortUiFeeUsd;

    values.longTokenAmount = convertToTokenAmount(values.longTokenUsd, longToken.decimals, longToken.prices.maxPrice)!;
    values.longTokenBeforeSwapAmount = values.longTokenAmount;
    values.shortTokenAmount = convertToTokenAmount(
      values.shortTokenUsd,
      shortToken.decimals,
      shortToken.prices.maxPrice
    )!;
    values.shortTokenBeforeSwapAmount = values.shortTokenAmount;

    if (wrappedReceiveTokenAddress === longToken.address) {
      const shortToLongSwapPathStats = getSwapPathStatsAfterWithdrawal(p, {
        tokenInAddress: shortToken.address,
        usdIn: getSwapUsdIn(shortToken, values.shortTokenAmount),
        longPoolDecreaseUsd,
        shortPoolDecreaseUsd,
      });
      if (!shortToLongSwapPathStats) {
        return values;
      }
      values.shortTokenUsd = 0n;
      values.shortTokenAmount = 0n;
      values.shortTokenSwapPathStats = shortToLongSwapPathStats;
      values.longTokenUsd += shortToLongSwapPathStats.usdOut;
      values.longTokenAmount += shortToLongSwapPathStats.amountOut;
    } else if (wrappedReceiveTokenAddress === shortToken.address) {
      const longToShortSwapPathStats = getSwapPathStatsAfterWithdrawal(p, {
        tokenInAddress: longToken.address,
        usdIn: getSwapUsdIn(longToken, values.longTokenAmount),
        longPoolDecreaseUsd,
        shortPoolDecreaseUsd,
      });
      if (!longToShortSwapPathStats) {
        return values;
      }
      values.longTokenUsd = 0n;
      values.longTokenAmount = 0n;
      values.longTokenSwapPathStats = longToShortSwapPathStats;
      values.shortTokenUsd += longToShortSwapPathStats.usdOut;
      values.shortTokenAmount += longToShortSwapPathStats.amountOut;
    } else if (isSameCollaterals && wrappedReceiveTokenAddress) {
      const [longToReceiveSwapPathStats, shortToReceiveSwapPathStats] = findSequentialSwapPaths(
        findSwapPath!,
        getSwapUsdIn(longToken, values.longTokenAmount),
        getSwapUsdIn(shortToken, values.shortTokenAmount)
      );
      if (!longToReceiveSwapPathStats || !shortToReceiveSwapPathStats) {
        return values;
      }
      values.longTokenSwapPathStats = longToReceiveSwapPathStats;
      values.shortTokenSwapPathStats = shortToReceiveSwapPathStats;
    }
  } else {
    const isSingleTokenReceive = wrappedReceiveTokenAddress !== undefined && !isSameCollaterals;

    if (isSingleTokenReceive) {
      if (strategy === "byLongCollateral" && longPoolUsd > 0 && wrappedReceiveTokenAddress === longToken.address) {
        values.longTokenAmount = longTokenAmount;
        values.longTokenUsd = convertToUsd(longTokenAmount, longToken.decimals, longToken.prices.maxPrice)!;
      } else if (
        strategy === "byShortCollateral" &&
        shortPoolUsd > 0 &&
        wrappedReceiveTokenAddress === shortToken.address
      ) {
        values.shortTokenAmount = shortTokenAmount;
        values.shortTokenUsd = convertToUsd(shortTokenAmount, shortToken.decimals, shortToken.prices.maxPrice)!;
      }
    } else {
      if (isSameCollaterals) {
        const isReceiveTokenSwapped =
          wrappedReceiveTokenAddress !== undefined && wrappedReceiveTokenAddress !== longToken.address;

        let collateralBeforeSwapAmount = bigMath.max(longTokenAmount, shortTokenAmount);

        if (receiveToken && receiveTokenAmount !== undefined) {
          collateralBeforeSwapAmount = getCollateralAmountForReceive({
            receiveToken,
            receiveTokenAmount,
            collateralToken: longToken,
            findSwapPath: isReceiveTokenSwapped ? findSwapPath : undefined,
          });
        }

        values.longTokenAmount = collateralBeforeSwapAmount / 2n;
        values.longTokenBeforeSwapAmount = values.longTokenAmount;
        values.shortTokenAmount = collateralBeforeSwapAmount - values.longTokenAmount;
        values.shortTokenBeforeSwapAmount = values.shortTokenAmount;
        values.longTokenUsd = convertToUsd(values.longTokenAmount, longToken.decimals, longToken.prices.maxPrice)!;
        values.shortTokenUsd = convertToUsd(values.shortTokenAmount, shortToken.decimals, shortToken.prices.maxPrice)!;

        if (isReceiveTokenSwapped) {
          const [longToReceiveSwapPathStats, shortToReceiveSwapPathStats] = findSequentialSwapPaths(
            findSwapPath!,
            getSwapUsdIn(longToken, values.longTokenAmount),
            getSwapUsdIn(shortToken, values.shortTokenAmount)
          );
          if (longToReceiveSwapPathStats && shortToReceiveSwapPathStats) {
            values.longTokenSwapPathStats = longToReceiveSwapPathStats;
            values.shortTokenSwapPathStats = shortToReceiveSwapPathStats;
          }
        }
      } else if (strategy === "byLongCollateral" && longPoolUsd > 0) {
        values.longTokenAmount = longTokenAmount;
        values.longTokenBeforeSwapAmount = values.longTokenAmount;
        values.longTokenUsd = convertToUsd(longTokenAmount, longToken.decimals, longToken.prices.maxPrice)!;
        values.shortTokenUsd = bigMath.mulDiv(values.longTokenUsd, shortPoolUsd, longPoolUsd);
        values.shortTokenAmount = convertToTokenAmount(
          values.shortTokenUsd,
          shortToken.decimals,
          shortToken.prices.maxPrice
        )!;
        values.shortTokenBeforeSwapAmount = values.shortTokenAmount;
      } else if (strategy === "byShortCollateral" && shortPoolUsd > 0) {
        values.shortTokenAmount = shortTokenAmount;
        values.shortTokenBeforeSwapAmount = values.shortTokenAmount;
        values.shortTokenUsd = convertToUsd(shortTokenAmount, shortToken.decimals, shortToken.prices.maxPrice)!;
        values.longTokenUsd = bigMath.mulDiv(values.shortTokenUsd, longPoolUsd, shortPoolUsd);
        values.longTokenAmount = convertToTokenAmount(
          values.longTokenUsd,
          longToken.decimals,
          longToken.prices.maxPrice
        )!;
        values.longTokenBeforeSwapAmount = values.longTokenAmount;
      } else if (strategy === "byCollaterals") {
        values.longTokenAmount = longTokenAmount;
        values.longTokenBeforeSwapAmount = values.longTokenAmount;
        values.longTokenUsd = convertToUsd(longTokenAmount, longToken.decimals, longToken.prices.maxPrice)!;
        values.shortTokenAmount = shortTokenAmount;
        values.shortTokenBeforeSwapAmount = values.shortTokenAmount;
        values.shortTokenUsd = convertToUsd(shortTokenAmount, shortToken.decimals, shortToken.prices.maxPrice)!;

        values.uiFeeUsd = applyFactor(values.longTokenUsd + values.shortTokenUsd, uiFeeFactor);
        values.marketTokenUsd += values.uiFeeUsd;
      }
    }

    values.marketTokenUsd = values.marketTokenUsd + values.longTokenUsd + values.shortTokenUsd;
    if (!p.forShift) {
      values.swapFeeUsd = getSwapFee(
        p.marketInfo,
        values.longTokenUsd + values.shortTokenUsd,
        false,
        SwapPricingType.Withdrawal
      );
    }

    values.marketTokenUsd = values.marketTokenUsd + values.swapFeeUsd;
    values.marketTokenAmount = convertToTokenAmount(
      values.marketTokenUsd,
      marketToken.decimals,
      marketToken.prices.minPrice
    )!;

    if (glvInfo) {
      values.glvTokenUsd = convertToUsd(values.marketTokenAmount, marketToken.decimals, marketToken.prices.maxPrice)!;
      values.glvTokenAmount = convertToTokenAmount(values.glvTokenUsd, glvToken?.decimals, glvToken?.prices.minPrice)!;
    }

    if (isSingleTokenReceive && values.marketTokenAmount > 0n) {
      return getWithdrawalAmountsForReceive(p, values);
    }
  }

  return values;
}

type ReceiveQuote = { payAmount: bigint; amounts: WithdrawalAmounts; receiveAmount: bigint };

const RECEIVE_QUOTE_PROPORTIONAL_STEPS = 2;
const RECEIVE_QUOTE_MAX_STEPS = 24;
const RECEIVE_QUOTE_TOLERANCE_DIVISOR = 1_000_000n;

function getWithdrawalAmountsForReceive(
  p: Parameters<typeof getWithdrawalAmounts>[0],
  estimate: WithdrawalAmounts
): WithdrawalAmounts {
  const isGlv = Boolean(p.glvInfo);
  const isLongReceived = p.wrappedReceiveTokenAddress === p.marketInfo.longToken.address;
  const targetAmount = isLongReceived ? p.longTokenAmount : p.shortTokenAmount;
  const toleranceAmount = targetAmount / RECEIVE_QUOTE_TOLERANCE_DIVISOR;
  const quotes: ReceiveQuote[] = [];

  const getQuote = (payAmount: bigint): ReceiveQuote => {
    const amounts = getWithdrawalAmounts({
      ...p,
      strategy: "byMarketToken",
      marketTokenAmount: payAmount,
      glvTokenAmount: payAmount,
    });
    const quote = {
      payAmount,
      amounts,
      receiveAmount: isLongReceived ? amounts.longTokenAmount : amounts.shortTokenAmount,
    };
    quotes.push(quote);

    return quote;
  };
  const getIsSwapFailed = ({ amounts }: ReceiveQuote) => {
    const swappedAmount = isLongReceived ? amounts.shortTokenBeforeSwapAmount : amounts.longTokenBeforeSwapAmount;
    const swapPathStats = isLongReceived ? amounts.shortTokenSwapPathStats : amounts.longTokenSwapPathStats;

    return swappedAmount > 0n && (swapPathStats?.usdOut ?? 0n) === 0n;
  };
  const getIsWithinTolerance = (quote: ReceiveQuote) =>
    !getIsSwapFailed(quote) &&
    quote.receiveAmount >= targetAmount &&
    quote.receiveAmount <= targetAmount + toleranceAmount;

  let quote = getQuote(isGlv ? estimate.glvTokenAmount : estimate.marketTokenAmount);

  let highestShortPayAmount = 0n;
  let lowestOverPayAmount: bigint | undefined;
  let overshootFactor = 1n;

  for (let step = 0; step < RECEIVE_QUOTE_MAX_STEPS && !getIsWithinTolerance(quote); step++) {
    const isSwapFailed = getIsSwapFailed(quote);
    const isBelowTarget = !isSwapFailed && quote.receiveAmount < targetAmount;

    if (isBelowTarget) {
      highestShortPayAmount = bigMath.max(highestShortPayAmount, quote.payAmount);
    } else {
      lowestOverPayAmount =
        lowestOverPayAmount === undefined ? quote.payAmount : bigMath.min(lowestOverPayAmount, quote.payAmount);
    }

    const isOvershot = isBelowTarget && step >= RECEIVE_QUOTE_PROPORTIONAL_STEPS;
    const stepTargetAmount = isOvershot
      ? targetAmount + (targetAmount - quote.receiveAmount) * overshootFactor
      : targetAmount;
    overshootFactor = isOvershot ? overshootFactor * 2n : 1n;

    let nextPayAmount = isSwapFailed
      ? 0n
      : quote.receiveAmount === 0n
        ? quote.payAmount * 2n
        : roundUpDivision(quote.payAmount * stepTargetAmount, quote.receiveAmount);

    if (
      lowestOverPayAmount !== undefined &&
      (nextPayAmount <= highestShortPayAmount || nextPayAmount >= lowestOverPayAmount)
    ) {
      nextPayAmount = (highestShortPayAmount + lowestOverPayAmount) / 2n;
    }

    if (nextPayAmount <= highestShortPayAmount || nextPayAmount === quote.payAmount) {
      break;
    }

    quote = getQuote(nextPayAmount);
  }

  const paidQuotes = quotes.filter((paidQuote) => !getIsSwapFailed(paidQuote) && paidQuote.receiveAmount > 0n);
  const reachingQuotes = paidQuotes.filter((paidQuote) => paidQuote.receiveAmount >= targetAmount);

  if (reachingQuotes.length) {
    return reachingQuotes.reduce((cheapest, next) => (next.payAmount < cheapest.payAmount ? next : cheapest)).amounts;
  }

  return (
    paidQuotes.reduce<ReceiveQuote | undefined>(
      (highest, next) => (highest === undefined || next.receiveAmount > highest.receiveAmount ? next : highest),
      undefined
    ) ?? quotes[0]
  ).amounts;
}

function getSwapPathStatsAfterWithdrawal(
  p: Parameters<typeof getWithdrawalAmounts>[0],
  {
    tokenInAddress,
    usdIn,
    longPoolDecreaseUsd,
    shortPoolDecreaseUsd,
  }: { tokenInAddress: string; usdIn: bigint; longPoolDecreaseUsd: bigint; shortPoolDecreaseUsd: bigint }
): SwapPathStats | undefined {
  const { marketInfo, createFindSwapPath, marketsInfoData, chainId } = p;

  if (!createFindSwapPath || !marketsInfoData || chainId === undefined) {
    return undefined;
  }

  const marketsInfoDataAfterWithdrawal = getMarketsInfoDataAfterWithdrawal(
    marketsInfoData,
    marketInfo,
    longPoolDecreaseUsd,
    shortPoolDecreaseUsd
  );
  const withdrawnPool: WithdrawnPool = {
    marketAddress: marketInfo.marketTokenAddress,
    tokenInAddress,
    tokenInPoolAmountBeforeWithdrawal:
      tokenInAddress === marketInfo.longTokenAddress ? marketInfo.longPoolAmount : marketInfo.shortPoolAmount,
  };
  const swapPathStats = createFindSwapPath(marketsInfoDataAfterWithdrawal, withdrawnPool)(usdIn);

  if (swapPathStats || marketInfo.isDisabled) {
    return swapPathStats;
  }

  return getSwapPathStats({
    marketsInfoData: marketsInfoDataAfterWithdrawal,
    swapPath: [marketInfo.marketTokenAddress],
    initialCollateralAddress: tokenInAddress,
    wrappedNativeTokenAddress: getWrappedToken(chainId).address,
    usdIn,
    shouldUnwrapNativeToken: false,
    shouldApplyPriceImpact: true,
    swapPricingType: SwapPricingType.Swap,
    withdrawnPool,
  });
}

function getWithdrawalOutputs({
  marketInfo,
  marketTokenUsd,
  swapFeeReceiverFactor,
  forShift,
}: {
  marketInfo: MarketInfo;
  marketTokenUsd: bigint;
  swapFeeReceiverFactor: bigint;
  forShift?: boolean;
}) {
  const { longToken, shortToken } = marketInfo;
  const longPoolUsd = convertToUsd(marketInfo.longPoolAmount, longToken.decimals, longToken.prices.maxPrice)!;
  const shortPoolUsd = convertToUsd(marketInfo.shortPoolAmount, shortToken.decimals, shortToken.prices.maxPrice)!;
  const totalPoolUsd = longPoolUsd + shortPoolUsd;

  const longTokenUsd = totalPoolUsd > 0n ? bigMath.mulDiv(marketTokenUsd, longPoolUsd, totalPoolUsd) : 0n;
  const shortTokenUsd = totalPoolUsd > 0n ? bigMath.mulDiv(marketTokenUsd, shortPoolUsd, totalPoolUsd) : 0n;

  // TODO MLTCH: add atomic swap fees
  const longSwapFeeUsd = forShift ? 0n : getSwapFee(marketInfo, longTokenUsd, false, SwapPricingType.Withdrawal);
  const shortSwapFeeUsd = forShift ? 0n : getSwapFee(marketInfo, shortTokenUsd, false, SwapPricingType.Withdrawal);

  return {
    longTokenUsd,
    shortTokenUsd,
    longSwapFeeUsd,
    shortSwapFeeUsd,
    longPoolDecreaseUsd: longTokenUsd - longSwapFeeUsd + applyFactor(longSwapFeeUsd, swapFeeReceiverFactor),
    shortPoolDecreaseUsd: shortTokenUsd - shortSwapFeeUsd + applyFactor(shortSwapFeeUsd, swapFeeReceiverFactor),
  };
}

export function getWithdrawalPoolDecreaseAmounts(p: {
  marketInfo: MarketInfo;
  marketTokenUsd: bigint;
  swapFeeReceiverFactor: bigint;
}) {
  const { longPoolDecreaseUsd, shortPoolDecreaseUsd } = getWithdrawalOutputs(p);

  return getPoolDecreaseAmounts(p.marketInfo, longPoolDecreaseUsd, shortPoolDecreaseUsd);
}

function getPoolDecreaseAmounts(marketInfo: MarketInfo, longPoolDecreaseUsd: bigint, shortPoolDecreaseUsd: bigint) {
  const { longToken, shortToken } = marketInfo;

  return {
    longPoolDecrease: convertToTokenAmount(longPoolDecreaseUsd, longToken.decimals, longToken.prices.maxPrice)!,
    shortPoolDecrease: convertToTokenAmount(shortPoolDecreaseUsd, shortToken.decimals, shortToken.prices.maxPrice)!,
  };
}

function getMarketInfoAfterWithdrawal(
  marketInfo: MarketInfo,
  longPoolDecreaseUsd: bigint,
  shortPoolDecreaseUsd: bigint
): MarketInfo {
  const { longPoolDecrease, shortPoolDecrease } = getPoolDecreaseAmounts(
    marketInfo,
    longPoolDecreaseUsd,
    shortPoolDecreaseUsd
  );

  return {
    ...getMarketInfoWithVirtualPoolDecrease(marketInfo, longPoolDecrease, shortPoolDecrease),
    longPoolAmount: marketInfo.longPoolAmount - longPoolDecrease,
    shortPoolAmount: marketInfo.shortPoolAmount - shortPoolDecrease,
  };
}

function getMarketsInfoDataAfterWithdrawal(
  marketsInfoData: MarketsInfoData,
  marketInfo: MarketInfo,
  longPoolDecreaseUsd: bigint,
  shortPoolDecreaseUsd: bigint
): MarketsInfoData {
  const { virtualMarketId } = marketInfo;
  const hasVirtualMarket = Boolean(virtualMarketId) && virtualMarketId !== zeroHash;
  const { longPoolDecrease, shortPoolDecrease } = getPoolDecreaseAmounts(
    marketInfo,
    longPoolDecreaseUsd,
    shortPoolDecreaseUsd
  );

  return mapValues(marketsInfoData, (market) => {
    if (market.marketTokenAddress === marketInfo.marketTokenAddress) {
      return getMarketInfoAfterWithdrawal(marketInfo, longPoolDecreaseUsd, shortPoolDecreaseUsd);
    }

    return hasVirtualMarket && market.virtualMarketId === virtualMarketId
      ? getMarketInfoWithVirtualPoolDecrease(market, longPoolDecrease, shortPoolDecrease)
      : market;
  });
}

function getMarketInfoWithVirtualPoolDecrease(
  marketInfo: MarketInfo,
  longPoolDecrease: bigint,
  shortPoolDecrease: bigint
): MarketInfo {
  return {
    ...marketInfo,
    virtualPoolAmountForLongToken: bigMath.max(marketInfo.virtualPoolAmountForLongToken - longPoolDecrease, 0n),
    virtualPoolAmountForShortToken: bigMath.max(marketInfo.virtualPoolAmountForShortToken - shortPoolDecrease, 0n),
  };
}

export function getWithdrawalPnlFactorExceeded(p: {
  marketInfo: MarketInfo;
  marketTokenUsd: bigint;
  swapFeeReceiverFactor: bigint;
}) {
  const { longPoolDecreaseUsd, shortPoolDecreaseUsd } = getWithdrawalOutputs(p);
  const marketInfoAfterWithdrawal = getMarketInfoAfterWithdrawal(
    p.marketInfo,
    longPoolDecreaseUsd,
    shortPoolDecreaseUsd
  );

  return (
    getWithdrawalPnlFactorExceededForSide(marketInfoAfterWithdrawal, true) ??
    getWithdrawalPnlFactorExceededForSide(marketInfoAfterWithdrawal, false)
  );
}

function getWithdrawalPnlFactorExceededForSide(marketInfo: MarketInfo, isLong: boolean) {
  const poolUsd = getPoolUsdWithoutPnl(marketInfo, isLong, "minPrice");
  const pnl = getMarketPnl(marketInfo, isLong, false);
  const maxPnlFactor = isLong ? marketInfo.maxPnlFactorForWithdrawalsLong : marketInfo.maxPnlFactorForWithdrawalsShort;

  if (maxPnlFactor === undefined || poolUsd <= 0n || pnl <= 0n) {
    return undefined;
  }

  const pnlToPoolFactor = bigMath.mulDiv(pnl, PRECISION, poolUsd);

  return pnlToPoolFactor > maxPnlFactor ? { isLong, pnlToPoolFactor, maxPnlFactor } : undefined;
}

/** The collateral a same-collateral pool has to pay out, so that its swap gives the wanted amount of the receive token */
export function getCollateralAmountForReceive(p: {
  receiveToken: TokenData;
  receiveTokenAmount: bigint;
  collateralToken: TokenData;
  findSwapPath: FindSwapPath | undefined;
}): bigint {
  const { receiveToken, collateralToken } = p;
  const preferredUsdOut = convertToUsd(p.receiveTokenAmount, receiveToken.decimals, receiveToken.prices.minPrice)!;
  const approximateSwapPathStats = p.findSwapPath?.(preferredUsdOut);
  const adjustedUsdIn =
    approximateSwapPathStats && approximateSwapPathStats.usdOut > 0n
      ? bigMath.mulDiv(preferredUsdOut, preferredUsdOut, approximateSwapPathStats.usdOut)
      : preferredUsdOut;

  return convertToTokenAmount(adjustedUsdIn, collateralToken.decimals, collateralToken.prices.minPrice)!;
}

// getSwapStats turns usdIn back into tokens at the min price
function getSwapUsdIn(token: TokenData, amount: bigint) {
  return convertToUsd(amount, token.decimals, token.prices.minPrice)!;
}

// TODO PRO-4414: stopgap. Quotes the second swap as (both swaps together) minus (first swap), so only the totals are
// split and the steps still describe the combined swap. The proper fix is to quote it against the pool state left by
// the first.
function findSequentialSwapPaths(
  findSwapPath: FindSwapPath,
  firstUsdIn: bigint,
  secondUsdIn: bigint
): [SwapPathStats | undefined, SwapPathStats | undefined] {
  const firstSwapPathStats = findSwapPath(firstUsdIn);
  const combinedSwapPathStats = findSwapPath(firstUsdIn + secondUsdIn);

  if (!firstSwapPathStats || !combinedSwapPathStats) {
    return [firstSwapPathStats, undefined];
  }

  const secondSwapPathStats: SwapPathStats = {
    ...combinedSwapPathStats,
    totalSwapPriceImpactDeltaUsd:
      combinedSwapPathStats.totalSwapPriceImpactDeltaUsd - firstSwapPathStats.totalSwapPriceImpactDeltaUsd,
    totalSwapFeeUsd: combinedSwapPathStats.totalSwapFeeUsd - firstSwapPathStats.totalSwapFeeUsd,
    totalFeesDeltaUsd: combinedSwapPathStats.totalFeesDeltaUsd - firstSwapPathStats.totalFeesDeltaUsd,
    usdOut: combinedSwapPathStats.usdOut - firstSwapPathStats.usdOut,
    amountOut: combinedSwapPathStats.amountOut - firstSwapPathStats.amountOut,
  };

  return [firstSwapPathStats, secondSwapPathStats];
}
