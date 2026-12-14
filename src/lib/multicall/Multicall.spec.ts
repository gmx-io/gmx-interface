import {
  CallExecutionError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  HttpRequestError,
  InternalRpcError,
  RpcRequestError,
  decodeFunctionResult,
  type Abi,
  type Hex,
} from "viem";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { ARBITRUM_SEPOLIA } from "config/chains";
import { createMockConfig } from "lib/FallbackTracker/__tests__/_utils";
import { emitReportEndpointFailure } from "lib/FallbackTracker/events";
import { FallbackTracker } from "lib/FallbackTracker/FallbackTracker";
import { emitMetricCounter, emitMetricEvent, emitMetricTiming } from "lib/metrics/emitMetricEvent";
import type { CurrentRpcEndpoints } from "lib/rpc/RpcTracker";
import { getCurrentRpcUrls } from "lib/rpc/useRpcUrls";
import responses from "sdk/abis/__tests__/fixtures/arbitrumSepoliaReaders.json";
import { getContract } from "sdk/configs/contracts";

import { executeMulticallMainThread } from "./executeMulticallMainThread";
import { MAX_PRIMARY_TIMEOUT, Multicall } from "./Multicall";

vi.mock("config/rpc", () => ({ getProviderNameFromUrl: () => "test" }));
vi.mock("lib/metrics/emitMetricEvent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/metrics/emitMetricEvent")>()),
  emitMetricCounter: vi.fn(),
  emitMetricEvent: vi.fn(),
  emitMetricTiming: vi.fn(),
}));
vi.mock("lib/FallbackTracker/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/FallbackTracker/events")>()),
  emitReportEndpointFailure: vi.fn(),
}));
vi.mock("./_debug", () => ({ _debugMulticall: undefined, MULTICALL_DEBUG_EVENT_NAME: "multicall-debug" }));
vi.mock("lib/rpc/useRpcUrls", () => ({ getCurrentRpcUrls: vi.fn() }));
vi.mock("./executeMulticallMainThread", () => ({ executeMulticallMainThread: vi.fn() }));

const endpoints = {
  primary: "https://primary.invalid",
  fallbacks: ["https://fallback.invalid"],
  trackerKey: "test",
} as CurrentRpcEndpoints;
const request = {
  balance: {
    abiId: "Token" as const,
    contractAddress: "0x1111111111111111111111111111111111111111",
    calls: {
      amount: { methodName: "balanceOf", params: ["0x2222222222222222222222222222222222222222"] },
      supply: { methodName: "totalSupply", params: [] },
    },
  },
};

afterEach(() => vi.restoreAllMocks());

