import { describe, expect, it } from "vitest";

import { mockExternalSwapQuote } from "domain/synthetics/testUtils/mocks";

import { createSelector, createSelectorFactory } from "../utils";

describe("createSelectorFactory", () => {
  it("builds a new selector when a quote nested in the args is refreshed with the same input TRD-202", () => {
    const makeSelectAmountOut = createSelectorFactory(
      ({ quote }: { quote: ReturnType<typeof mockExternalSwapQuote> }) =>
        createSelector((q) => q(() => quote.amountOut))
    );
    const first = mockExternalSwapQuote({ amountIn: 1000n, amountOut: 990n });
    const refreshed = mockExternalSwapQuote({ amountIn: 1000n, amountOut: 980n });

    expect(makeSelectAmountOut({ quote: first })).toBe(makeSelectAmountOut({ quote: first }));
    expect(makeSelectAmountOut({ quote: refreshed })({} as any)).toBe(980n);
  });
});
