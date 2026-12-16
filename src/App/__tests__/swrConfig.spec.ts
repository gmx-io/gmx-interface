import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { MulticallBatchError } from "lib/multicall/MulticallBatchError";

import { SWRConfigProp } from "../swrConfig";

afterEach(() => {
  vi.useRealTimers();
});

it("backs off retries after a failed RPC batch TRD-336", () => {
  vi.useFakeTimers();
  const config = { ...SWRConfig.defaultValue, errorRetryInterval: 5_000 };
  const schedule = (error: Error, retryCount: number) => {
    const revalidate = vi.fn();
    SWRConfigProp.onErrorRetry!(error, "key", config, revalidate, { retryCount, dedupe: true });
    return revalidate;
  };
  const otherError = schedule(new Error("Unavailable"), 1);
  const firstRetry = schedule(new MulticallBatchError(), 1);
  const laterRetry = schedule(new MulticallBatchError(), 2);

  vi.advanceTimersByTime(15_000);
  expect(otherError).toHaveBeenCalledOnce();
  expect(firstRetry).not.toHaveBeenCalled();
  vi.advanceTimersByTime(45_000);
  expect(firstRetry).toHaveBeenCalledOnce();
  expect(laterRetry).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(laterRetry).toHaveBeenCalledOnce();
});
