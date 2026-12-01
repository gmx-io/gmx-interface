import { getSwapFee } from "domain/synthetics/fees";
import { GlvInfo, MarketInfo } from "domain/synthetics/markets";
import { TokenData, convertToTokenAmount, convertToUsd } from "domain/synthetics/tokens";
import { ERC20Address } from "domain/tokens";
import { applyFactor } from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";
import { SwapPricingType } from "sdk/utils/orders/types";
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

    values.longTokenUsd = bigMath.mulDiv(values.marketTokenUsd, longPoolUsd, totalPoolUsd);
    values.shortTokenUsd = bigMath.mulDiv(values.marketTokenUsd, shortPoolUsd, totalPoolUsd);

    // TODO MLTCH: add atomic swap fees
    const longSwapFeeUsd = p.forShift
      ? 0n
      : getSwapFee(p.marketInfo, values.longTokenUsd, false, SwapPricingType.Withdrawal);
    const shortSwapFeeUsd = p.forShift
      ? 0n
      : getSwapFee(p.marketInfo, values.shortTokenUsd, false, SwapPricingType.Withdrawal);

    const longUiFeeUsd = applyFactor(values.longTokenUsd, uiFeeFactor);
    const shortUiFeeUsd = applyFactor(values.shortTokenUsd, uiFeeFactor);

    values.uiFeeUsd = applyFactor(values.marketTokenUsd, uiFeeFactor);
    values.swapFeeUsd = longSwapFeeUsd + shortSwapFeeUsd;

    values.longTokenUsd = values.longTokenUsd - longSwapFeeUsd - longUiFeeUsd;
    values.shortTokenUsd = values.shortTokenUsd - shortSwapFeeUsd - shortUiFeeUsd;

    values.longTokenAmount = convertToTokenAmount(values.longTokenUsd, longToken.decimals, longToken.prices.maxPrice)!;
    values.longTokenBeforeSwapAmount = values.longTokenAmount;
    values.shortTokenAmount = convertToTokenAmount(
      values.shortTokenUsd,
      shortToken.decimals,
      shortToken.prices.maxPrice
    )!;
    values.shortTokenBeforeSwapAmount = values.shortTokenAmount;

    if (wrappedReceiveTokenAddress === longToken.address) {
      const shortToLongSwapPathStats = findSwapPath!(getSwapUsdIn(shortToken, values.shortTokenAmount));
      if (!shortToLongSwapPathStats) {
        return values;
      }
      values.shortTokenUsd = 0n;
      values.shortTokenAmount = 0n;
      values.shortTokenSwapPathStats = shortToLongSwapPathStats;
      values.longTokenUsd += shortToLongSwapPathStats.usdOut;
      values.longTokenAmount = convertToTokenAmount(
        values.longTokenUsd,
        longToken.decimals,
        longToken.prices.maxPrice
      )!;
    } else if (wrappedReceiveTokenAddress === shortToken.address) {
      const longToShortSwapPathStats = findSwapPath!(getSwapUsdIn(longToken, values.longTokenAmount));
      if (!longToShortSwapPathStats) {
        return values;
      }
      values.longTokenUsd = 0n;
      values.longTokenAmount = 0n;
      values.longTokenSwapPathStats = longToShortSwapPathStats;
      values.shortTokenUsd += longToShortSwapPathStats.usdOut;
      values.shortTokenAmount = convertToTokenAmount(
        values.shortTokenUsd,
        shortToken.decimals,
        shortToken.prices.maxPrice
      )!;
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
    if (wrappedReceiveTokenAddress && !isSameCollaterals) {
      if (strategy === "byLongCollateral" && longPoolUsd > 0 && wrappedReceiveTokenAddress === longToken.address) {
        values.longTokenAmount = longTokenAmount;
        values.longTokenUsd = convertToUsd(longTokenAmount, longToken.decimals, longToken.prices.maxPrice)!;
        // Approximate and take long token usd as resulting market token usd
        values.longTokenBeforeSwapAmount = bigMath.mulDiv(values.longTokenAmount, longPoolUsd, totalPoolUsd);

        values.shortTokenAmount = 0n;
        values.shortTokenUsd = 0n;
        values.shortTokenBeforeSwapAmount = convertToTokenAmount(
          bigMath.mulDiv(values.longTokenUsd, shortPoolUsd, totalPoolUsd),
          shortToken.decimals,
          shortToken.prices.maxPrice
        )!;
        values.shortTokenSwapPathStats = findSwapPath!(getSwapUsdIn(shortToken, values.shortTokenBeforeSwapAmount));
      } else if (
        strategy === "byShortCollateral" &&
        shortPoolUsd > 0 &&
        wrappedReceiveTokenAddress === shortToken.address
      ) {
        values.shortTokenAmount = shortTokenAmount;
        values.shortTokenUsd = convertToUsd(shortTokenAmount, shortToken.decimals, shortToken.prices.maxPrice)!;
        // Approximate and take short token usd as resulting market token usd
        values.shortTokenBeforeSwapAmount = bigMath.mulDiv(values.shortTokenAmount, shortPoolUsd, totalPoolUsd);

        values.longTokenUsd = 0n;
        values.longTokenAmount = 0n;
        values.longTokenBeforeSwapAmount = convertToTokenAmount(
          bigMath.mulDiv(values.shortTokenUsd, longPoolUsd, totalPoolUsd),
          longToken.decimals,
          longToken.prices.maxPrice
        )!;
        values.longTokenSwapPathStats = findSwapPath!(getSwapUsdIn(longToken, values.longTokenBeforeSwapAmount));
      }
    } else {
      if (isSameCollaterals) {
        const isReceiveTokenSwapped =
          wrappedReceiveTokenAddress !== undefined && wrappedReceiveTokenAddress !== longToken.address;

        let collateralBeforeSwapAmount = bigMath.max(longTokenAmount, shortTokenAmount);

        if (receiveToken && receiveTokenAmount !== undefined) {
          const preferredUsdOut = convertToUsd(
            receiveTokenAmount,
            receiveToken.decimals,
            receiveToken.prices.minPrice
          )!;
          const approximateUsdIn = preferredUsdOut;
          const approximateSwapPathStats = isReceiveTokenSwapped ? findSwapPath!(approximateUsdIn) : undefined;
          const adjustedUsdIn =
            approximateSwapPathStats && approximateSwapPathStats.usdOut > 0n
              ? bigMath.mulDiv(approximateUsdIn, preferredUsdOut, approximateSwapPathStats.usdOut)
              : approximateUsdIn;

          collateralBeforeSwapAmount = convertToTokenAmount(
            adjustedUsdIn,
            longToken.decimals,
            longToken.prices.maxPrice
          )!;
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
  }

  return values;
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
