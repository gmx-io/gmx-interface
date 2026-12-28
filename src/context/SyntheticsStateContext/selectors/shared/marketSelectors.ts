import { selectChartDataProvider } from "context/SyntheticsStateContext/selectors/chartDataSelectors";
import { selectChainId, selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { createSelector } from "context/SyntheticsStateContext/utils";
import { getTokenData } from "domain/synthetics/tokens";
import { getToken, getTokenBySymbolSafe } from "sdk/configs/tokens";

import { selectTradeboxFromTokenAddress, selectTradeboxToTokenAddress } from "./baseSelectors";
import { selectTradeboxTradeFlags } from "../tradeboxSelectors";

export const selectChartToken = createSelector((q) => {
  const fromTokenAddress = q(selectTradeboxFromTokenAddress);
  const toTokenAddress = q(selectTradeboxToTokenAddress);

  if (!fromTokenAddress || !toTokenAddress) {
    return {};
  }

  const chainId = q(selectChainId);
  const isSolana = Boolean(q(selectChartDataProvider));

  try {
    const tokensData = q(selectTokensData);
    // The SDK token config has no Solana mints; the network's TokensData carries them.
    // Native SOL shares NATIVE_TOKEN_ADDRESS with EVM native tokens, so never fall back to the EVM SDK config.
    const chartToken = tokensData?.[toTokenAddress] ?? (isSolana ? undefined : getToken(chainId, toTokenAddress));
    if (!chartToken) {
      return {};
    }

    const symbol = chartToken.symbol;
    const tokenData = getTokenData(tokensData, chartToken?.address);

    return { chartToken: tokenData, symbol };
  } catch (e) {
    return {};
  }
});

/**
 * Returns 1 if swap or no visual multiplier
 */
export const selectSelectedMarketVisualMultiplier = createSelector((q) => {
  const { chartToken, symbol } = q(selectChartToken);
  const { isSwap } = q(selectTradeboxTradeFlags);

  if (!symbol) {
    return 1;
  }

  const chainId = q(selectChainId);
  const isSolana = Boolean(q(selectChartDataProvider));
  const token = chartToken ?? (isSolana ? undefined : getTokenBySymbolSafe(chainId, symbol));

  if (!token) {
    return 1;
  }

  if (!token.visualMultiplier || isSwap) {
    return 1;
  }

  return token.visualMultiplier;
});
