// @vitest-shared-worker
import { expect, it } from "vitest";

import { getMarketGraphState } from "../marketGraphUtils";

it("shows the pool chart loading and error states until history is available TRD-336", () => {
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
