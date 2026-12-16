// @vitest-shared-worker
import { expect, it } from "vitest";

import { getRequestState } from "lib/requestState";

import { getMarketGraphRequestState, getMarketGraphState } from "../marketGraphUtils";

it("shows the pool chart loading and error states until history is available TRD-336", () => {
  const pending = {
    marketGraphType: "price" as const,
    isGlv: false,
    hasMarketTokensData: false,
    marketTokensError: undefined,
    isPriceInvalid: undefined,
    isPerformanceLoading: false,
    apyRequest: { glvApyInfoData: undefined, marketsTokensApyData: undefined, error: undefined as unknown },
    performanceRequest: { performanceSnapshots: undefined, isLoading: false },
    priceRequest: { priceSnapshots: undefined, isLoading: false },
    aprRequest: { aprSnapshots: undefined, isLoading: false },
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
  for (const [isGlv, apy, isValueLoading] of [
    [true, {}, true],
    [true, { marketsTokensApyData: {} }, true],
    [true, { glvApyInfoData: {} }, false],
    [true, { error }, false],
    [false, { glvApyInfoData: {} }, true],
    [false, { marketsTokensApyData: {} }, false],
  ] as const) {
    const apyRequest = { ...pending.apyRequest, ...apy };
    expect(getMarketGraphRequestState({ ...ready, isGlv, marketGraphType: "feeApr", apyRequest })).toEqual({
      chart,
      isValueLoading,
    });
  }
  const requestStates = [
    [[{ data: undefined, isLoading: true }], { isLoading: true }],
    [[{ data: undefined, isLoading: true, error }], { hasError: true }],
    [[{ data: {}, error }], {}],
    [[{ data: {} }, { data: undefined, isLoading: true }], { isLoading: true }],
    [[{ data: {} }, { data: undefined, error }], { hasError: true }],
  ] as const;
  for (const [marketGraphType, history] of [
    ["performance", "performanceRequest"],
    ["price", "priceRequest"],
    ["feeApr", "aprRequest"],
  ] as const) {
    const apyRequest = { ...pending.apyRequest, marketsTokensApyData: {} };
    const input = { ...ready, marketGraphType, isPerformanceLoading: true, apyRequest };
    expect(getMarketGraphRequestState(input).isValueLoading).toBe(marketGraphType === "performance");
    for (const [requests, expected] of requestStates) {
      const request = { ...input[history], ...getRequestState(...requests) };
      expect(getMarketGraphRequestState({ ...input, [history]: request }).chart).toEqual({ ...chart, ...expected });
    }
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
