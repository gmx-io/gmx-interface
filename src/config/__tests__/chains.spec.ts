import { describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ isDevelopment: false }));

vi.mock("config/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("config/env")>()),
  isDevelopment: () => env.isDevelopment,
}));

async function importChains(isDevelopment: boolean) {
  env.isDevelopment = isDevelopment;
  vi.resetModules();
  return import("config/chains");
}

describe("private RPC urls", () => {
  it.each([
    [false, 42161, ["fallback", "largeAccount", "express"]],
    [false, 43114, ["fallback", "largeAccount", "express"]],
    [true, 42161, ["dev", "dev", "dev"]],
    [true, 43114, ["dev", "dev", "dev"]],
  ])("isDevelopment=%s, chain %i → rpc.gmx.io routes %j", async (isDevelopment, chainId, routes) => {
    const chains = await importChains(isDevelopment);
    const lists = [chains.FALLBACK_PROVIDERS, chains.PRIVATE_RPC_PROVIDERS, chains.EXPRESS_RPC_PROVIDERS];

    expect(lists.map((list) => list[chainId])).toEqual(
      routes.map((route) => [`https://rpc.gmx.io/${chainId}/${route}`])
    );
    expect(chains.getRpcProxyArbitrumWsUrl("largeAccount")).toBe(`wss://rpc.gmx.io/42161/${routes[1]}`);
  });

  it("keeps Botanix, which rpc.gmx.io does not serve, on its public RPCs", async () => {
    const chains = await importChains(false);
    const publicUrls = chains.RPC_PROVIDERS[chains.BOTANIX];

    expect(publicUrls.length).toBeGreaterThan(0);
    expect(chains.FALLBACK_PROVIDERS[chains.BOTANIX]).toEqual(publicUrls);
    expect(chains.PRIVATE_RPC_PROVIDERS[chains.BOTANIX]).toEqual(publicUrls);
    expect(chains.EXPRESS_RPC_PROVIDERS[chains.BOTANIX]).toEqual(publicUrls);
  });
});