describe("multicall result isolation", () => {
  it("retains a valid balance when another contract read reverts", async () => {
    const call = vi.fn().mockResolvedValue([
      { status: "success", result: 50_000_000n },
      { status: "failure", error: new ContractFunctionZeroDataError({ functionName: "totalSupply" }) },
    ]);
    vi.spyOn(Multicall, "getViemClient").mockReturnValue({ multicall: call } as unknown as ReturnType<
      typeof Multicall.getViemClient
    >);
    const result = await new Multicall(42161, {}).call(endpoints, request, false);
    expect(result.success).toBe(false);
    expect(result.data.balance.amount).toMatchObject({ success: true, returnValues: [50_000_000n] });
    expect(result.data.balance.supply).toMatchObject({
      success: false,
      returnValues: [],
      error: expect.stringContaining("totalSupply"),
    });
    expect(result.errors.balance.supply).toBeDefined();
    expect(call).toHaveBeenCalledTimes(1);
  });

  const chunkProviderError = () =>
    new ContractFunctionRevertedError({
      abi: [],
      functionName: "aggregate3",
      message: "Internal JSON-RPC error.",
      cause: new CallExecutionError(
        new InternalRpcError(
          new RpcRequestError({ body: {}, error: { code: -32603, message: "internal error" }, url: endpoints.primary })
        ),
        {}
      ),
    });

  const success = { status: "success", result: 1n };
  const failure = (error: Error) => ({ status: "failure", error });

  it.each([
    ["transport", () => Promise.reject(new Error("network unavailable"))],
    ["all reads", async () => [failure(new Error("RPC failure")), failure(new Error("RPC failure"))]],
    [
      "one chunk's transport",
      async () => [success, failure(new HttpRequestError({ url: endpoints.primary, status: 429 }))],
    ],
    ["one chunk's provider error", async () => [success, failure(chunkProviderError())]],
  ])("still tries the fallback after %s fail", async (_, primary) => {
    const call = vi.fn().mockImplementationOnce(primary);
    call.mockResolvedValueOnce([
      { status: "success", result: 50_000_000n },
      { status: "success", result: 100_000_000n },
    ]);
    vi.spyOn(Multicall, "getViemClient").mockReturnValue({ multicall: call } as unknown as ReturnType<
      typeof Multicall.getViemClient
    >);
    const result = await new Multicall(42161, {}).call(endpoints, request, false);
    expect(result.success).toBe(true);
    expect(result.data.balance.amount.returnValues).toEqual([50_000_000n]);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("logs an error only when the last RPC fails PRO-4571", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = [failure(new Error("RPC failure")), failure(new Error("RPC failure"))];
    const call = vi.fn().mockResolvedValueOnce(failed).mockResolvedValueOnce([success, success]);
    vi.spyOn(Multicall, "getViemClient").mockReturnValue({ multicall: call } as unknown as ReturnType<
      typeof Multicall.getViemClient
    >);

    await new Multicall(42161, {}).call(endpoints, request, false);
    expect(consoleError).not.toHaveBeenCalled();

    call.mockResolvedValue(failed);
    await expect(new Multicall(42161, {}).call(endpoints, request, false)).rejects.toThrow("Multicall failed");
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});

describe("multicall timeout accounting TRD-254", () => {
  const primaryOnly = { ...endpoints, fallbacks: [] } as CurrentRpcEndpoints;
  const threeEndpoints = { ...endpoints, fallbacks: [...endpoints.fallbacks, "https://fallback2.invalid"] };
  const eventNames = (mock: unknown) =>
    (mock as Mock<(arg: { event: string }) => void>).mock.calls.map(([arg]) => arg.event);
  const counterEvents = () => eventNames(emitMetricCounter);
  const metricEvents = () => eventNames(emitMetricEvent);
  const hang = () => new Promise(() => undefined);
  const mockMulticall = (impl: () => Promise<unknown>) => {
    const call = vi.fn(impl);
    vi.spyOn(Multicall, "getViemClient").mockReturnValue({ multicall: call } as unknown as ReturnType<
      typeof Multicall.getViemClient
    >);
    return call;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.mocked(emitReportEndpointFailure).mockReset();
  });

  it("reports each RPC error once, never as a timeout, and bans the endpoint at the configured count", async () => {
    const { RPC_TRACKER_CONFIG_FOR_CONTRACTS_CHAINS } =
      await vi.importActual<typeof import("config/rpc")>("config/rpc");
    const { failuresBeforeBan } = RPC_TRACKER_CONFIG_FOR_CONTRACTS_CHAINS;
    const tracker = new FallbackTracker(
      createMockConfig({ primary: endpoints.primary, endpoints: [endpoints.primary], failuresBeforeBan })
    );
    const banEndpoint = vi.spyOn(tracker, "banEndpoint");
    vi.mocked(emitReportEndpointFailure).mockImplementation(({ endpoint }) => tracker.handleFailure(endpoint));
    mockMulticall(() => Promise.reject(new Error("network unavailable")));
    // The worker always passes a live signal
    const { signal } = new AbortController();

    for (let i = 0; i < failuresBeforeBan.count; i++) {
      expect(banEndpoint).not.toHaveBeenCalled();
      await expect(new Multicall(42161, {}).call(primaryOnly, request, false, undefined, signal)).rejects.toThrow(
        "network unavailable"
      );
      await vi.advanceTimersByTimeAsync(MAX_PRIMARY_TIMEOUT + failuresBeforeBan.throttle);
    }

    expect(counterEvents()).toEqual(
      Array(failuresBeforeBan.count).fill(["multicall.request.call", "multicall.request.error"]).flat()
    );
    expect(metricEvents()).toEqual(Array(failuresBeforeBan.count).fill("multicall.error"));
    expect(emitReportEndpointFailure).toHaveBeenCalledTimes(failuresBeforeBan.count);
    expect(banEndpoint).toHaveBeenCalledTimes(1);
    expect(banEndpoint).toHaveBeenCalledWith(endpoints.primary, "Banned by failures threshold");
  });

  it("still reports a genuine timeout on the last endpoint", async () => {
    mockMulticall(hang);

    const result = expect(new Multicall(42161, {}).call(primaryOnly, request, false)).rejects.toThrow(
      "multicall timeout"
    );
    await vi.advanceTimersByTimeAsync(MAX_PRIMARY_TIMEOUT);
    await result;

    expect(counterEvents()).toEqual(["multicall.request.call", "multicall.request.timeout"]);
    expect(emitMetricEvent).toHaveBeenCalledTimes(1);
    expect(emitMetricEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "multicall.timeout",
        data: expect.objectContaining({ metricType: "rpcTimeout", errorMessage: "multicall timeout" }),
      })
    );
    expect(emitReportEndpointFailure).toHaveBeenCalledTimes(1);
  });

  it("stops a worker job the main thread escaped and forgets every finished job", async () => {
    const call = mockMulticall(hang);
    const mainThreadResult = { success: true, errors: {}, data: {} };
    vi.mocked(getCurrentRpcUrls).mockReturnValue(threeEndpoints);
    vi.mocked(executeMulticallMainThread).mockResolvedValue(mainThreadResult);
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Runs the real worker module in this thread: main → worker as a message event, worker → main via onmessage
    const jobIds: string[] = [];
    const worker = {
      onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
      postMessage: (data: { id: string; isCancel?: boolean }) => {
        if (!data.isCancel) jobIds.push(data.id);
        self.dispatchEvent(new MessageEvent("message", { data }));
      },
    };
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          return worker;
        }
      }
    );
    vi.spyOn(globalThis, "postMessage").mockImplementation((data: unknown) => worker.onmessage?.({ data }));
    vi.stubEnv("TEST", "");
    await import("./multicall.worker");
    const { executeMulticallWorker } = await import("./executeMulticallWorker");

    const result = executeMulticallWorker(42161, request);
    await vi.advanceTimersByTimeAsync(MAX_PRIMARY_TIMEOUT + 500);

    await expect(result).resolves.toBe(mainThreadResult);
    await vi.advanceTimersByTimeAsync(MAX_PRIMARY_TIMEOUT * 3);

    // Only what the worker reported before the escape: the primary timed out and the first fallback started
    expect(call).toHaveBeenCalledTimes(2);
    expect(counterEvents()).toEqual(["multicall.request.call", "multicall.request.timeout", "multicall.request.call"]);
    expect(emitReportEndpointFailure).toHaveBeenCalledTimes(1);
    expect(emitMetricTiming).not.toHaveBeenCalled();
    expect(emitMetricEvent).toHaveBeenCalledTimes(1);
    expect(emitMetricEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "multicall.timeout",
        data: expect.objectContaining({ metricType: "workerTimeout" }),
      })
    );
    expect(consoleWarn).not.toHaveBeenCalled();

    call.mockResolvedValueOnce([
      { status: "success", result: 1n },
      { status: "success", result: 2n },
    ]);
    await expect(executeMulticallWorker(42161, request)).resolves.toMatchObject({ success: true });
    call.mockRejectedValue(new Error("network unavailable"));
    await expect(executeMulticallWorker(42161, request)).resolves.toBe(mainThreadResult);

    // A cancel for a finished job (escaped, completed, failed) must find nothing left to abort
    const abort = vi.spyOn(AbortController.prototype, "abort");
    jobIds.forEach((id) => worker.postMessage({ id, isCancel: true }));
    expect(jobIds).toHaveLength(3);
    expect(abort).not.toHaveBeenCalled();
  });
});

