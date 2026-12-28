import chunk from "lodash/chunk";
import entries from "lodash/entries";
import throttle from "lodash/throttle";
import uniqueId from "lodash/uniqueId";

import { type AnyChainId } from "config/chains";
import { isDevelopment } from "config/env";
import { isIOS } from "lib/headlessUiIsMobile";
import { MulticallBatchedCallCounter, MulticallBatchedErrorCounter, MulticallBatchedTiming } from "lib/metrics";
import { emitMetricCounter, emitMetricTiming } from "lib/metrics/emitMetricEvent";
import { assertEvmRpcActive } from "lib/rpc/fetchRpc";
import { FREQUENT_MULTICALL_REFRESH_INTERVAL, FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import type { AbiId } from "sdk/abis";

import { debugLog, getIsMulticallBatchingDisabled } from "./debug";
import { executeMulticallMainThread } from "./executeMulticallMainThread";
import { executeMulticallWorker } from "./executeMulticallWorker";
import { MulticallBatchError } from "./MulticallBatchError";
import type { ContractCallResult, MulticallError, MulticallRequestConfig, MulticallResult } from "./types";
import { getCallId, getCallsCountBucket, getContractAbiKey } from "./utils";

type Destination = { callGroupName: string; callName: string };

type CallOutcome = {
  destinations: Destination[];
  result: ContractCallResult | undefined;
  error: MulticallError | undefined;
};

type MulticallFetcherConfig = {
  [chainId: number]: {
    [callId: string]: {
      callData: {
        contractAddress: string;
        callId: string;
        abiId: AbiId;
        methodName: string;
        params: any[];
        standalone?: boolean;
      };
      handlers: {
        [requestId: string]: {
          handler: (batchIndex: number, outcome: CallOutcome) => void;
          reject: (error: Error) => void;
          destinations: Destination[];
        };
      };
    };
  };
};

const CALL_COUNT_MAIN_THREAD_THRESHOLD = 10;

const store: {
  current: MulticallFetcherConfig;
  priorities: {
    [chainId: number]: "urgent" | "background";
  };
} = {
  current: {},
  priorities: {},
};

function executeChainsMulticalls() {
  const tasks: Promise<any>[] = [];

  throttledExecuteUrgentChainsMulticalls.cancel();
  throttledExecuteBackgroundChainsMulticalls.cancel();

  for (const [chainIdStr, calls] of entries(store.current)) {
    const chainId = parseInt(chainIdStr) as AnyChainId;
    const priority = store.priorities[chainId] || "urgent";
    const task = executeChainMulticall(chainId, calls, priority);
    tasks.push(task);
  }
  store.current = {};
  store.priorities = {};

  return Promise.allSettled(tasks);
}

async function executeChainMulticall(
  chainId: AnyChainId,
  calls: MulticallFetcherConfig[number],
  priority: "urgent" | "background"
) {
  const MAX_CALLS_PER_BATCH = 500;

  const callChunks = chunk(entries(calls), MAX_CALLS_PER_BATCH);
  const totalCallsCount = Object.keys(calls).length;

  emitMetricCounter<MulticallBatchedCallCounter>({
    event: "multicall.batched.call",
    data: {
      chainId,
      priority,
      callsCountBucket: getCallsCountBucket(totalCallsCount),
    },
  });

  const batchPromises = callChunks.map(async (callChunk, batchIndex) => {
    const requestConfig = getRequest(callChunk);
    const callCount = callChunk.length;
    let startTime: number | undefined;

    debugLog(() => {
      startTime = Date.now();
      const executionIn = callCount > CALL_COUNT_MAIN_THREAD_THRESHOLD ? "worker" : "main thread";

      return `Executing multicall for chainId: ${chainId}. Call count: ${callCount}. Execution in ${executionIn}.`;
    });

    const batchStartTime = performance.now();

    let cause: unknown;
    let responseOrFailure: MulticallResult<any> | undefined;
    try {
      responseOrFailure = await executeWorkerOrMainThread(chainId, requestConfig, callCount);
    } catch (error) {
      cause = error;
    }

    const batchDuration = performance.now() - batchStartTime;

    debugLog(() => {
      const executionIn = callCount > CALL_COUNT_MAIN_THREAD_THRESHOLD ? "worker" : "main thread";
      const endTime = Date.now();
      const duration = endTime - (startTime ?? endTime);

      return `Multicall execution for chainId: ${chainId} took ${duration}ms in ${executionIn}. Call count: ${callCount}.`;
    });

    if (responseOrFailure?.success) {
      emitMetricTiming<MulticallBatchedTiming>({
        event: "multicall.batched.timing",
        time: Math.round(batchDuration),
        data: {
          chainId,
          priority,
          callsCountBucket: getCallsCountBucket(callCount),
        },
      });
    } else {
      emitMetricCounter<MulticallBatchedErrorCounter>({
        event: "multicall.batched.error",
        data: {
          chainId,
          priority,
          callsCountBucket: getCallsCountBucket(callCount),
        },
      });
    }

    if (!responseOrFailure) {
      const requests = new Set(
        callChunk.flatMap(([, call]) => Object.values(call.handlers).map(({ reject }) => reject))
      );
      for (const reject of requests) {
        reject(new MulticallBatchError(cause));
      }
      return;
    }

    for (const [callId, call] of callChunk) {
      const contractAbiKey = getContractAbiKey(call.callData.contractAddress, call.callData.abiId);
      const result = responseOrFailure.data[contractAbiKey]?.[callId];
      const error = responseOrFailure.errors[contractAbiKey]?.[callId];

      for (const handler of Object.values(call.handlers)) {
        handler.handler(batchIndex, { destinations: handler.destinations, result, error });
      }
    }
  });

  await Promise.all(batchPromises);
}

const URGENT_WINDOW_MS = 50;
const BACKGROUND_WINDOW_MS = FREQUENT_UPDATE_INTERVAL - FREQUENT_MULTICALL_REFRESH_INTERVAL;

const throttledExecuteUrgentChainsMulticalls = throttle(executeChainsMulticalls, URGENT_WINDOW_MS, {
  leading: false,
  trailing: true,
});
const throttledExecuteBackgroundChainsMulticalls = throttle(executeChainsMulticalls, BACKGROUND_WINDOW_MS, {
  leading: false,
  trailing: true,
});

export async function executeMulticall<TConfig extends MulticallRequestConfig<any>>(
  chainId: AnyChainId,
  request: TConfig,
  priority: "urgent" | "background" = "urgent",
  /**
   * For debugging purposes, you can provide a name to the multicall request.
   */
  name?: string,
  disableBatching?: boolean
): Promise<MulticallResult<TConfig>> {
  assertEvmRpcActive();

  if (disableBatching) {
    const callsCount = Object.keys(request).reduce(
      (sum, contractAbiKey) => sum + Object.keys(request[contractAbiKey].calls).length,
      0
    );

    let cause: unknown;
    const responseOrFailure = await executeWorkerOrMainThread(chainId, request, callsCount).catch((error) => {
      cause = error;
    });

    if (!responseOrFailure) {
      throw new MulticallBatchError(cause);
    }

    if (!responseOrFailure.success) {
      throw new Error(`executeMulticall disableBatching request failed: ${name ?? "unknown"}`);
    }

    return responseOrFailure;
  }

  const requestResult: MulticallResult<any> = {
    success: true,
    errors: {},
    data: {},
  };

  const requestId = uniqueId("executeMulticall-");
  let requestCallsCount = 0;
  let resolvedCallsCount = 0;

  const { promise, resolve, reject } = Promise.withResolvers<MulticallResult<any>>();

  const outcomesByBatch: CallOutcome[][] = [];
  const callResultHandler = (batchIndex: number, outcome: CallOutcome) => {
    const outcomes = outcomesByBatch[batchIndex] ?? [];
    outcomes.push(outcome);
    outcomesByBatch[batchIndex] = outcomes;
    resolvedCallsCount += outcome.destinations.length;
    if (resolvedCallsCount !== requestCallsCount) return;

    outcomesByBatch.forEach((outcomes) => {
      for (const { destinations, result, error } of outcomes) {
        for (const { callGroupName, callName } of destinations) {
          if (result) {
            requestResult.data[callGroupName] = requestResult.data[callGroupName] || {};
            requestResult.data[callGroupName][callName] = result;
          }
          if (error) {
            requestResult.success = false;
            requestResult.errors[callGroupName] = requestResult.errors[callGroupName] || {};
            requestResult.errors[callGroupName][callName] = error;
          }
        }
      }
    });
    resolve(requestResult);
  };

  store.priorities[chainId] = priority;

  for (const [callGroupName, callGroup] of entries(request)) {
    for (const [callName, call] of entries(callGroup.calls)) {
      if (!call) {
        continue;
      }

      requestCallsCount++;

      // To reduce duplicate calls, we hash the call data and use it as a unique identifier.
      // There are two main reasons for this:
      // 1. Single token backed pools have many pairs with the same method signatures
      // 2. The majority of pools have USDC as the short token, which means they all have some common calls
      const callId = getCallId(callGroup.contractAddress, callGroup.abiId, call.methodName, call.params);

      if (!store.current[chainId]) {
        store.current[chainId] = {};
      }

      if (!store.current[chainId][callId]) {
        store.current[chainId][callId] = {
          callData: {
            contractAddress: callGroup.contractAddress,
            callId,
            abiId: callGroup.abiId,
            methodName: call.methodName,
            params: call.params,
            standalone: call.standalone,
          },
          handlers: {},
        };
      }

      if (!store.current[chainId][callId].handlers[requestId]) {
        store.current[chainId][callId].handlers[requestId] = {
          handler: callResultHandler,
          reject,
          destinations: [],
        };
      }

      store.current[chainId][callId].handlers[requestId].destinations.push({
        callGroupName,
        callName,
      });
    }
  }

  if (disableBatching || (isDevelopment() && getIsMulticallBatchingDisabled())) {
    debugLog(() => `Multicall batching disabled, executing immediately. Multicall name: ${name ?? "?"}`);
    executeChainsMulticalls() as any;
    return promise as any;
  }

  debugLog(() => `Multicall with name: ${name ?? "?"} added to queue. Priority: ${priority}`);

  if (priority === "urgent") {
    throttledExecuteUrgentChainsMulticalls();
  } else {
    throttledExecuteBackgroundChainsMulticalls();
  }

  return promise as any;
}

function executeWorkerOrMainThread(chainId: AnyChainId, requestConfig: MulticallRequestConfig<any>, callCount: number) {
  if (callCount > CALL_COUNT_MAIN_THREAD_THRESHOLD && !isIOS()) {
    return executeMulticallWorker(chainId, requestConfig);
  } else {
    return executeMulticallMainThread(chainId, requestConfig);
  }
}

function getRequest(callEntries: [string, { callData: MulticallFetcherConfig[number][string]["callData"] }][]) {
  const requests: MulticallRequestConfig<any> = {};

  for (const [callId, { callData }] of callEntries) {
    const contractAbiKey = getContractAbiKey(callData.contractAddress, callData.abiId);
    if (!requests[contractAbiKey]) {
      requests[contractAbiKey] = {
        abiId: callData.abiId,
        contractAddress: callData.contractAddress,
        calls: {},
      };
    }

    requests[contractAbiKey].calls[callId] = {
      methodName: callData.methodName,
      params: callData.params,
      standalone: callData.standalone,
    };
  }

  return requests;
}
