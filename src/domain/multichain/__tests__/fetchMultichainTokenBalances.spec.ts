import path from "path";
import { fileURLToPath } from "url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";
import { IS_RECORDING } from "domain/testUtils/rpc/recordedResponder";
import { createRecordedRpcSuite } from "domain/testUtils/rpc/recordedSuite";
import * as multicall from "lib/multicall/executeMulticall";
import { MulticallBatchError } from "lib/multicall/MulticallBatchError";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";

import { fetchMultichainTokenBalances } from "../fetchMultichainTokenBalances";

const rpc = createRecordedRpcSuite({
  fixturesDir: path.join(path.dirname(fileURLToPath(import.meta.url)), "__fixtures__"),
});

beforeAll(() => {
  rpc.install();
});

afterAll(() => {
  rpc.finish();
});

describe("fetchMultichainTokenBalances", () => {
  it("should fetch real token balances", { timeout: IS_RECORDING ? 60_000 : 10_000 }, async () => {
    const account = "0x0000000000000000000000000000000000000000";
    const result = await fetchMultichainTokenBalances({
      settlementChainId: ARBITRUM,
      account,
    });
    expect(result[SOURCE_BASE_MAINNET][NATIVE_TOKEN_ADDRESS]).toBeGreaterThan(0n);
  });

  it("reports a failed RPC batch without treating the remaining chains as a complete wallet balance TRD-336", async () => {
    const execute = multicall.executeMulticall;
    const spy = vi
      .spyOn(multicall, "executeMulticall")
      .mockImplementation((chainId, ...args) =>
        chainId === SOURCE_BASE_MAINNET ? Promise.reject(new MulticallBatchError()) : execute(chainId, ...args)
      );
    try {
      const completedChains: number[] = [];
      const balances = fetchMultichainTokenBalances({
        settlementChainId: ARBITRUM,
        account: "0x0000000000000000000000000000000000000000",
        progressCallback: (chainId) => completedChains.push(chainId),
      });
      await expect(balances).rejects.toBeInstanceOf(MulticallBatchError);
      expect(completedChains.length).toBeGreaterThan(0);
      expect(completedChains).not.toContain(SOURCE_BASE_MAINNET);
    } finally {
      spy.mockRestore();
    }
  });
});
