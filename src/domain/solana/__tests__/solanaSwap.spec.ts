// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import type { SwapRouting } from "sdk/utils/swap/types";
import type { TokenData } from "sdk/utils/tokens/types";

import { filterSolanaSwapTokens } from "../solanaSwap";

function makeToken(overrides: Partial<TokenData> & Pick<TokenData, "address" | "symbol">): TokenData {
  return {
    name: overrides.symbol,
    decimals: 6,
    prices: { minPrice: 1n, maxPrice: 1n },
    ...overrides,
  };
}

describe("filterSolanaSwapTokens", () => {
  const sol = makeToken({ address: NATIVE_TOKEN_ADDRESS, symbol: "SOL", decimals: 9, isNative: true });
  const wsol = makeToken({
    address: "So11111111111111111111111111111111111111112",
    symbol: "WSOL",
    decimals: 9,
    isWrapped: true,
  });
  const usdc = makeToken({ address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC" });
  const usdt = makeToken({ address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", symbol: "USDT" });

  it("drops single-token pool tokens like USDT while keeping routable tokens and SOL/WSOL", () => {
    const swapRouting: SwapRouting = {
      wrappedNativeTokenAddress: wsol.address,
      tokenSwapPaths: {},
      graph: {
        [wsol.address]: { [usdc.address]: [] },
        [usdc.address]: { [wsol.address]: [] },
        // Single-token USDT-USDT pool only has a self-edge.
        [usdt.address]: { [usdt.address]: [] },
      },
    };

    expect(filterSolanaSwapTokens([sol, wsol, usdc, usdt], swapRouting).map((t) => t.symbol)).toEqual([
      "SOL",
      "WSOL",
      "USDC",
    ]);
  });

  it("returns the original list unchanged when swapRouting is undefined (EVM)", () => {
    expect(filterSolanaSwapTokens([sol, usdc, usdt], undefined).map((t) => t.symbol)).toEqual([
      "SOL",
      "USDC",
      "USDT",
    ]);
  });

  it("keeps only SOL/WSOL when Solana swapRouting graph is empty (no route-less tokens offered during refresh) TRD-110", () => {
    const emptyRouting: SwapRouting = {
      wrappedNativeTokenAddress: wsol.address,
      tokenSwapPaths: {},
      graph: {},
    };

    expect(filterSolanaSwapTokens([sol, wsol, usdc, usdt], emptyRouting).map((t) => t.symbol)).toEqual([
      "SOL",
      "WSOL",
    ]);
  });
});
