import { readFileSync } from "node:fs";
import { cwd } from "node:process";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getErrorReportFields } from "lib/metrics/errorReportFields";

const WALLET = "0x9f3A2b6C4D5e6F708192A3b4C5d6E7f8091a2B3c";
const OTHER_WALLET = "0X1111111111111111111111111111111111111abc";
const KEEPER = "https://arbitrum-api.gmxinfra.io/report/ui/batch_report";
const FALLBACK_KEEPERS = [
  "https://arbitrum-api-fallback.gmxinfra.io/report/ui/batch_report",
  "https://arbitrum-api-fallback.gmxinfra2.io/report/ui/batch_report",
];
const REPORTER_SCRIPT =
  readFileSync(`${cwd()}/index.html`, "utf8").match(
    /<script>\s*(\/\/ Reports an app that failed to start[\s\S]*?)<\/script>/
  )?.[1] ?? "";

const fetchMock = vi.fn();

function createChunkError() {
  const error = new TypeError(
    `Failed to fetch dynamically imported module: https://app.gmx.io/assets/bootstrap-AbCd1234.js ${WALLET}${OTHER_WALLET}`
  );
  error.stack = `TypeError: ${error.message}\n    at https://app.gmx.io/assets/index-AbCd1234.js:1:2`;
  return error;
}

function getSentPayloads() {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).items[0].payload);
}

async function getNextLoadReports() {
  vi.resetModules();
  const { setStartupErrorReporter } = await import("lib/metrics/startupErrors");
  const report = vi.fn();
  setStartupErrorReporter(report);
  return report;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeAll(() => {
  // As the page runs it, before any app code
  new Function(REPORTER_SCRIPT)();
});

beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.history.pushState({}, "", `/traders/${WALLET}${OTHER_WALLET}`);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("lib/pwa/recoveryNavigation");
  vi.restoreAllMocks();
  window.history.pushState({}, "", "/");
});

describe("app load failure report", () => {
  it.each([
    [200, [KEEPER], 0],
    [503, [KEEPER, ...FALLBACK_KEEPERS], 1],
    [400, [KEEPER], 1],
  ])("answered %i, is sent to %j and replayed %i time(s) on the next load", async (status, urls, replays) => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(null, { status })));
    const { showAppLoadError } = await import("./appStartup");

    showAppLoadError(createChunkError());
    await flush();
    const report = await getNextLoadReports();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(urls);
    expect(report).toHaveBeenCalledTimes(replays);
    if (replays) {
      const [replayed] = report.mock.calls[0];
      expect(
        getErrorReportFields("error", {
          errorSource: "app.startup",
          errorName: replayed.name,
          errorMessage: replayed.message,
        }).errorFingerprint
      ).toBe(getSentPayloads()[0].customFields.errorFingerprint);
    }
  });

  it("sends the app's kind, fingerprint and stack with every address masked", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    localStorage.setItem("production-preview", "1");
    const { showAppLoadError } = await import("./appStartup");

    showAppLoadError(createChunkError());
    await flush();
    const [payload] = getSentPayloads();

    expect(payload).toMatchObject({ isDev: false, url: "http://localhost:3000/traders/<address><address>" });
    expect(payload.customFields).toMatchObject({
      errorSource: "app.startup",
      errorName: "TypeError",
      errorKind: "network",
      errorGroup: "TypeError: Failed to fetch dynamically imported mo",
      page: "/traders/<address><address>",
      errorStack: expect.stringContaining("bootstrap-AbCd1234.js <address><address>"),
      errorStackGroup: expect.stringContaining("module: https://app.gmx.io <hex><hex>"),
    });
    expect(JSON.stringify(payload)).not.toMatch(new RegExp(`${WALLET.slice(2, 10)}|${OTHER_WALLET.slice(-12)}`, "i"));
  });

  it.each([
    ["metrics already runs", false, 1],
    ["a recovery reload is leaving the page", true, 0],
  ])("queues the error without a direct report when %s", async (_, isReloading, sentByMetrics) => {
    vi.doMock("lib/pwa/recoveryNavigation", () => ({ getIsReloadingFromNetwork: () => isReloading }));
    const { setStartupErrorReporter } = await import("lib/metrics/startupErrors");
    const pushError = vi.fn();
    if (!isReloading) {
      setStartupErrorReporter(pushError);
    }
    const { showAppLoadError } = await import("./appStartup");

    showAppLoadError(createChunkError());
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(pushError).toHaveBeenCalledTimes(sentByMetrics);
    expect(await getNextLoadReports()).toHaveBeenCalledTimes(1 - sentByMetrics);
  });

  it("queues the error when the page has no direct reporter", async () => {
    const reporter = window.__reportAppLoadError;
    window.__reportAppLoadError = undefined;
    const { showAppLoadError } = await import("./appStartup");

    showAppLoadError(createChunkError());
    await flush();
    window.__reportAppLoadError = reporter;

    expect(await getNextLoadReports()).toHaveBeenCalledTimes(1);
  });

  it("reports a failed main script and our script throwing before the app starts", () => {
    const report = vi.spyOn(window, "__reportAppLoadError").mockResolvedValue(true);
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div id="app-splash"></div><main id="app-loading" hidden></main><script type="module"></script>'
    );
    const fail = (filename: string) =>
      window.dispatchEvent(
        new ErrorEvent("error", { message: "Uncaught TypeError", filename, error: new TypeError() })
      );

    fail("chrome-extension://abc/inpage.js");
    fail(`${window.location.origin}/assets/index-AbCd1234.js`);
    // Removes the splash, so the app counts as failed and later errors are left to it
    document.querySelector("script[type=module]")?.dispatchEvent(new Event("error"));
    fail(`${window.location.origin}/assets/index-AbCd1234.js`);
    document.querySelector("script[type=module]")?.remove();
    document.getElementById("app-loading")?.remove();

    expect(report.mock.calls.map(([source]) => source)).toEqual(["app.beforeStart", "app.scriptLoad"]);
  });
});
