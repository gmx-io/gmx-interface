import { afterEach, describe, expect, it, vi } from "vitest";

const nativeTimeout = AbortSignal.timeout;

describe("polyfills", () => {
  afterEach(() => {
    AbortSignal.timeout = nativeTimeout;
    vi.useRealTimers();
  });

  // Safari before 16, Chrome before 103 and Firefox before 100 have no AbortSignal.timeout.
  // happy-dom defines it on a parent class, so it is shadowed: deleting it is not enough
  it("TRD-360 adds AbortSignal.timeout that aborts with a TimeoutError", async () => {
    Object.defineProperty(AbortSignal, "timeout", { value: undefined, configurable: true, writable: true });
    vi.resetModules();
    await import("lib/polyfills");
    vi.useFakeTimers();

    const signal = AbortSignal.timeout(1000);

    vi.advanceTimersByTime(999);
    expect(signal.aborted).toBe(false);

    vi.advanceTimersByTime(1);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toMatchObject({ name: "TimeoutError" });
  });
});
