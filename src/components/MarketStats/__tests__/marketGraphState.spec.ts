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
  };
  const error = new Error("RPC failed");
  const ready = { ...pending, hasMarketTokensData: true, isPriceInvalid: false };
  const visible = { isTokenLoading: false, hiddenState: undefined, isValueLoading: false };
  expect(getMarketGraphRequestState(pending)).toEqual({ ...visible, isTokenLoading: true, isValueLoading: true });
  expect(getMarketGraphRequestState({ ...pending, marketTokensError: error })).toEqual({
    ...visible,
    hiddenState: "error",
  });
  expect(getMarketGraphRequestState({ ...ready, marketTokensError: error })).toEqual(visible);
  expect(getMarketGraphRequestState({ ...ready, isPriceInvalid: true })).toEqual({ ...visible, hiddenState: "empty" });
  const glv = { ...pending, isGlv: true, isPriceInvalid: false };
  expect(getMarketGraphRequestState(glv)).toEqual(visible);
  expect(getMarketGraphRequestState({ ...glv, marketGraphType: "performance" })).toEqual(visible);
  expect(getMarketGraphRequestState({ ...glv, marketGraphType: "feeApr" }).isValueLoading).toBe(true);
  expect(getMarketGraphRequestState({ ...glv, marketGraphType: "feeApr", isApyLoading: false })).toEqual(visible);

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
