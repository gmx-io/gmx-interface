import { afterEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";

import { executeMulticall } from "../executeMulticall";
import { executeMulticallMainThread } from "../executeMulticallMainThread";
import { executeMulticallWorker } from "../executeMulticallWorker";
import { MulticallBatchError } from "../MulticallBatchError";
import type { MulticallRequestConfig } from "../types";

vi.mock("../executeMulticallMainThread", () => ({ executeMulticallMainThread: vi.fn() }));
vi.mock("../executeMulticallWorker", () => ({ executeMulticallWorker: vi.fn() }));
vi.mock("lib/metrics/emitMetricEvent", () => ({ emitMetricCounter: vi.fn(), emitMetricTiming: vi.fn() }));
vi.mock("lib/rpc/fetchRpc", () => ({ assertEvmRpcActive: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
});

const token = { abiId: "Token" as const, contractAddress: "0x1111111111111111111111111111111111111111" };
const balances = Object.fromEntries(
  Array.from({ length: 500 }, (_, i) => [
    i,
    { methodName: "balanceOf", params: [`0x${i.toString(16).padStart(40, "0")}`] },
  ])
);
const balanceRequest = { balances: { ...token, calls: balances } };
const supplyRequest = { token: { ...token, calls: { supply: { methodName: "totalSupply", params: [] } } } };

it("settles requests independently when one RPC batch fails TRD-336", async () => {
  const cause = new Error("RPC 429");
  vi.mocked(executeMulticallWorker).mockRejectedValueOnce(cause).mockResolvedValueOnce(undefined);
  vi.mocked(executeMulticallMainThread).mockImplementation(async (_, request) => {
    const [contractKey, config] = Object.entries(request)[0];
    const callKey = Object.keys(config.calls)[0];
    return {
      success: true,
      errors: {},
      data: { [contractKey]: { [callKey]: { contractKey, callKey, returnValues: [7n] } } },
    };
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await Promise.allSettled([
      executeMulticall(ARBITRUM, balanceRequest),
      executeMulticall(ARBITRUM, { shared: { ...token, calls: { duplicate: balances[0] } }, ...supplyRequest }),
      executeMulticall(ARBITRUM, supplyRequest),
    ]);
    expect(result.map(({ status }) => status)).toEqual(["rejected", "rejected", "fulfilled"]);
    for (const failed of result.slice(0, 2)) {
      expect(failed).toMatchObject({
        reason: { name: "MulticallBatchError", cause: attempt === 0 ? cause : undefined },
      });
      expect((failed as PromiseRejectedResult).reason).toBeInstanceOf(MulticallBatchError);
    }
    expect(result[2]).toMatchObject({ value: { success: true, data: { token: { supply: { returnValues: [7n] } } } } });
  }
});

const respond = (config: MulticallRequestConfig) => {
  const data = Object.fromEntries(
    Object.entries(config).map(([contractKey, group]) => [
      contractKey,
      Object.fromEntries(
        Object.keys(group.calls).map((callKey) => [callKey, { contractKey, callKey, returnValues: [7n] }])
      ),
    ])
  );
  return { success: true, errors: {}, data };
};

it("fails an unbatched request with MulticallBatchError only when its RPC batch fails TRD-336", async () => {
  const cause = new Error("RPC 429");
  vi.mocked(executeMulticallMainThread)
    .mockRejectedValueOnce(cause)
    .mockResolvedValueOnce({ ...respond(supplyRequest), success: false })
    .mockResolvedValueOnce(respond(supplyRequest));
  vi.mocked(executeMulticallWorker).mockResolvedValueOnce(undefined);
  const outcomes: unknown[] = [];
  for (const request of [supplyRequest, balanceRequest, supplyRequest, supplyRequest]) {
    outcomes.push(
      await executeMulticall(ARBITRUM, request, "urgent", "unbatched", true).then(
        (result) => result,
        (error) => [error instanceof MulticallBatchError, error.cause, error.message]
      )
    );
  }
  expect(outcomes).toEqual([
    [true, cause, "Multicall failed"],
    [true, undefined, "Multicall failed"],
    [false, undefined, "executeMulticall disableBatching request failed: unbatched"],
    respond(supplyRequest),
  ]);
});

it("resolves a request that reads one call under two names TRD-336", async () => {
  vi.mocked(executeMulticallMainThread).mockImplementationOnce(async (_, config) => respond(config));
  const result = await executeMulticall(ARBITRUM, { ...supplyRequest, alias: supplyRequest.token });
  expect(result.data).toMatchObject({
    token: { supply: { returnValues: [7n] } },
    alias: { supply: { returnValues: [7n] } },
  });
});

it("preserves result order for a request spanning batches that finish in reverse order TRD-336", async () => {
  const delayed = Promise.withResolvers<void>();
  vi.mocked(executeMulticallWorker).mockImplementationOnce(async (_, config) => {
    await delayed.promise;
    return respond(config);
  });
  vi.mocked(executeMulticallMainThread).mockImplementationOnce(async (_, config) => respond(config));

  const combined = executeMulticall(ARBITRUM, { ...balanceRequest, ...supplyRequest });
  const separate = await executeMulticall(ARBITRUM, supplyRequest);
  expect(separate.data.token.supply.returnValues[0]).toBe(7n);
  delayed.resolve();
  expect(Object.keys((await combined).data)).toEqual(["balances", "token"]);
});
