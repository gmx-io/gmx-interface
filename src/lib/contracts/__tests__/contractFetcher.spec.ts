import { afterEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { executeMulticall } from "lib/multicall";

import { contractFetcher } from "../contractFetcher";

vi.mock("App/swrConfig", () => ({ swrCache: new Map(), SWRConfigProp: { refreshInterval: 5000 } }));
vi.mock("lib/multicall", () => ({ executeMulticall: vi.fn() }));
vi.mock("lib/rpc", () => ({ getProvider: () => undefined, getFallbackProvider: () => ({}) }));

afterEach(() => vi.useRealTimers());

it("returns the late primary balance or reports failure when both RPC reads fail TRD-336", async () => {
  vi.useFakeTimers();
  const fetchBalance = contractFetcher<bigint>(undefined, "Token");
  const address = "0x1111111111111111111111111111111111111111";
  const args = ["balance", ARBITRUM, address, "balanceOf", address];
  const response = {
    success: true,
    errors: {},
    data: {
      getContractCall: {
        call: { contractKey: "getContractCall", callKey: "call", success: true, returnValues: [17n] },
      },
    },
  };
  const primary = Promise.withResolvers<typeof response>();
  const error = new Error("Multicall failed");
  vi.mocked(executeMulticall).mockReturnValueOnce(primary.promise).mockRejectedValueOnce(error);
  const balance = fetchBalance(args);
  await vi.advanceTimersByTimeAsync(3100);
  primary.resolve(response);
  await expect(balance).resolves.toBe(17n);

  vi.mocked(executeMulticall).mockRejectedValueOnce(error).mockRejectedValueOnce(error);
  await expect(fetchBalance(args)).rejects.toThrow("Multicall failed");
});
