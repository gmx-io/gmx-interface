// @vitest-shared-worker
import { zeroAddress } from "viem";
import { describe, expect, it } from "vitest";

import { ARBITRUM, AVALANCHE } from "sdk/configs/chains";
import { MARKETS } from "sdk/configs/markets";
import { getTokenBySymbol, getTokensMap } from "sdk/configs/tokens";
import { MarketInfo, RawMarketInfo, getMarketPoolName, hydrateMarketInfo } from "sdk/utils/markets";
import { Token, TokensData } from "sdk/utils/tokens/types";
import { TradeType } from "sdk/utils/trade/types";

import {
  getCleanedTradeSearch,
  getTradeLinkMarket,
  getTradeLinkTradeType,
  resolveTradeLinkToToken,
} from "./useTradeParamsProcessor";

describe("getCleanedTradeSearch", () => {
  it("strips consumed trade link params and keeps the rest", () => {
    expect(getCleanedTradeSearch("?from=USDC&to=ETH&mode=market&utm_source=x")).toBe("utm_source=x");
  });

  it("leaves the network param to the app-level network switch", () => {
    expect(getCleanedTradeSearch("?to=ETH&chainId=43114")).toBe("chainId=43114");
  });

  it("strips a search consisting only of trade link params to an empty string", () => {
    expect(getCleanedTradeSearch("?to=ETH&pool=WETH-USDC")).toBe("");
  });

  it("returns undefined when only unrelated params are present, so no replace is triggered", () => {
    expect(getCleanedTradeSearch("?utm_source=Trust_iOS_Browser&testExampleAb=0")).toBe(undefined);
    expect(getCleanedTradeSearch("?privy_connector=injected")).toBe(undefined);
  });

  it("returns undefined for an empty search", () => {
    expect(getCleanedTradeSearch("")).toBe(undefined);
  });

  it("ignores encoding-only differences instead of rewriting the url forever", () => {
    expect(getCleanedTradeSearch("?utm_content=a%20b")).toBe(undefined);
  });
});

describe("getTradeLinkTradeType", () => {
  it("takes the trade type from the path", () => {
    expect(getTradeLinkTradeType("short", TradeType.Long)).toBe(TradeType.Short);
  });

  it("matches the path trade type case-insensitively", () => {
    expect(getTradeLinkTradeType("SWAP", TradeType.Long)).toBe(TradeType.Swap);
  });

  it("falls back to the current trade type when the link carries none", () => {
    expect(getTradeLinkTradeType(undefined, TradeType.Short)).toBe(TradeType.Short);
  });

  it("falls back to the current trade type when the link carries an unknown one", () => {
    expect(getTradeLinkTradeType("perp", TradeType.Swap)).toBe(TradeType.Swap);
  });

  it("stays undefined while the tradebox has no trade type yet", () => {
    expect(getTradeLinkTradeType(undefined, undefined)).toBeUndefined();
  });
});

describe("getTradeLinkMarket", () => {
  // Market configs keep the wrapped index token (WETH, WAVAX), while the link resolves ETH and AVAX to the native one.
  // Swap-only markets (zero index token) are left out, as in the tradebox market list.
  it.each([
    { chainId: ARBITRUM, market: "ETH", pool: "WETH-WETH" },
    { chainId: AVALANCHE, market: "AVAX", pool: "WAVAX-WAVAX" },
    { chainId: ARBITRUM, market: "BTC", pool: "BTC-BTC" },
  ] as const)("finds the pool for market=$market&pool=$pool PRO-4470", ({ chainId, market, pool }) => {
    const tokensData = getTokensMap(chainId) as unknown as TokensData;
    const markets = Object.values(MARKETS[chainId])
      .filter((config) => config.indexTokenAddress !== zeroAddress)
      .map((config) => hydrateMarketInfo({ chainId, rawMarketInfo: config as unknown as RawMarketInfo, tokensData }))
      .filter((marketInfo): marketInfo is MarketInfo => marketInfo !== undefined);
    const toTokenAddress = getTokenBySymbol(chainId, market, { version: "v2" }).address;

    const marketInfo = getTradeLinkMarket({ markets, toTokenAddress, pool });

    expect(marketInfo && getMarketPoolName(marketInfo)).toBe(pool);
  });
});

describe("resolveTradeLinkToToken", () => {
  it("resolves Solana target symbols against indexTokens for Long/Short and swapTokens for Swap TRD-110", async () => {
    const { GMSOL_NATIVE_TOKEN, GMSOL_TOKENS } = await import("config/gmsol/tokens");
    const solIndex = GMSOL_TOKENS.find((token) => token.symbol === "SOL" && token.isSynthetic)! as Token;
    const wsol = GMSOL_TOKENS.find((token) => token.symbol === "WSOL")! as Token;
    const nativeSol = GMSOL_NATIVE_TOKEN as Token;
    const indexTokens = [solIndex];
    const swapTokens = [nativeSol, wsol];

    expect(
      resolveTradeLinkToToken({
        isSolana: true,
        chainId: ARBITRUM,
        toToken: "SOL",
        linkTradeType: TradeType.Long,
        indexTokens,
        swapTokens,
      })?.address
    ).toBe(solIndex.address);
    expect(
      resolveTradeLinkToToken({
        isSolana: true,
        chainId: ARBITRUM,
        toToken: "SOL",
        linkTradeType: TradeType.Short,
        indexTokens,
        swapTokens,
      })?.address
    ).toBe(solIndex.address);
    expect(
      resolveTradeLinkToToken({
        isSolana: true,
        chainId: ARBITRUM,
        toToken: "SOL",
        linkTradeType: TradeType.Swap,
        indexTokens,
        swapTokens,
      })?.address
    ).toBe(nativeSol.address);
    expect(
      resolveTradeLinkToToken({
        isSolana: true,
        chainId: ARBITRUM,
        toToken: "WSOL",
        linkTradeType: TradeType.Swap,
        indexTokens,
        swapTokens,
      })?.address
    ).toBe(wsol.address);
  });
});
