import { readFileSync } from "node:fs";
import { cwd } from "node:process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getIsReloadingFromNetwork } from "lib/pwa/recoveryNavigation";
import { registerPreloadErrorRecovery } from "lib/pwa/registerPreloadErrorRecovery";

import ErrorBoundary from "components/Errors/ErrorBoundary";

const INDEX_HTML = readFileSync(`${cwd()}/index.html`, "utf8");
const REFETCH_SCRIPT = INDEX_HTML.match(/<script>\s*(\/\/ While a deploy rolls out[\s\S]*?)<\/script>/)?.[1] ?? "";
const BUTTON_HANDLER = INDEX_HTML.match(/<button type="button" onclick="([^"]+)">\s*Reload page/)?.[1] ?? "";

const HTML = { status: 200, type: "text/html; charset=utf-8" };
const JS = { status: 200, type: "application/javascript" };
const CSS = { status: 200, type: "text/css" };

const ASSETS = `${window.location.origin}/assets`;
const HEALTHY_FILE = `${ASSETS}/bootstrap-AbCd1234.js`;
const FRESH_FILES = {
  [`${ASSETS}/react-vendor-AbCd1234.js`]: JS,
  [`${ASSETS}/bootstrap-AbCd1234.css`]: CSS,
  [`${ASSETS}/web3-AbCd1234.js`]: JS,
};
const [BROKEN_JS, BROKEN_CSS, NOT_FOUND_JS] = Object.keys(FRESH_FILES);

describe("reload after a failed asset", () => {
  let browserCache: Record<string, typeof HTML>;
  let networkRequests: string[];
  let cacheAtReload: typeof browserCache | undefined;
  let answerFromNetwork: (url: string) => Promise<typeof HTML>;
  let unregister: () => void;

  beforeEach(() => {
    browserCache = {
      [HEALTHY_FILE]: JS,
      [BROKEN_JS]: HTML,
      [BROKEN_CSS]: HTML,
      [NOT_FOUND_JS]: { status: 404, type: "text/plain" },
    };
    networkRequests = [];
    cacheAtReload = undefined;
    answerFromNetwork = async (url) => FRESH_FILES[url];

    vi.stubGlobal(
      "PerformanceObserver",
      class {
        constructor(callback: (list: { getEntries: () => { name: string }[] }) => void) {
          const names = [HEALTHY_FILE, BROKEN_JS, BROKEN_CSS, `${window.location.origin}/locale.js`];
          callback({ getEntries: () => names.map((name) => ({ name })) });
        }
        observe = vi.fn();
        takeRecords = () => [{ name: NOT_FOUND_JS }];
      }
    );
    vi.stubGlobal("fetch", async (url: string, { cache }: RequestInit) => {
      if (cache === "reload") {
        networkRequests.push(url);
        browserCache[url] = await answerFromNetwork(url);
      }
      const { status, type } = browserCache[url];
      return new Response("", { status, headers: { "content-type": type } });
    });

    const recordReload = () => {
      cacheAtReload = { ...browserCache };
    };
    vi.spyOn(window.location, "reload").mockImplementation(recordReload);
    vi.spyOn(window.location, "replace").mockImplementation(recordReload);
    new Function(REFETCH_SCRIPT)();
    unregister = registerPreloadErrorRecovery({ isOnline: () => true });
  });

  afterEach(() => {
    unregister();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.sessionStorage.clear();
    window.__refetchBrokenAssets = undefined;
  });

  const pressErrorBoundaryButton = () => new ErrorBoundary({ id: "page", children: null }).handleReload();

  it.each([
    ["the error boundary button", pressErrorBoundaryButton],
    ["the button in index.html", () => new Function(BUTTON_HANDLER)()],
    [
      "the automatic recovery",
      () => {
        window.dispatchEvent(Object.assign(new Event("vite:preloadError"), { payload: new Error("failed") }));
        // Keeps the error screen hidden while the files are refetched
        expect(getIsReloadingFromNetwork()).toBe(true);
      },
    ],
  ])("replaces only the broken cached files before %s reloads TRD-407", async (_, reload) => {
    reload();
    expect(cacheAtReload).toBeUndefined();

    await vi.waitFor(() => expect(cacheAtReload).toEqual({ [HEALTHY_FILE]: JS, ...FRESH_FILES }));
    expect(networkRequests).toEqual(Object.keys(FRESH_FILES));
  });

  it.each([
    ["stalls", 5_000, () => new Promise<never>(() => undefined)],
    ["fails", 0, () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("still reloads when the refetch %s", async (_, delay, answer) => {
    vi.useFakeTimers();
    answerFromNetwork = answer;

    pressErrorBoundaryButton();

    await vi.advanceTimersByTimeAsync(Math.max(0, delay - 1));
    expect(Boolean(cacheAtReload)).toBe(delay === 0);
    await vi.advanceTimersByTimeAsync(1);
    expect(cacheAtReload).toBeDefined();
  });
});
