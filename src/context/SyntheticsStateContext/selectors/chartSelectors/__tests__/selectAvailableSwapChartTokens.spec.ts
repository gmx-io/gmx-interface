import { describe, expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import type { Token, TokenData } from "sdk/utils/tokens/types";

import { selectAvailableSwapChartTokens, selectChartToken } from "../index";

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

  it("does not fall back to EVM native ETH when Solana tokensData is temporarily unavailable", async () => {
    const { getGmsolOracleSymbol } = await import("domain/gmsol/gmsolOracleUtils");

    const solanaState = {
      globals: {
        chainId: ARBITRUM,
        tokensDataResult: { tokensData: undefined },
        chartDataProvider: { getChartSymbol: getGmsolOracleSymbol },
      },
      tradebox: {
        fromTokenAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        toTokenAddress: NATIVE_TOKEN_ADDRESS,
      },
    } as unknown as SyntheticsState;

    expect(selectChartToken(solanaState)).toEqual({});

    const evmState = {
      globals: {
        chainId: ARBITRUM,
        tokensDataResult: { tokensData: undefined },
      },
      tradebox: {
        fromTokenAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
        toTokenAddress: NATIVE_TOKEN_ADDRESS,
      },
    } as unknown as SyntheticsState;

    expect(selectChartToken(evmState).symbol).toBe("ETH");
  });
});
