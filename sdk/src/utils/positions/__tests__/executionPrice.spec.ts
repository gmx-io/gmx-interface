import { describe, expect, it } from "vitest";

import { mockMarginCheckMarketInfo, mockTokensData } from "test/mock";
import { expandDecimals, USD_DECIMALS } from "utils/numbers";
import { getExecutionPriceForIncrease } from "utils/positions";

describe("getExecutionPriceForIncrease", () => {
  it("gives a size of 0 tokens when the index price is 0", () => {
    const { sizeDeltaInTokens } = getExecutionPriceForIncrease({
      marketInfo: mockMarginCheckMarketInfo(mockTokensData()),
      isLimit: false,
      isLong: true,
      indexPrice: 0n,
      sizeDeltaUsd: expandDecimals(1000, USD_DECIMALS),
    });

    expect(sizeDeltaInTokens).toBe(0n);
  });
});
