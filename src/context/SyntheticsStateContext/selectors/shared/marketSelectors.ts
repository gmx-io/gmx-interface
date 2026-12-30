import { selectChartDataProvider } from "context/SyntheticsStateContext/selectors/chartDataSelectors";
import { selectChainId, selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { createSelector } from "context/SyntheticsStateContext/utils";
import { getTokenData } from "domain/synthetics/tokens";
import { getToken } from "sdk/configs/tokens";

import { selectTradeboxFromTokenAddress, selectTradeboxToTokenAddress } from "./baseSelectors";
import { selectTradeboxTradeFlags } from "../tradeboxSelectors";

export const selectChartToken = createSelector((q) => {
  const fromTokenAddress = q(selectTradeboxFromTokenAddress);
  const toTokenAddress = q(selectTradeboxToTokenAddress);

  if (!fromTokenAddress || !toTokenAddress) {
    return {};
  }

  const chainId = q(selectChainId);
  const chartDataProvider = q(selectChartDataProvider);

  try {
    const tokensData = q(selectTokensData);
    // Keep chart identity when prices expire, using only the current network's token config.
    const chartToken =
      tokensData?.[toTokenAddress] ??
      (chartDataProvider ? chartDataProvider.getToken?.(toTokenAddress) : getToken(chainId, toTokenAddress));
    if (!chartToken) {
      return {};
    }

    const symbol = chartDataProvider?.getChartSymbol?.(chartToken.address) ?? chartToken.symbol;
    const tokenData = getTokenData(tokensData, chartToken?.address);

    return { chartToken: tokenData, symbol, visualMultiplier: chartToken.visualMultiplier };
  } catch (e) {
    return {};
  }
});

/**
 * Returns 1 if swap or no visual multiplier
 */
export const selectSelectedMarketVisualMultiplier = createSelector((q) => {
  const { visualMultiplier } = q(selectChartToken);
  const { isSwap } = q(selectTradeboxTradeFlags);

  return isSwap ? 1 : visualMultiplier || 1;
});
