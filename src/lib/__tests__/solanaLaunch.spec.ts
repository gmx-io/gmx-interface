import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { startWallet, render, failure } = vi.hoisted(() => ({
  startWallet: vi.fn(),
  render: vi.fn(),
  failure: vi.fn(),
}));

vi.mock("lib/appStartup", () => ({ showAppLoadError: failure }));
vi.mock("lib/pwa/registerPreloadErrorRecovery", () => ({ registerPreloadErrorRecovery: vi.fn() }));
vi.mock("lib/polyfills", () => ({}));
vi.mock("lib/legacyHashUrlRedirect", () => ({}));
vi.mock("lib/monkeyPatching", () => ({}));
vi.mock("lib/solana/solanaWalletBootstrap", () => ({ startSolanaWallet: startWallet }));
vi.mock("lib/wallets/WalletProvider", () => ({ default: () => null }));
vi.mock("lib/i18n", () => ({ initializeI18n: vi.fn() }));
vi.mock("lib/pwa/getIsInstalledApp", () => ({ configureInstalledApp: vi.fn() }));
vi.mock("lib/pwa/getLaunchSource", () => ({ initializeLaunchSource: vi.fn() }));
vi.mock("lib/pwa/registerServiceWorker", () => ({ registerServiceWorker: vi.fn() }));
vi.mock("context/ThemeContext/ThemeContext", () => ({ ThemeProvider: () => null }));
vi.mock("components/Errors/StartupErrorBoundary", () => ({ default: () => null }));
vi.mock("../../reportWebVitals", () => ({ default: vi.fn() }));
vi.mock("../../App/App", () => ({ default: () => null }));
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render }) }));

const html = readFileSync("index.html", "utf8");
const startup = html.match(/<script>\s*(window\.__getStartupAbFlags[\s\S]*?)<\/script>/)![1];
const prefetch = html.match(/<script>\s*(\/\/ Warms ui-flags[\s\S]*?)<\/script>/)![1];

async function load(enabled: unknown, host = "app.gmx.io") {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal("location", new URL(`https://${host}/trade?chainId=solana`));
  const fetchMock = vi.fn(async (url: string) =>
    Response.json({
      isSolanaNetworkEnabled: { enabled: url.includes("arbitrum") ? enabled : true },
      solanaTrading: { enabled: !enabled },
    })
  );
  vi.stubGlobal("fetch", fetchMock);
  new Function(startup + prefetch)();
  await import("../../index");
  await vi.waitFor(() => expect(render).toHaveBeenCalledOnce(), { timeout: 10000 });
  expect(failure).not.toHaveBeenCalled();
  const { getIsSolanaNetworkSelected, setIsSolanaNetworkSelected } = await import("config/solanaNetwork");
  const { getChainIdFromSearchParam } = await import("lib/chains/chainIdSearchParam");
  expect(getChainIdFromSearchParam("solana")).toBe(startWallet.mock.calls.length ? "solana" : undefined);
  return { fetchMock, getIsSolanaNetworkSelected, setIsSolanaNetworkSelected };
}

