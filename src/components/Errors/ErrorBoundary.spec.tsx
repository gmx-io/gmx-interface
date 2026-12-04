import { afterEach, describe, expect, it, vi } from "vitest";

import { metrics } from "lib/metrics";

import ErrorBoundary from "./ErrorBoundary";

afterEach(() => {
  window.__reportAppLoadError = undefined;
  vi.restoreAllMocks();
});

describe("ErrorBoundary", () => {
  // Metrics queues every crash and starts sending in an effect that runs after the first render's crash
  it.each([
    ["page", 0],
    ["block", 0],
    ["app", 1],
  ] as const)("sends a first-render crash in a %s boundary directly %i time(s)", (variant, directReports) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const report = vi.fn(() => Promise.resolve(true));
    window.__reportAppLoadError = report;
    const error = new TypeError("Cannot read properties of undefined (reading 'markets')");

    expect(metrics.fetcher).toBeUndefined();
    new ErrorBoundary({ id: "Page", variant, children: null }).componentDidCatch(error, { componentStack: "" });

    expect(report).toHaveBeenCalledTimes(directReports);
    if (directReports) {
      expect(report).toHaveBeenCalledWith("ErrorBoundary.Page", error.message, {
        name: "TypeError",
        stack: error.stack,
        kind: "app",
        fingerprint: expect.any(String),
      });
    }
  });
});
