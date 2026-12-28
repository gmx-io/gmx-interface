import { QueryFunction } from "@taskworld.com/rereselect";

import { selectChartDataProvider } from "context/SyntheticsStateContext/selectors/chartDataSelectors";
import {
  selectChainId,
  selectJitLiquidityMap,
  selectSwapRouting,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectTradeboxAvailableTokensOptions,
  selectTradeboxFromTokenAddress,
  selectTradeboxMarketInfo,
  selectTradeboxToTokenAddress,
  selectTradeboxTradeFlags,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { createSelector } from "context/SyntheticsStateContext/utils";
import { filterSolanaSwapTokens } from "domain/solana/solanaSwap";
import { getBorrowingFactorPerPeriod, getFundingFactorPerPeriod } from "domain/synthetics/fees";
import { getJitLiquidityInfo } from "domain/synthetics/jit/utils";
import {
  getAvailableUsdLiquidityForPosition,
  getOpenInterestForBalance,
  getOpenInterestInTokens,
} from "domain/synthetics/markets";
import { createTokenSortSequenceComparator } from "domain/tokens/utils";
import { CHART_PERIODS } from "lib/legacy";
import { isChartAvailableForToken } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";

export { selectChartToken } from "../shared/marketSelectors";

function getAvailableChartTokensInternal(q: QueryFunction<SyntheticsState>, forSwap: boolean) {
  const fromTokenAddress = q(selectTradeboxFromTokenAddress);
  const toTokenAddress = q(selectTradeboxToTokenAddress);

  if (!fromTokenAddress || !toTokenAddress) {
    return [];
  }

  const { swapTokens, indexTokens, sortedAllMarkets, sortedLongAndShortTokens, sortedIndexTokensWithPoolValue } = q(
    selectTradeboxAvailableTokensOptions
  );

  const swapRouting = q(selectSwapRouting);
  const availableChartTokens = forSwap ? filterSolanaSwapTokens(swapTokens, swapRouting) : indexTokens;
  const currentSortReferenceList = forSwap ? sortedLongAndShortTokens : sortedIndexTokensWithPoolValue;

  const chainId = q(selectChainId);
  const getChartSymbol = q(selectChartDataProvider)?.getChartSymbol;
  // These markets supply charts for their own index mints, independent of the EVM chart-symbol catalogue.
  let marketChartAddresses: Set<string> | undefined;
  if (!forSwap) {
    for (const market of sortedAllMarkets) {
      if (market.tradeMath === "gmsol") {
        (marketChartAddresses = marketChartAddresses ?? new Set()).add(market.indexTokenAddress);
      }
    }
  }

  return availableChartTokens
    .filter((token) => {
      if (marketChartAddresses?.has(token.address)) {
        return true;
      }

      if (forSwap && getChartSymbol) {
        try {
          return isChartAvailableForToken(chainId, getChartSymbol(token.address));
        } catch {
          return false;
        }
      }

      return isChartAvailableForToken(chainId, token.symbol);
    })
    .sort(createTokenSortSequenceComparator(currentSortReferenceList));
}

export const selectAvailableChartTokens = createSelector(function selectAvailableChartTokensImpl(q) {
  const { isSwap } = q(selectTradeboxTradeFlags);
  return getAvailableChartTokensInternal(q, isSwap);
});

export const selectAvailablePerpChartTokens = createSelector(function selectAvailablePerpChartTokensImpl(q) {
  return getAvailableChartTokensInternal(q, false);
});

export const selectAvailableSwapChartTokens = createSelector(function selectAvailableSwapChartTokensImpl(q) {
  return getAvailableChartTokensInternal(q, true);
});

export const selectChartHeaderInfo = createSelector((q) => {
  const marketInfo = q(selectTradeboxMarketInfo);

  if (!marketInfo) {
    return;
  }

  const jitLiquidityMap = q(selectJitLiquidityMap);
  const jitInfo = getJitLiquidityInfo(jitLiquidityMap, marketInfo.marketTokenAddress);

  const borrowingRateLong = -getBorrowingFactorPerPeriod(marketInfo, true, BigInt(CHART_PERIODS["1h"]));
  const borrowingRateShort = -getBorrowingFactorPerPeriod(marketInfo, false, BigInt(CHART_PERIODS["1h"]));
  const fundingRateLong = getFundingFactorPerPeriod(marketInfo, true, BigInt(CHART_PERIODS["1h"]));
  const fundingRateShort = getFundingFactorPerPeriod(marketInfo, false, BigInt(CHART_PERIODS["1h"]));

  const netRateHourlyLong = (fundingRateLong ?? 0n) + (borrowingRateLong ?? 0n);
  const netRateHourlyShort = (fundingRateShort ?? 0n) + (borrowingRateShort ?? 0n);

  const longUsdInterest = getOpenInterestForBalance(marketInfo, true);
  const shortUsdInterest = getOpenInterestForBalance(marketInfo, false);
  const totalInterest = longUsdInterest + shortUsdInterest;

  const longOpenInterestPercentage =
    totalInterest !== 0n
      ? Math.max(Math.min(Math.round(Number(bigMath.mulDiv(longUsdInterest, 10000n, totalInterest)) / 100), 100), 0.01)
      : 0;

  const shortOpenInterestPercentage =
    totalInterest === 0n ? 0 : longOpenInterestPercentage !== undefined ? 100 - longOpenInterestPercentage : undefined;

  return {
    liquidityLong: getAvailableUsdLiquidityForPosition(marketInfo, true, jitInfo?.maxReservedUsdWithJitLong),
    liquidityShort: getAvailableUsdLiquidityForPosition(marketInfo, false, jitInfo?.maxReservedUsdWithJitShort),
    netRateHourlyLong,
    netRateHourlyShort,
    borrowingRateLong,
    borrowingRateShort,
    fundingRateLong,
    fundingRateShort,
    openInterestLong: longUsdInterest,
    openInterestShort: shortUsdInterest,
    openInterestLongInTokens: getOpenInterestInTokens(marketInfo, true),
    openInterestShortInTokens: getOpenInterestInTokens(marketInfo, false),
    decimals: marketInfo.indexToken.decimals,
    indexTokenSymbol: marketInfo.indexToken.symbol,
    longOpenInterestPercentage,
    shortOpenInterestPercentage,
  };
});
