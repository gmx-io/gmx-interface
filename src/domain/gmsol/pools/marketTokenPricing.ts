import type { MarketTokenPriceParams, Prices } from "@gmsol-labs/gmsol-sdk";

import { appTokenPriceToGmsolUnitPrice, gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import type { Market } from "sdk/utils/markets/types";
import type { TokenData, TokenPrices, TokensData } from "sdk/utils/tokens/types";

export const GMSOL_POOL_TOKEN_DECIMALS = 9;
export const GMSOL_POOL_TOKEN_UNIT = 10n ** BigInt(GMSOL_POOL_TOKEN_DECIMALS);

function toUnitPrices(token: TokenData) {
  return {
    min: appTokenPriceToGmsolUnitPrice({ price: token.prices.minPrice, decimals: token.decimals, rounding: "floor" }),
    max: appTokenPriceToGmsolUnitPrice({ price: token.prices.maxPrice, decimals: token.decimals, rounding: "ceil" }),
  };
}

export function getGmsolPoolPrices(
  market: Pick<Market, "indexTokenAddress" | "longTokenAddress" | "shortTokenAddress">,
  tokensData: TokensData
): Prices {
  const index = tokensData[market.indexTokenAddress];
  const long = tokensData[market.longTokenAddress];
  const short = tokensData[market.shortTokenAddress];
  if (!index || !long || !short) {
    throw new Error("Solana pool token prices are unavailable");
  }
  return { index_token: toUnitPrices(index), long_token: toUnitPrices(long), short_token: toUnitPrices(short) };
}

// The binding returns the USD20 price of one whole GM token, despite its 9-decimal mint.
// Keep deposit and withdrawal caps separate; the trading pool value uses a different cap.
export function getGmsolMarketTokenPrices(
  model: { market_token_price: (params: MarketTokenPriceParams) => bigint },
  prices: Prices,
  isDeposit: boolean
): TokenPrices {
  const pnl_factor = isDeposit ? "max_after_deposit" : "max_after_withdrawal";
  const minPrice = gmsolUsdToAppUsd(model.market_token_price({ prices, pnl_factor, maximize: false }));
  const maxPrice = gmsolUsdToAppUsd(model.market_token_price({ prices, pnl_factor, maximize: true }));
  if (minPrice <= 0n || maxPrice < minPrice) {
    throw new Error("Invalid Solana pool token price");
  }
  return { minPrice, maxPrice };
}
