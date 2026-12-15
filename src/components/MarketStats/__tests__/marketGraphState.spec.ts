// @vitest-shared-worker
import { expect, it } from "vitest";

import { getMarketGraphRequestState, getMarketGraphState } from "../marketGraphUtils";

it("shows the pool chart loading and error states until history is available TRD-336", () => {
  const pending = {
    marketGraphType: "price" as const,
    isGlv: false,
    hasMarketTokensData: false,
    marketTokensError: undefined,
    isPriceInvalid: undefined,
    isPerformanceLoading: false,
    isApyLoading: true,
    performanceRequest: { isLoading: false },
    priceRequest: { isLoading: false },
    aprRequest: { isLoading: false },
  };
  const error = new Error("RPC failed");
  const ready = { ...pending, hasMarketTokensData: true, isPriceInvalid: false };
  const chart = { hiddenState: undefined, isLoading: false, hasError: false };
  const visible = { chart, isValueLoading: false };
  expect(getMarketGraphRequestState(pending)).toEqual({ chart: { ...chart, isLoading: true }, isValueLoading: true });
  expect(getMarketGraphRequestState({ ...pending, marketTokensError: error })).toEqual({
    chart: { ...chart, hiddenState: "error" },
    isValueLoading: false,
  });
  expect(getMarketGraphRequestState({ ...ready, marketTokensError: error })).toEqual(visible);
  expect(getMarketGraphRequestState({ ...ready, isPriceInvalid: true }).chart.hiddenState).toBe("empty");
  const glv = { ...pending, isGlv: true, isPriceInvalid: false };
  expect(getMarketGraphRequestState(glv)).toEqual(visible);
  expect(getMarketGraphRequestState({ ...glv, marketGraphType: "performance" })).toEqual(visible);
  expect(getMarketGraphRequestState({ ...glv, marketGraphType: "feeApr" }).isValueLoading).toBe(true);
  expect(getMarketGraphRequestState({ ...glv, marketGraphType: "feeApr", isApyLoading: false })).toEqual(visible);
  for (const [marketGraphType, history] of [
    ["performance", "performanceRequest"],
    ["price", "priceRequest"],
    ["feeApr", "aprRequest"],
  ] as const) {
    const input = { ...ready, marketGraphType, isPerformanceLoading: true, isApyLoading: false };
    expect(getMarketGraphRequestState(input).isValueLoading).toBe(marketGraphType === "performance");
    expect(getMarketGraphRequestState({ ...input, [history]: { isLoading: true } }).chart).toEqual({
      ...chart,
      isLoading: true,
    });
    expect(getMarketGraphRequestState({ ...input, [history]: { isLoading: false, error } }).chart).toEqual({
      ...chart,
      hasError: true,
    });
  }

  const request = { hiddenState: undefined, isLoading: false, hasError: false };

  expect(getMarketGraphState({ hiddenState: "empty", isLoading: true, hasError: true, points: 5 })).toBe("empty");
  expect(getMarketGraphState({ ...request, hiddenState: "error", isLoading: true, points: 5 })).toBe("error");
  expect(getMarketGraphState({ ...request, points: 5, isLoading: true })).toBe("loading");
  expect(getMarketGraphState({ ...request, points: 0, isLoading: true })).toBe("loading");
  expect(getMarketGraphState({ ...request, points: 0, hasError: true })).toBe("error");
  expect(getMarketGraphState({ ...request, points: 1 })).toBe("empty");
  expect(getMarketGraphState({ ...request, points: 2 })).toBe("ready");
  expect(getMarketGraphState({ ...request, points: 2, hasError: true })).toBe("ready");
});