describe("Sepolia position multicalls", () => {
  it("decodes deployed reader responses", async () => {
    const clientMulticall = vi.fn(async ({ contracts }: { contracts: { abi: Abi; functionName: string }[] }) =>
      contracts.map(({ abi, functionName }) => ({
        status: "success" as const,
        result: decodeFunctionResult({
          abi,
          functionName,
          data: responses[functionName as keyof typeof responses] as Hex,
        }),
      }))
    );
    vi.spyOn(Multicall, "getViemClient").mockReturnValue({
      multicall: clientMulticall,
    } as unknown as ReturnType<typeof Multicall.getViemClient>);

    const result = await new Multicall(ARBITRUM_SEPOLIA, {}).call(
      { primary: "https://rpc.example.com", fallbacks: [], trackerKey: "test", endpointsStats: [] },
      {
        reader: {
          contractAddress: getContract(ARBITRUM_SEPOLIA, "SyntheticsReader"),
          abiId: "SyntheticsReader",
          calls: {
            positions: { methodName: "getAccountPositions", params: [], standalone: true },
            details: { methodName: "getPositionInfoList", params: [], standalone: true },
          },
        },
      },
      false
    );

    expect(result.success).toBe(true);
    expect(result.data.reader.positions.returnValues).toMatchObject([
      { numbers: { collateralAmount: 1997603n, increasedAtTime: 1789995567n }, flags: { isLong: false } },
    ]);
    expect(result.data.reader.details.returnValues).toMatchObject([
      { position: { numbers: { increasedAtTime: 1789995567n } }, fees: { positionFeeAmount: 5n } },
    ]);
  });
});
