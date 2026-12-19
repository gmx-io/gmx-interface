import { describe, expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import type { Token, TokenData } from "sdk/utils/tokens/types";

import { selectAvailableSwapChartTokens } from "../index";

function asTokenData(token: Token): TokenData {
  return {
    ...token,
    prices: { minPrice: 1n, maxPrice: 1n },
  };
}

describe("selectAvailableSwapChartTokens", () => {
  it("resolves Solana swap chart tokens through chartDataProvider.getChartSymbol", async () => {
    const [{ getGmsolNativeToken, getGmsolTokenBySymbol }, { getGmsolOracleSymbol }] = await Promise.all([
      import("config/gmsol/tokenLookup"),
      import("domain/gmsol/gmsolOracleUtils"),
    ]);

    const sol = asTokenData(getGmsolNativeToken());
    const wsol = asTokenData(getGmsolTokenBySymbol("WSOL")!);
    const usdc = asTokenData(getGmsolTokenBySymbol("USDC")!);
    const wbtc = asTokenData(getGmsolTokenBySymbol("WBTC")!);
    const wgmx = asTokenData(getGmsolTokenBySymbol("WGMX")!);
    const swapTokens = [sol, wsol, usdc, wbtc, wgmx];

    const graph = {
      [usdc.address]: { [wbtc.address]: [], [wgmx.address]: [], [wsol.address]: [] },
      [wbtc.address]: { [usdc.address]: [] },
      [wgmx.address]: { [usdc.address]: [] },
      [wsol.address]: { [usdc.address]: [] },
    };

    const state = {
      globals: {
        chainId: ARBITRUM,
        swapRouting: { graph, estimator: {} },
        chartDataProvider: { getChartSymbol: getGmsolOracleSymbol },
      },
      tradebox: {
        fromTokenAddress: sol.address,
        toTokenAddress: usdc.address,
        availableTokensOptions: {
          swapTokens,
          indexTokens: [],
          sortedAllMarkets: [],
          sortedLongAndShortTokens: swapTokens.map((t) => t.address),
          sortedIndexTokensWithPoolValue: [],
        },
      },
    } as unknown as SyntheticsState;

    const result = selectAvailableSwapChartTokens(state);

    expect(result.map((token) => token.symbol)).toEqual(["SOL", "WSOL", "USDC", "WBTC", "WGMX"]);
  });
});
