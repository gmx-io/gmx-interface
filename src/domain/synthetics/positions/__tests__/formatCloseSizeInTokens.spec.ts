import { expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import { expandDecimals } from "lib/numbers";
import { getTokenBySymbol } from "sdk/configs/tokens";

import { formatCloseSizeInTokens } from "../utils";

it("shows partial close estimates in the market's display units TRD-187", () => {
  for (const [symbol, tokens, expected] of [
    ["PEPE", 2000, "1.0000 kPEPE"],
    ["ETH", 2, "1.0000 ETH"],
  ] as const) {
    const token = getTokenBySymbol(ARBITRUM, symbol);
    const position = {
      indexToken: { ...token, prices: { minPrice: 1n, maxPrice: 1n } },
      sizeInTokens: expandDecimals(tokens, token.decimals),
      sizeInUsd: expandDecimals(100, 30),
    };

    expect(formatCloseSizeInTokens(position, expandDecimals(50, 30))).toBe(expected);
  }
});