describe("Solana launch through HTML and wallet startup", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete window.__uiFlagsPrefetch;
    localStorage.clear();
  });

  it.each([false, undefined, "true", 1])("ignores non-true keeper value %s and production A/B", async (enabled) => {
    localStorage.setItem("ab-flags", JSON.stringify({ solanaNetwork: { enabled: true } }));
    const { fetchMock } = await load(enabled);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(startWallet).not.toHaveBeenCalled();
  });

  it("boots without switching EVM, restores a selection, and preserves access after returning to EVM", async () => {
    localStorage.setItem("ab-flags", JSON.stringify({ solanaNetwork: { enabled: false, isOverride: true } }));
    const fresh = await load(true);
    expect(startWallet).toHaveBeenCalledOnce();
    expect(fresh.getIsSolanaNetworkSelected()).toBe(false);
    const { consumeUiFlagsPrefetch } = await import("lib/oracleKeeperFetcher/uiFlagsPrefetch");
    vi.spyOn(performance, "now").mockReturnValueOnce(100);
    await expect(consumeUiFlagsPrefetch("https://arbitrum-api.gmxinfra.io/ui-flags/v2")).resolves.toMatchObject({
      isSolanaNetworkEnabled: { enabled: true },
    });
    expect(window.__uiFlagsPrefetch?.arbitrum).toBeUndefined();
    const { getAbFlags, getIsSolanaNetworkEnabled } = await import("config/ab");
    expect(getAbFlags().solanaNetwork).toBe(false);
    expect(getIsSolanaNetworkEnabled()).toBe(true);
    expect((await import("config/solanaLaunch")).getSolanaLaunchStatus()).toBe("on");
    fresh.setIsSolanaNetworkSelected(true);
    const returning = await load(false);
    expect((await import("config/solanaLaunch")).getSolanaLaunchStatus()).toBe("session");
    expect(returning.fetchMock).not.toHaveBeenCalled();
    expect(returning.getIsSolanaNetworkSelected()).toBe(true);
    returning.setIsSolanaNetworkSelected(false);
    const evm = await load(false);
    expect(evm.getIsSolanaNetworkSelected()).toBe(false);
    expect(startWallet).toHaveBeenCalledOnce();
  });

  it.each([
    ["SOLANA_WALLET", { walletId: "mock" }],
    ["gmsol-pending-submissions", { mock: { signature: "mock" } }],
  ] as const)("retains %s recovery without selecting Solana", async (key, value) => {
    localStorage.setItem(key, JSON.stringify(value));
    expect((await load(false)).getIsSolanaNetworkSelected()).toBe(false);
    expect(startWallet).toHaveBeenCalledOnce();
    expect(localStorage.getItem(key)).toBe(JSON.stringify(value));
  });

  it("respects the release QA default and manual opt-out", async () => {
    await load(false, "release.gmx-interface.pages.dev");
    expect(startWallet).toHaveBeenCalledOnce();
    (await import("config/ab")).setAbFlagEnabled("solanaNetwork", false);
    await load(true, "release.gmx-interface.pages.dev");
    expect(startWallet).not.toHaveBeenCalled();
  });

  it("does not grant returning access just because a previous load saw launch enabled", async () => {
    await load(true);
    expect(startWallet).toHaveBeenCalledOnce();
    await load(false);
    expect(startWallet).not.toHaveBeenCalled();
  });

  it("treats a release production preview as production", async () => {
    localStorage.setItem("production-preview", "1");
    await load(false, "release.gmx-interface.pages.dev");
    expect(startWallet).not.toHaveBeenCalled();
    await load(true, "release.gmx-interface.pages.dev");
    expect(startWallet).toHaveBeenCalledOnce();
  });

  it("keeps discovery closed when the keeper rejects", async () => {
    vi.resetModules();
    vi.stubGlobal("location", new URL("https://app.gmx.io"));
    const launch = await import("config/solanaLaunch");
    window.__uiFlagsPrefetch = { arbitrum: Promise.reject(new Error("offline")) };
    await launch.initializeSolanaLaunch();
    expect(launch.getSolanaLaunchStatus()).toBe("missing");
    expect(launch.getSolanaLaunchAvailability()).toBe(false);
  });

  it("reports a failed start through the entry point", async () => {
    vi.resetModules();
    vi.clearAllMocks();
    const error = new Error("Failed to render");
    render.mockImplementationOnce(() => {
      throw error;
    });
    await import("../../index");
    await vi.waitFor(() => expect(failure).toHaveBeenCalledWith(error), { timeout: 10000 });
  });

  it("honors a Solana link when storage is blocked", async () => {
    const realStorage = window.localStorage;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("Storage blocked", "SecurityError");
      },
    });
    try {
      const { getIsSolanaNetworkSelected, setIsSolanaNetworkSelected } = await load(true);
      expect(startWallet).toHaveBeenCalledOnce();
      setIsSolanaNetworkSelected(true);
      expect(getIsSolanaNetworkSelected()).toBe(true);
    } finally {
      Object.defineProperty(window, "localStorage", { configurable: true, value: realStorage });
    }
  });

  it.each(["/trade?chainId=solana", "/#/trade?chainId=solana"])("honors slow Solana links %s", async (path) => {
    vi.resetModules();
    vi.stubGlobal("location", new URL(path, "https://app.gmx.io"));
    const launch = await import("config/solanaLaunch");
    vi.useFakeTimers();
    window.__uiFlagsPrefetch = {
      arbitrum: new Promise((resolve) =>
        setTimeout(() => resolve({ isSolanaNetworkEnabled: { enabled: true } }), 2500)
      ),
    };
    const ready = vi.fn();
    const pending = launch.initializeSolanaLaunch().then(ready);
    await vi.advanceTimersByTimeAsync(1500);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    expect(launch.getSolanaLaunchStatus()).toBe("on");
    expect(launch.getSolanaLaunchAvailability()).toBe(true);
  });

  it("starts EVM before a hung request and keeps wallet configuration fixed on late ON", async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubGlobal("location", new URL("https://app.gmx.io/trade"));
    let finish!: (value: unknown) => void;
    window.__uiFlagsPrefetch = {
      arbitrum: new Promise((resolve) => {
        finish = resolve;
      }),
    };
    await import("../../index");
    await vi.waitFor(() => expect(render).toHaveBeenCalledOnce(), { timeout: 10000 });
    const launch = await import("config/solanaLaunch");
    expect(launch.getSolanaLaunchStatus()).toBe("pending");
    const notify = vi.fn();
    const unsubscribe = launch.subscribeSolanaLaunch(notify);
    finish({ isSolanaNetworkEnabled: { enabled: true } });
    await Promise.resolve();
    expect(notify).toHaveBeenCalledOnce();
    expect(launch.getSolanaLaunchStatus()).toBe("late-on");
    expect(launch.getSolanaLaunchAvailability()).toBe(false);
    expect(startWallet).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it("bounds a hung deep link and reports late approval without changing the active network", async () => {
    vi.resetModules();
    vi.stubGlobal("location", new URL("https://app.gmx.io/trade?chainId=solana"));
    const launch = await import("config/solanaLaunch");
    vi.useFakeTimers();
    let finish!: (value: unknown) => void;
    window.__uiFlagsPrefetch = {
      arbitrum: new Promise((resolve) => {
        finish = resolve;
      }),
    };
    const pending = launch.initializeSolanaLaunch();
    await vi.advanceTimersByTimeAsync(5000);
    await pending;
    expect(launch.getSolanaLaunchStatus()).toBe("timeout");
    finish({ isSolanaNetworkEnabled: { enabled: true } });
    await Promise.resolve();
    expect(launch.getSolanaLaunchAvailability()).toBe(false);
  });
});
