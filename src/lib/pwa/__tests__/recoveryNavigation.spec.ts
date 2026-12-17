import { readFileSync } from "node:fs";
import { cwd } from "node:process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recoverFromNetwork, reloadPage } from "lib/pwa/recoveryNavigation";

const INDEX_HTML = readFileSync(`${cwd()}/index.html`, "utf8");
const REFETCH_SCRIPT = INDEX_HTML.match(/<script>\s*(\/\/ While a deploy rolls out[\s\S]*?)<\/script>/)?.[1] ?? "";
const BUTTON_HANDLER = INDEX_HTML.match(/<button type="button" onclick="([^"]+)">\s*Reload page/)?.[1] ?? "";

const IMPORTING_FILE = `${window.location.origin}/assets/bootstrap-AbCd1234.js`;
const BROKEN_FILES = ["react-vendor-AbCd1234.js", "bootstrap-AbCd1234.css", "web3-AbCd1234.js"].map(
  (file) => `${window.location.origin}/assets/${file}`
);
const NOT_FOUND = "404";

function getResponse(contentType: string) {
  return contentType === NOT_FOUND
    ? new Response("", { status: 404 })
    : new Response("", { headers: { "content-type": contentType } });
}

describe("reload after a failed asset", () => {
  let browserCache: Record<string, string>;
  let networkRequests: string[];
  let cacheAtReload: Record<string, string> | undefined;
  let isNetworkStalled: boolean;

  beforeEach(() => {
    browserCache = {
      [IMPORTING_FILE]: "application/javascript",
      [BROKEN_FILES[0]]: "text/html; charset=utf-8",
      [BROKEN_FILES[1]]: "text/html; charset=utf-8",
      [BROKEN_FILES[2]]: NOT_FOUND,
    };
    networkRequests = [];
    cacheAtReload = undefined;
    isNetworkStalled = false;

    const requested = [...Object.keys(browserCache), `${window.location.origin}/locale.js`];
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        observe = vi.fn();
        takeRecords() {
          return requested.map((name) => ({ name }));
        }
      }
    );
    vi.stubGlobal("fetch", async (url: string, { cache }: RequestInit) => {
      if (cache === "force-cache") {
        return getResponse(browserCache[url]);
      }
      networkRequests.push(url);
      if (isNetworkStalled) {
        return new Promise<Response>(() => undefined);
      }
      browserCache[url] = url.endsWith(".css") ? "text/css" : "application/javascript";
      return getResponse(browserCache[url]);
    });

    const recordReload = () => {
      cacheAtReload = { ...browserCache };
    };
    vi.spyOn(window.location, "reload").mockImplementation(recordReload);
    vi.spyOn(window.location, "replace").mockImplementation(recordReload);
    new Function(REFETCH_SCRIPT)();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.__refetchBrokenAssets = undefined;
  });

  it.each([
    ["the automatic recovery", () => void recoverFromNetwork("100")],
    ["the error boundary button", () => void reloadPage()],
    ["the button in index.html", () => new Function(BUTTON_HANDLER)()],
  ])("replaces only the broken cached files before %s reloads TRD-407", async (_, reload) => {
    reload();

    await vi.waitFor(() => expect(cacheAtReload).toBeDefined());
    expect(BROKEN_FILES.map((url) => cacheAtReload?.[url])).toEqual([
      "application/javascript",
      "text/css",
      "application/javascript",
    ]);
    expect(networkRequests).toEqual(BROKEN_FILES);
  });

  it("reloads after 5 seconds when the refetch stalls", async () => {
    vi.useFakeTimers();
    isNetworkStalled = true;

    void reloadPage();

    await vi.advanceTimersByTimeAsync(4_999);
    expect(cacheAtReload).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(cacheAtReload).toBeDefined();
  });
});
