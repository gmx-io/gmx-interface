import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { MulticallBatchError } from "lib/multicall/MulticallBatchError";

import { SWRConfigProp } from "../swrConfig";

afterEach(() => {
  vi.useRealTimers();
});

it("backs off retries after a failed RPC batch TRD-336", () => {
  vi.useFakeTimers();
  const config = { ...SWRConfig.defaultValue, errorRetryInterval: 0 };
  const schedule = (error: Error, retryCount: number) => {
    const revalidate = vi.fn();
    SWRConfigProp.onErrorRetry!(error, "key", config, revalidate, { retryCount, dedupe: true });
    return revalidate;
  };
  const otherError = schedule(new Error("Unavailable"), 1);
  const firstRetry = schedule(new MulticallBatchError(), 1);
  const laterRetry = schedule(new MulticallBatchError(), 2);

  vi.advanceTimersByTime(14_999);
  expect(otherError).toHaveBeenCalledExactlyOnceWith({ retryCount: 1, dedupe: true });
  expect(firstRetry).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(firstRetry).toHaveBeenCalledExactlyOnceWith({ retryCount: 1, dedupe: true });
  vi.advanceTimersByTime(44_999);
  expect(laterRetry).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(laterRetry).toHaveBeenCalledExactlyOnceWith({ retryCount: 2, dedupe: true });
});
