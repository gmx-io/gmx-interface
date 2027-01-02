import { BASIS_POINTS_DIVISOR_BIGINT } from "config/factors";
import type { ContractsChainId } from "sdk/configs/chains";

import { getKyberSwapRoute, KyberSwapRouteResult } from "./kyberSwap";

const MAX_ITERATIONS = 5;
const CONVERGENCE_THRESHOLD_BPS = 50n; // 0.5% tolerance
const MIN_OUTPUT_RATIO_BPS = 5000n; // 50% — stop if output is less than 50% of desired

type FetchRoute = typeof getKyberSwapRoute;

export async function searchAmountInForDesiredOutput(
  {
    chainId,
    tokenInAddress,
    tokenOutAddress,
    desiredAmountOut,
    initialAmountIn,
    gasPrice,
    signal,
    getRecoveryLimit,
    onRecoveryBudgetBlocked,
  }: {
    chainId: ContractsChainId;
    tokenInAddress: string;
    tokenOutAddress: string;
    desiredAmountOut: bigint;
    initialAmountIn: bigint;
    gasPrice: bigint;
    signal?: AbortSignal;
    getRecoveryLimit?: () => bigint | undefined;
    onRecoveryBudgetBlocked?: (minimum: bigint) => void;
  },
  fetchRoute: FetchRoute = getKyberSwapRoute
): Promise<{ amountIn: bigint; routeResult: KyberSwapRouteResult; usedRecovery?: true } | undefined> {
  let amountIn = initialAmountIn;
  let previousQuote: { amountIn: bigint; amountOut: bigint } | undefined;
  let recoveryWasCapped = false;
  const triedAmounts = new Set<bigint>();

  for (let i = 0; i <= MAX_ITERATIONS; i++) {
    if (signal?.aborted) return undefined;
    const limit = getRecoveryLimit?.();
    if (i === MAX_ITERATIONS && (limit === undefined || amountIn > limit)) {
      onRecoveryBudgetBlocked?.(amountIn);
      return undefined;
    }
    if (amountIn <= 0n) return undefined;
    if (triedAmounts.has(amountIn)) return undefined;

    triedAmounts.add(amountIn);
    const routeResult = await fetchRoute({
      chainId,
      tokenInAddress,
      tokenOutAddress,
      amountIn,
      gasPrice,
      signal,
    });

    if (!routeResult || signal?.aborted || routeResult.amountIn !== amountIn) return undefined;

    const currentLimit = getRecoveryLimit?.();
    if (i === MAX_ITERATIONS && (currentLimit === undefined || amountIn > currentLimit)) {
      onRecoveryBudgetBlocked?.(amountIn);
      return undefined;
    }

    const outputAmount = routeResult.outputAmount;
    if (outputAmount <= 0n) return undefined;

    // First-iteration divergence guard: KyberSwap returned a route with wildly lower output than
    // oracle-seeded expectation — signals a dead pool or extreme price impact, not worth iterating.
    if (i === 0 && (outputAmount * BASIS_POINTS_DIVISOR_BIGINT) / desiredAmountOut < MIN_OUTPUT_RATIO_BPS) {
      return undefined;
    }

    const diff = outputAmount > desiredAmountOut ? outputAmount - desiredAmountOut : desiredAmountOut - outputAmount;
    const diffBps = (diff * BASIS_POINTS_DIVISOR_BIGINT) / desiredAmountOut;

    const isShort = outputAmount < desiredAmountOut;
    if (!isShort && diffBps <= CONVERGENCE_THRESHOLD_BPS) {
      return i === MAX_ITERATIONS ? { amountIn, routeResult, usedRecovery: true } : { amountIn, routeResult };
    }

    if (i === MAX_ITERATIONS) {
      if (isShort && recoveryWasCapped) onRecoveryBudgetBlocked?.(amountIn + 1n);
      return undefined;
    }

    let newAmountIn = (amountIn * desiredAmountOut + outputAmount - 1n) / outputAmount;
    if (i < MAX_ITERATIONS - 1) {
      // A one-basis-point input margin makes rounding and small quote changes less likely to miss the target again.
      if (previousQuote && isShort && diff * BASIS_POINTS_DIVISOR_BIGINT <= desiredAmountOut) {
        newAmountIn += newAmountIn / BASIS_POINTS_DIVISOR_BIGINT;
      }
      if (
        isShort &&
        currentLimit !== undefined &&
        currentLimit > amountIn &&
        newAmountIn > currentLimit &&
        !triedAmounts.has(currentLimit)
      ) {
        newAmountIn = currentLimit;
      }
    } else {
      if (
        !isShort ||
        diffBps > CONVERGENCE_THRESHOLD_BPS ||
        !previousQuote ||
        previousQuote.amountIn >= amountIn ||
        previousQuote.amountOut >= outputAmount ||
        signal?.aborted
      ) {
        return undefined;
      }

      const outputDelta = outputAmount - previousQuote.amountOut;
      const inputDelta = amountIn - previousQuote.amountIn;
      const marginalStep = (diff * inputDelta + outputDelta - 1n) / outputDelta;
      const maxStep = 2n * (newAmountIn - amountIn);
      if (marginalStep > maxStep) return undefined;

      const limit = currentLimit;
      if (limit === undefined || limit <= amountIn) {
        onRecoveryBudgetBlocked?.(amountIn + 1n);
        return undefined;
      }

      const estimate = amountIn + marginalStep;
      recoveryWasCapped = estimate > limit;
      newAmountIn = recoveryWasCapped ? limit : estimate;
      if (triedAmounts.has(newAmountIn)) {
        if (recoveryWasCapped) onRecoveryBudgetBlocked?.(limit + 1n);
        return undefined;
      }
    }

    // Exponential-growth guard: secant step blew up (would 3x amountIn in one step).
    if (newAmountIn > amountIn * 3n) return undefined;

    previousQuote = { amountIn, amountOut: outputAmount };
    amountIn = newAmountIn;
  }

  return undefined;
}
