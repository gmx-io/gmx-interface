import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getRpcProviders } from "config/rpc";
import { suppressConsole } from "lib/__testUtils__/_utils";
import { fetchEthCall } from "lib/rpc/fetchRpc";
import { ARBITRUM, AVALANCHE, ContractsChainId, MEGAETH } from "sdk/configs/chains";

import { RpcTracker } from "../RpcTracker";
import { createMockBlockAndAggregateResponse, createMockRpcTrackerParams } from "./_utils";

vi.mock("lib/rpc/fetchRpc");

describe.each<ContractsChainId>([AVALANCHE, MEGAETH, ARBITRUM])("shared development RPC route on %s", (chainId) => {
  suppressConsole();

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { isLargeAccount: false, isPublicRpcHealthy: true },
    { isLargeAccount: false, isPublicRpcHealthy: false },
    { isLargeAccount: true, isPublicRpcHealthy: true },
    { isLargeAccount: true, isPublicRpcHealthy: false },
  ])("replaces a saved empty fallback list TRD-405 %o", async ({ isLargeAccount, isPublicRpcHealthy }) => {
    const devUrl = `https://rpc.gmx.io/${chainId}/dev`;
    const publicUrls = getRpcProviders(chainId, "default").map((provider) => provider.url);
    const [primary, ...otherPublicUrls] = publicUrls;

    const { storageKey } = new RpcTracker(createMockRpcTrackerParams({ chainId })).fallbackTracker;
    localStorage.setItem(
      storageKey,
      JSON.stringify({ primary, fallbacks: [], timestamp: Date.now(), cachedEndpointsState: {} })
    );

    const tracker = new RpcTracker(createMockRpcTrackerParams({ chainId }));
    tracker.getIsLargeAccount = () => isLargeAccount;
    expect(tracker.pickCurrentRpcUrls().fallbacks).toEqual([]);

    const checkedUrls: string[] = [];
    vi.mocked(fetchEthCall).mockImplementation(async ({ url }) => {
      checkedUrls.push(url);
      if (!isPublicRpcHealthy) throw new Error("Public RPC is down");
      return createMockBlockAndAggregateResponse(1000000, 1n) as Awaited<ReturnType<typeof fetchEthCall>>;
    });
    await tracker.fallbackTracker.checkEndpoints(new AbortController());
    tracker.fallbackTracker.selectBestEndpoints();

    expect(checkedUrls).toEqual(publicUrls);
    expect(tracker.pickCurrentRpcUrls()).toMatchObject({ primary, fallbacks: [...otherPublicUrls, devUrl] });
    expect(tracker.getExpressRpcUrl()).toBe(devUrl);
  });
});
