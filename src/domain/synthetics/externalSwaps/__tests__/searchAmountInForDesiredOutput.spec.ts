import { describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { expandDecimals } from "lib/numbers";
import type { ContractsChainId } from "sdk/configs/chains";

import { KyberSwapRouteResult } from "../kyberSwap";
import { searchAmountInForDesiredOutput } from "../searchAmountInForDesiredOutput";

const baseParams = {
  chainId: ARBITRUM as ContractsChainId,
  tokenInAddress: "0xfrom",
  tokenOutAddress: "0xto",
  desiredAmountOut: expandDecimals(1000, 6), // 1000 USDC
  initialAmountIn: expandDecimals(1, 18), // 1 ETH
  gasPrice: 1n,
  getRecoveryLimit: () => expandDecimals(2, 18),
};

function makeRoute(amountIn: bigint, outputAmount: bigint): KyberSwapRouteResult {
  return {
    amountIn,
    outputAmount,
    routeSummary: {} as KyberSwapRouteResult["routeSummary"],
    routerAddress: "0xrouter",
  };
}

describe("searchAmountInForDesiredOutput", () => {
  it("finds a nearby route when proportional steps stay below a pool threshold", async () => {
    const initial = 1_000_000_000n;
    const minimum = initial + 30_000n;
    const fetchRoute = vi.fn(async ({ amountIn }) =>
      makeRoute(amountIn, amountIn >= minimum ? initial : initial - 1000n)
    );

    const result = await searchAmountInForDesiredOutput(
      { ...baseParams, desiredAmountOut: initial, initialAmountIn: initial, getRecoveryLimit: () => minimum },
      fetchRoute
    );

    expect(result?.amountIn).toBe(minimum);
    expect(fetchRoute).toHaveBeenCalledTimes(3);
  });

  it("converges in one iteration when output already matches desired (within tolerance)", async () => {
    const fetchRoute = vi
      .fn()
      .mockResolvedValueOnce(makeRoute(baseParams.initialAmountIn, baseParams.desiredAmountOut));

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);

    expect(result?.amountIn).toBe(baseParams.initialAmountIn);
    expect(fetchRoute).toHaveBeenCalledTimes(1);
  });

  it("continues searching when a near quote would return less than requested", async () => {
    const desired = baseParams.desiredAmountOut;
    const fetchRoute = vi
      .fn()
      .mockResolvedValueOnce(makeRoute(baseParams.initialAmountIn, desired - 1n))
      .mockResolvedValueOnce(
        makeRoute(baseParams.initialAmountIn + (baseParams.initialAmountIn + desired - 2n) / (desired - 1n), desired)
      );

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);

    expect(result?.routeResult.outputAmount).toBe(desired);
    expect(fetchRoute).toHaveBeenCalledTimes(2);
  });

  it.each([
    [4n, 4],
    [8n, 5],
    [12n, 6],
    [16n, 6],
  ])("finds enough output on a nonlinear route starting %s bps short", async (deficit, attempts) => {
    const { desiredAmountOut: target, initialAmountIn: initial } = baseParams;
    const firstOutput = (target * (10_000n - deficit)) / 10_000n;
    const fetchRoute = vi.fn(async ({ amountIn }) =>
      makeRoute(amountIn, firstOutput + ((amountIn - initial) * target) / (2n * initial))
    );

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);

    expect(result?.routeResult.outputAmount).toBeGreaterThanOrEqual(target);
    expect(result?.routeResult.outputAmount).toBeLessThanOrEqual((target * 10_050n) / 10_000n);
    expect(fetchRoute).toHaveBeenCalledTimes(attempts);
  });

  it.each([true, false])("keeps the required spend within the user's balance (route capped: %s)", async (capped) => {
    const initialAmountIn = 1_000_000_000n;
    const desiredAmountOut = 1_000_000_000n;
    const balance = 1_003_000_000n;
    const fetchRoute = vi.fn(async ({ amountIn }: { amountIn: bigint }) => {
      if (capped && amountIn > balance) return undefined;
      return makeRoute(amountIn, 998_800_000n + ((amountIn - initialAmountIn) * 997n) / 1_000n);
    });

    const result = await searchAmountInForDesiredOutput(
      { ...baseParams, initialAmountIn, desiredAmountOut, getRecoveryLimit: () => balance },
      fetchRoute
    );

    expect(result?.routeResult.outputAmount).toBeGreaterThanOrEqual(desiredAmountOut);
    expect(result?.amountIn).toBeLessThanOrEqual(1_001_303_728n);
    expect(fetchRoute).toHaveBeenCalledTimes(3);
  });

  it.each([
    { name: "route cap", balance: 1_002_000_000n, capped: true, slope: 2n },
    { name: "wallet balance", balance: 1_002_000_000n, capped: false, slope: 2n },
    { name: "steep output change", balance: 2_000_000_000n, capped: false, slope: 20n },
  ])("keeps the ordinary probe when a better route takes over ($name)", async ({ balance, capped, slope }) => {
    const initialAmountIn = 1_000_000_000n;
    const desiredAmountOut = 1_000_000_000n;
    const fetchRoute = vi.fn(async ({ amountIn }: { amountIn: bigint }) => {
      if (capped && amountIn > balance) return undefined;
      const firstPool = 998_800_000n + (amountIn - initialAmountIn) / 2n;
      const secondPool = (slope === 2n ? 996_800_000n : 966_000_000n) + (amountIn - initialAmountIn) * slope;
      return makeRoute(amountIn, firstPool > secondPool ? firstPool : secondPool);
    });

    const result = await searchAmountInForDesiredOutput(
      { ...baseParams, initialAmountIn, desiredAmountOut },
      fetchRoute
    );

    expect(result?.amountIn).toBe(1_001_801_801n);
    expect(result?.routeResult.outputAmount).toBeGreaterThanOrEqual(desiredAmountOut);
    expect(fetchRoute).toHaveBeenCalledTimes(3);
  });

  it("keeps five requests when the marginal estimate needs a much larger step", async () => {
    const initialAmountIn = 1_000_000n;
    const desiredAmountOut = 1_000_000n;
    const fetchRoute = vi.fn(async ({ amountIn }: { amountIn: bigint }) =>
      makeRoute(amountIn, 999_000n + (amountIn - initialAmountIn) / 8n)
    );

    expect(
      await searchAmountInForDesiredOutput({ ...baseParams, initialAmountIn, desiredAmountOut }, fetchRoute)
    ).toBeUndefined();
    expect(fetchRoute).toHaveBeenCalledTimes(5);
  });

  it.each([
    { name: "available balance caps the estimate", limit: 1_002_340_000n, attempts: 6, expected: 1_002_340_000n },
    { name: "balance leaves no new step", limit: 1_002_251_101n, attempts: 5, expected: undefined },
    { name: "the input no longer has an applicable balance", limit: undefined, attempts: 5, expected: undefined },
  ])("handles a late change of pool when $name", async ({ limit, attempts, expected }) => {
    const initialAmountIn = 1_000_000_000n;
    const desiredAmountOut = 1_000_000_000n;
    const fetchRoute = vi.fn(async ({ amountIn }: { amountIn: bigint }) => {
      if (limit !== undefined && amountIn > limit) return undefined;
      const firstPool = 998_800_000n + (amountIn - initialAmountIn) / 2n;
      const secondPool = 997_670_000n + (amountIn - initialAmountIn);
      return makeRoute(amountIn, firstPool > secondPool ? firstPool : secondPool);
    });

    const result = await searchAmountInForDesiredOutput(
      { ...baseParams, initialAmountIn, desiredAmountOut, getRecoveryLimit: () => limit },
      fetchRoute
    );

    expect(result?.amountIn).toBe(expected);
    expect(fetchRoute).toHaveBeenCalledTimes(attempts);
  });

  it("discards the added quote when the input changes before its response", async () => {
    const initialAmountIn = 1_000_000n;
    const desiredAmountOut = 1_000_000n;
    let recoveryLimit: bigint | undefined = 1_010_000n;
    const fetchRoute = vi.fn(async ({ amountIn }: { amountIn: bigint }) => {
      if (fetchRoute.mock.calls.length === 6) recoveryLimit = undefined;
      return makeRoute(amountIn, 998_800n + (amountIn - initialAmountIn) / 2n);
    });

    expect(
      await searchAmountInForDesiredOutput(
        { ...baseParams, initialAmountIn, desiredAmountOut, getRecoveryLimit: () => recoveryLimit },
        fetchRoute
      )
    ).toBeUndefined();
    expect(fetchRoute).toHaveBeenCalledTimes(6);
  });

  it("skips the extra probe when the limit only permits an amount already quoted", async () => {
    const initialAmountIn = 1_000_000n;
    const desiredAmountOut = 1_000_000n;
    const outputs = [999_000n, 1_006_000n, 997_000n, 999_000n, 999_500n];
    let attempts = 0;
    const fetchRoute = vi.fn(async ({ amountIn }: { amountIn: bigint }) => makeRoute(amountIn, outputs[attempts++]));

    expect(
      await searchAmountInForDesiredOutput(
        { ...baseParams, initialAmountIn, desiredAmountOut, getRecoveryLimit: () => initialAmountIn },
        fetchRoute
      )
    ).toBeUndefined();
    expect(fetchRoute).toHaveBeenCalledTimes(5);
    expect(fetchRoute.mock.calls.filter(([{ amountIn }]) => amountIn === initialAmountIn)).toHaveLength(1);
  });

  it("keeps an ordinary quote above the balance for validation", async () => {
    const { desiredAmountOut, initialAmountIn } = baseParams;
    const fetchRoute = vi.fn(async ({ amountIn }) => makeRoute(amountIn, desiredAmountOut));
    const result = await searchAmountInForDesiredOutput(
      { ...baseParams, getRecoveryLimit: () => initialAmountIn - 1n },
      fetchRoute
    );
    expect(result?.amountIn).toBe(initialAmountIn);
    expect(result?.usedRecovery).toBeUndefined();
    expect(fetchRoute).toHaveBeenCalledTimes(1);
  });

  it("discards the added quote when the provider changes the requested input", async () => {
    const initialAmountIn = 1_000_000n;
    const desiredAmountOut = 1_000_000n;
    let attempts = 0;
    const fetchRoute = vi.fn(async ({ amountIn }: { amountIn: bigint }) =>
      makeRoute(++attempts === 6 ? amountIn + 1n : amountIn, 998_800n + (amountIn - initialAmountIn) / 2n)
    );

    expect(
      await searchAmountInForDesiredOutput({ ...baseParams, initialAmountIn, desiredAmountOut }, fetchRoute)
    ).toBeUndefined();
    expect(fetchRoute).toHaveBeenCalledTimes(6);
  });

  it("skips the added request after cancellation", async () => {
    const controller = new AbortController();
    const initialAmountIn = 1_000_000n;
    const desiredAmountOut = 1_000_000n;
    const fetchRoute = vi.fn(async ({ amountIn }: { amountIn: bigint }) => {
      if (fetchRoute.mock.calls.length === 5) controller.abort();
      return makeRoute(amountIn, 998_800n + (amountIn - initialAmountIn) / 2n);
    });

    expect(
      await searchAmountInForDesiredOutput(
        { ...baseParams, initialAmountIn, desiredAmountOut, signal: controller.signal },
        fetchRoute
      )
    ).toBeUndefined();
    expect(fetchRoute).toHaveBeenCalledTimes(5);
  });

  it("returns undefined when fetchRoute returns no route", async () => {
    const fetchRoute = vi.fn().mockResolvedValueOnce(undefined);
    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);
    expect(result).toBeUndefined();
  });

  it("returns undefined when fetched route has zero output", async () => {
    const fetchRoute = vi.fn().mockResolvedValueOnce(makeRoute(baseParams.initialAmountIn, 0n));
    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);
    expect(result).toBeUndefined();
  });

  it("first-iteration divergence guard rejects routes with output < 50% of desired", async () => {
    // Output is 40% of desired → guard fires, we don't iterate
    const fetchRoute = vi
      .fn()
      .mockResolvedValueOnce(makeRoute(baseParams.initialAmountIn, (baseParams.desiredAmountOut * 40n) / 100n));

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);
    expect(result).toBeUndefined();
    expect(fetchRoute).toHaveBeenCalledTimes(1);
  });

  it("does NOT trigger divergence guard when output is just above 50%", async () => {
    // Output is 60% of desired → no guard fire, iteration continues. Second call converges.
    const desired = baseParams.desiredAmountOut;
    const fetchRoute = vi
      .fn()
      .mockResolvedValueOnce(makeRoute(baseParams.initialAmountIn, (desired * 60n) / 100n))
      // Second call: scaled amountIn produces matching output
      .mockResolvedValueOnce(makeRoute((baseParams.initialAmountIn * 100n + 59n) / 60n, desired));

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);
    expect(result).toBeDefined();
    expect(fetchRoute).toHaveBeenCalledTimes(2);
  });

  it("converges within multiple iterations using secant-like steps", async () => {
    // First call: output is 80% of desired → scale amountIn up by 1/0.8 = 1.25x. Within 3x guard.
    // Second call (with new amountIn): output matches.
    const desired = baseParams.desiredAmountOut;
    const initialOut = (desired * 80n) / 100n;
    const expectedNextAmountIn = (baseParams.initialAmountIn * desired) / initialOut;

    const fetchRoute = vi
      .fn()
      .mockResolvedValueOnce(makeRoute(baseParams.initialAmountIn, initialOut))
      .mockResolvedValueOnce(makeRoute(expectedNextAmountIn, desired));

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);
    expect(result?.amountIn).toBe(expectedNextAmountIn);
    expect(fetchRoute).toHaveBeenCalledTimes(2);
  });

  it("exponential-growth guard stops iteration when secant step would more than 3x amountIn", async () => {
    // First iteration passes the divergence guard (output >= 50% of desired) — say 51%.
    // Then secant step would scale amountIn by ~1.96x. We need to push it past 3x to trigger.
    // Make output 30% AFTER passing the divergence guard? Impossible — divergence is iteration #0 only.
    // So set output to exactly 51% on iteration #0 — guard passes, step is ~1.96x, no trigger.
    // To trigger guard we need step > 3x → output < 33% of desired AFTER iteration #0.
    // Workaround: feed two iterations where iteration #0 passes (51%), iteration #1 returns < 33%.
    const desired = baseParams.desiredAmountOut;
    const fetchRoute = vi
      .fn()
      .mockResolvedValueOnce(makeRoute(baseParams.initialAmountIn, (desired * 51n) / 100n))
      // Second iter returns 30% of desired → next step > 3x → guard fires
      .mockResolvedValueOnce(makeRoute((baseParams.initialAmountIn * 100n) / 51n, (desired * 30n) / 100n));

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);
    expect(result).toBeUndefined();
    expect(fetchRoute).toHaveBeenCalledTimes(2);
  });

  it("returns undefined after MAX_ITERATIONS without convergence", async () => {
    // Liquidity caps output at 90% of desired regardless of amountIn — secant scales 1.111x each
    // iter (well below 3x guard) but the next route still returns the same capped output.
    const desired = baseParams.desiredAmountOut;
    const cappedOutput = (desired * 90n) / 100n;
    const fetchRoute = vi.fn().mockImplementation(({ amountIn }) => Promise.resolve(makeRoute(amountIn, cappedOutput)));

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);
    expect(result).toBeUndefined();
    // MAX_ITERATIONS = 5
    expect(fetchRoute).toHaveBeenCalledTimes(5);
  });

  it("accepts the upper convergence boundary of 50 bps", async () => {
    const desired = baseParams.desiredAmountOut;
    const fetchRoute = vi
      .fn()
      .mockResolvedValueOnce(makeRoute(baseParams.initialAmountIn, (desired * 10050n) / 10000n));

    const result = await searchAmountInForDesiredOutput(baseParams, fetchRoute);
    expect(result?.amountIn).toBe(baseParams.initialAmountIn);
  });
});
