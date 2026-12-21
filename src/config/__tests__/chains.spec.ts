import { afterEach, describe, expect, it, vi } from "vitest";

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
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("route Arbitrum and Avalanche through rpc.gmx.io by purpose", async () => {
    const chains = await importChains(false);

    expect(chains.FALLBACK_PROVIDERS[chains.ARBITRUM]).toEqual(["https://rpc.gmx.io/42161/fallback"]);
    expect(chains.PRIVATE_RPC_PROVIDERS[chains.ARBITRUM]).toEqual(["https://rpc.gmx.io/42161/largeAccount"]);
    expect(chains.EXPRESS_RPC_PROVIDERS[chains.ARBITRUM]).toEqual(["https://rpc.gmx.io/42161/express"]);
    expect(chains.FALLBACK_PROVIDERS[chains.AVALANCHE]).toEqual(["https://rpc.gmx.io/43114/fallback"]);
    expect(chains.PRIVATE_RPC_PROVIDERS[chains.AVALANCHE]).toEqual(["https://rpc.gmx.io/43114/largeAccount"]);
    expect(chains.EXPRESS_RPC_PROVIDERS[chains.AVALANCHE]).toEqual(["https://rpc.gmx.io/43114/express"]);
    expect(chains.getRpcProxyArbitrumWsUrl("largeAccount")).toBe("wss://rpc.gmx.io/42161/largeAccount");
  });

  it("use the dev route on development hosts", async () => {
    const chains = await importChains(true);

    expect(chains.FALLBACK_PROVIDERS[chains.ARBITRUM]).toEqual(["https://rpc.gmx.io/42161/dev"]);
    expect(chains.EXPRESS_RPC_PROVIDERS[chains.AVALANCHE]).toEqual(["https://rpc.gmx.io/43114/dev"]);
    expect(chains.getRpcProxyArbitrumWsUrl("fallback")).toBe("wss://rpc.gmx.io/42161/dev");
  });

  it("keep Botanix on its public RPCs", async () => {
    const chains = await importChains(false);
    const publicUrls = chains.RPC_PROVIDERS[chains.BOTANIX];

    expect(publicUrls.length).toBeGreaterThan(0);
    expect(chains.FALLBACK_PROVIDERS[chains.BOTANIX]).toEqual(publicUrls);
    expect(chains.PRIVATE_RPC_PROVIDERS[chains.BOTANIX]).toEqual(publicUrls);
    expect(chains.EXPRESS_RPC_PROVIDERS[chains.BOTANIX]).toEqual(publicUrls);
  });

  it("keep env RPC urls ahead of the proxy", async () => {
    vi.stubEnv("VITE_APP_ARBITRUM_RPC_URLS", JSON.stringify(["https://custom.example/arbitrum"]));
    const chains = await importChains(false);

    expect(chains.FALLBACK_PROVIDERS[chains.ARBITRUM]).toEqual(["https://custom.example/arbitrum"]);
  });
});
