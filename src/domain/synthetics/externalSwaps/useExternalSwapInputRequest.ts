import { useEffect, useId, useMemo, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";

import { useDebounce } from "lib/debounce/useDebounce";
import { metrics } from "lib/metrics";
import { useLatestValueRef } from "lib/useLatestValueRef";
import { ContractsChainId } from "sdk/configs/chains";
import { getContract } from "sdk/configs/contracts";
import { convertTokenAddress } from "sdk/configs/tokens";
import { combineAbortSignals } from "sdk/utils/abort";
import { ExternalSwapAggregator, ExternalSwapQuote } from "sdk/utils/trade/types";

import { getNeedTokenApprove, useTokensAllowanceData } from "../tokens";
import {
  getKyberSwapBuildFromRoute,
  KYBER_SWAP_REQUEST_TIMEOUT_MS,
  KyberSwapQuote,
  KyberSwapQuoteAccessError,
  TemporaryKyberSwapError,
} from "./kyberSwap";
import { searchAmountInForDesiredOutput } from "./searchAmountInForDesiredOutput";
import type { ExternalSwapRequestKey, ReceiveRecoveryBudget } from "./types";
import { getExternalSwapRequestKey, inflateAmountForSlippage, isAbortError } from "./utils";

const TEMPORARY_QUOTE_RETRY_DELAYS_MS = [2_000, 4_000];
const QUOTE_BACKGROUND_RETRY_MS = 30_000;

class InputRequestNoResultError extends Error {
  constructor(readonly minimumRecoveryBudget?: bigint) {
    super("ExternalSwap input request: insufficient liquidity");
    this.name = "InputRequestNoResultError";
  }
}

class InputSearchNoResultError extends InputRequestNoResultError {}

type InputRequestData = KyberSwapQuote & {
  desiredAmountOut: bigint;
  requestKey: ExternalSwapRequestKey | undefined;
  appliedRecoveryBudgetKey?: string;
};

export function useExternalSwapInputRequest({
  chainId,
  tokenInAddress,
  tokenOutAddress,
  receiverAddress,
  desiredAmountOut,
  initialAmountIn,
  recoveryBudgetKey,
  recoveryBudget,
  slippage,
  gasPrice,
  enabled = true,
}: {
  chainId: ContractsChainId;
  tokenInAddress: string | undefined;
  tokenOutAddress: string | undefined;
  receiverAddress: string | undefined;
  desiredAmountOut: bigint | undefined;
  initialAmountIn: bigint | undefined;
  recoveryBudgetKey?: string;
  recoveryBudget?: ReceiveRecoveryBudget;
  slippage: number | undefined;
  gasPrice: bigint | undefined;
  enabled?: boolean;
}) {
  const inputKey =
    enabled &&
    tokenInAddress &&
    tokenOutAddress &&
    receiverAddress &&
    tokenOutAddress !== tokenInAddress &&
    desiredAmountOut !== undefined &&
    desiredAmountOut > 0n &&
    initialAmountIn !== undefined &&
    initialAmountIn > 0n &&
    slippage !== undefined &&
    gasPrice !== undefined
      ? `useExternalSwapInputRequest:${chainId}:${tokenInAddress}:${tokenOutAddress}:${desiredAmountOut}:${slippage}:${receiverAddress}:${recoveryBudgetKey ?? ""}`
      : null;

  const scopeId = useId();
  const [scope, setScope] = useState({ inputKey, revision: 0 });
  if (scope.inputKey !== inputKey) {
    setScope({ inputKey, revision: scope.revision + 1 });
  }
  // Returning to a previous value must not reuse its cancelled request or cached response.
  const swapKey = inputKey ? `${inputKey}:${scopeId}:${scope.revision}` : null;
  const debouncedKey = useDebounce(swapKey, 300);
  const currentRequest = useLatestValueRef({ swapKey, recoveryBudget });

  const activeRequest = useRef<{
    key: string | null;
    controller: AbortController;
    accessError?: KyberSwapQuoteAccessError;
  }>();
  const retryTimer = useRef<number>();

  useEffect(() => {
    if (activeRequest.current?.key !== swapKey) activeRequest.current?.controller.abort();
    return () => window.clearTimeout(retryTimer.current);
  }, [swapKey]);

  const isDataUpToDate = debouncedKey === swapKey;

  const {
    data,
    error: swrError,
    mutate,
  } = useSWR<InputRequestData | undefined>(isDataUpToDate ? debouncedKey : null, {
    shouldRetryOnError: (error) =>
      error instanceof TemporaryKyberSwapError || error instanceof InputSearchNoResultError,
    onErrorRetry(error: TemporaryKyberSwapError | InputSearchNoResultError, key, config, revalidate, options) {
      const temporaryError = error instanceof TemporaryKyberSwapError ? error : undefined;
      const delay = temporaryError
        ? TEMPORARY_QUOTE_RETRY_DELAYS_MS[options.retryCount - 1] ?? QUOTE_BACKGROUND_RETRY_MS
        : QUOTE_BACKGROUND_RETRY_MS;
      const failedRequest = activeRequest.current;
      if (failedRequest?.key !== key) return;

      window.clearTimeout(retryTimer.current);
      retryTimer.current = window.setTimeout(
        () => {
          if (
            activeRequest.current === failedRequest &&
            !failedRequest.controller.signal.aborted &&
            currentRequest.current.swapKey === key &&
            config.isVisible() &&
            config.isOnline()
          ) {
            revalidate(options);
          }
        },
        Math.min(Math.max(delay, (temporaryError?.retryAfter ?? 0) - Date.now()), 2_147_483_647)
      );
    },
    fetcher: async () => {
      if (currentRequest.current.swapKey !== debouncedKey) {
        throw new DOMException("External swap inputs changed", "AbortError");
      }
      const previous = activeRequest.current;
      if (previous?.key === debouncedKey && previous?.accessError) throw previous.accessError;
      previous?.controller.abort();
      const abortController = new AbortController();
      const request: NonNullable<typeof activeRequest.current> = { key: debouncedKey, controller: abortController };
      activeRequest.current = request;
      const timeoutSignal = AbortSignal.timeout(KYBER_SWAP_REQUEST_TIMEOUT_MS);
      const requestSignal = combineAbortSignals(abortController.signal, timeoutSignal).signal;

      try {
        if (
          !tokenInAddress ||
          !tokenOutAddress ||
          !receiverAddress ||
          desiredAmountOut === undefined ||
          initialAmountIn === undefined ||
          slippage === undefined ||
          gasPrice === undefined
        ) {
          return undefined;
        }

        // Target more than desired to compensate for execution variance and slippage.
        // This ensures the user receives at least desiredAmountOut after all deductions.
        const targetAmountOut = inflateAmountForSlippage(desiredAmountOut, BigInt(slippage));

        const isCurrentRequest = () => currentRequest.current.swapKey === debouncedKey && !requestSignal.aborted;
        const getRecoveryLimit = () => {
          const budget = currentRequest.current.recoveryBudget;
          if (isCurrentRequest() && budget?.key === recoveryBudgetKey) return budget?.amount;
          return undefined;
        };
        let minimumRecoveryBudget: bigint | undefined;
        const searchResult = await searchAmountInForDesiredOutput({
          chainId,
          tokenInAddress,
          tokenOutAddress,
          desiredAmountOut: targetAmountOut,
          initialAmountIn,
          gasPrice,
          signal: requestSignal,
          getRecoveryLimit,
          onRecoveryBudgetBlocked: (minimum) => {
            minimumRecoveryBudget = minimum;
          },
        });

        requestSignal.throwIfAborted();
        if (!isCurrentRequest()) {
          throw new DOMException("External swap inputs changed", "AbortError");
        }
        if (!searchResult) {
          throw new InputSearchNoResultError(minimumRecoveryBudget);
        }

        const result = await getKyberSwapBuildFromRoute({
          chainId,
          routeSummary: searchResult.routeResult.routeSummary,
          senderAddress: getContract(chainId, "ExternalHandler"),
          receiverAddress,
          slippage,
          tokenInAddress,
          tokenOutAddress,
          gasPrice,
          signal: requestSignal,
        });

        requestSignal.throwIfAborted();
        if (!result || !isCurrentRequest() || result.amountIn !== searchResult.amountIn) {
          throw new InputRequestNoResultError();
        }

        const recoveryLimit = getRecoveryLimit();
        if (searchResult.usedRecovery) {
          if (recoveryLimit === undefined || recoveryLimit < result.amountIn) {
            throw new InputRequestNoResultError(result.amountIn);
          }
        }

        const requestKey = getExternalSwapRequestKey({
          fromTokenAddress: tokenInAddress,
          toTokenAddress: tokenOutAddress,
          strategy: "byToValue",
          amountIn: initialAmountIn,
          desiredAmountOut,
          slippage,
        });

        return {
          ...result,
          desiredAmountOut,
          requestKey,
          appliedRecoveryBudgetKey: searchResult.usedRecovery ? recoveryBudgetKey : undefined,
        };
      } catch (caught) {
        // one deadline covers the whole search and build; a timed-out request must end as a failed quote
        const isTimeout = timeoutSignal.aborted && !abortController.signal.aborted;
        const error = isTimeout ? new TemporaryKyberSwapError("ExternalSwap input request timed out") : caught;

        if (error instanceof KyberSwapQuoteAccessError) request.accessError = error;

        if (!(error instanceof InputRequestNoResultError) && !isAbortError(error)) {
          metrics.pushError(error, "externalSwap.useExternalSwapInputRequest");
        }
        throw error;
      }
    },
  });

  const { isVisible, isOnline } = useSWRConfig();
  const triedBudgetRetry = useRef<InputRequestNoResultError>();
  useEffect(() => {
    if (
      isDataUpToDate &&
      isVisible() &&
      isOnline() &&
      swrError instanceof InputRequestNoResultError &&
      swrError.minimumRecoveryBudget !== undefined &&
      triedBudgetRetry.current !== swrError &&
      recoveryBudget?.key === recoveryBudgetKey &&
      (recoveryBudget?.amount ?? 0n) >= swrError.minimumRecoveryBudget
    ) {
      triedBudgetRetry.current = swrError;
      void mutate();
    }
  }, [isDataUpToDate, isVisible, isOnline, mutate, recoveryBudget, recoveryBudgetKey, swrError]);

  const { tokensAllowanceData } = useTokensAllowanceData(chainId, {
    spenderAddress: enabled ? data?.to : undefined,
    ownerAddress: getContract(chainId, "ExternalHandler"),
    tokenAddresses: enabled && tokenInAddress ? [convertTokenAddress(chainId, tokenInAddress, "wrapped")] : [],
  });

  return useMemo(() => {
    if (
      !tokenInAddress ||
      !tokenOutAddress ||
      gasPrice === undefined ||
      !receiverAddress ||
      desiredAmountOut === undefined ||
      slippage === undefined
    ) {
      return { error: swrError, isDataUpToDate };
    }

    if (!data || swrError) {
      return { error: swrError, isDataUpToDate };
    }

    if (
      data.appliedRecoveryBudgetKey !== undefined &&
      (data.appliedRecoveryBudgetKey !== recoveryBudgetKey ||
        recoveryBudget?.key !== recoveryBudgetKey ||
        (recoveryBudget?.amount ?? 0n) < data.amountIn)
    ) {
      return { error: new InputRequestNoResultError(), isDataUpToDate };
    }

    const spendToken = convertTokenAddress(chainId, tokenInAddress, "wrapped");
    const needSpenderApproval = getNeedTokenApprove(tokensAllowanceData, spendToken, data.amountIn, []);
    const resetSpenderApproval = needSpenderApproval && tokensAllowanceData?.[spendToken] !== 0n;

    const quote: ExternalSwapQuote = {
      aggregator: ExternalSwapAggregator.KyberSwap,
      inTokenAddress: tokenInAddress,
      outTokenAddress: tokenOutAddress,
      receiver: receiverAddress,
      amountIn: data.amountIn,
      amountOut: data.outputAmount,
      usdIn: data.usdIn,
      usdOut: data.usdOut,
      priceIn: data.priceIn,
      priceOut: data.priceOut,
      feesUsd: data.usdIn - data.usdOut,
      slippage: data.slippage,
      needSpenderApproval,
      resetSpenderApproval,
      desiredAmountOut: data.desiredAmountOut,
      txnData: {
        to: data.to,
        data: data.data,
        value: data.value,
        estimatedGas: data.estimatedGas,
        estimatedExecutionFee: data.estimatedGas * gasPrice,
      },
    };

    return {
      quote,
      requestKey: data.requestKey,
      appliedRecoveryBudgetKey: data.appliedRecoveryBudgetKey,
      error: swrError,
      isDataUpToDate,
    };
  }, [
    tokenInAddress,
    tokenOutAddress,
    gasPrice,
    receiverAddress,
    desiredAmountOut,
    slippage,
    data,
    swrError,
    tokensAllowanceData,
    chainId,
    isDataUpToDate,
    recoveryBudget,
    recoveryBudgetKey,
  ]);
}
