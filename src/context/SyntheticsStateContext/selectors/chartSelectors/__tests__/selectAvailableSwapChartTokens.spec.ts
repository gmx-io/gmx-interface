import { describe, expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import { selectSelectedMarketVisualMultiplier } from "context/SyntheticsStateContext/selectors/shared/marketSelectors";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import type { Token, TokenData } from "sdk/utils/tokens/types";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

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

  it("keeps Solana chart identity and scale without restoring expired prices TRD-398", async () => {
    const [{ getGmsolToken, getGmsolNativeToken, getGmsolTokenBySymbol }, { getGmsolOracleSymbol }] = await Promise.all(
      [import("config/gmsol/tokenLookup"), import("domain/gmsol/gmsolOracleUtils")]
    );
    for (const [token, symbol, multiplier] of [
      [getGmsolNativeToken(), "SOL", 1],
      [getGmsolTokenBySymbol("WSOL")!, "SOL", 1],
      [getGmsolTokenBySymbol("WGMX")!, "GMX", 1],
      [getGmsolTokenBySymbol("BONK")!, "BONK", 1000],
    ] as const) {
      const state = {
        globals: {
          chainId: ARBITRUM,
          tokensDataResult: { tokensData: { [token.address]: asTokenData(token) } },
          chartDataProvider: { getToken: getGmsolToken, getChartSymbol: getGmsolOracleSymbol },
        },
        tradebox: {
          fromTokenAddress: "pay",
          toTokenAddress: token.address,
          tradeType: TradeType.Long,
          tradeMode: TradeMode.Market,
        },
      } as unknown as SyntheticsState;
      expect(selectChartToken(state).symbol).toBe(symbol);
      const expired = {
        ...state,
        globals: { ...state.globals, tokensDataResult: { ...state.globals.tokensDataResult, tokensData: undefined } },
      };
      expect(selectChartToken(expired)).toMatchObject({ symbol, chartToken: undefined });
      expect(selectSelectedMarketVisualMultiplier(expired)).toBe(multiplier);
      const swap = { ...expired, tradebox: { ...expired.tradebox, tradeType: TradeType.Swap } };
      expect(selectSelectedMarketVisualMultiplier(swap)).toBe(1);
      const unknown = { ...expired, tradebox: { ...expired.tradebox, toTokenAddress: "unknown" } };
      expect(selectChartToken(unknown)).toEqual({});
      expect(selectChartToken(state).chartToken?.prices).toEqual({ minPrice: 1n, maxPrice: 1n });
    }
  });
});
