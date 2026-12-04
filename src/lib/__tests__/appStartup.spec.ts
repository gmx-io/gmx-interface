import { readFileSync } from "node:fs";
import { cwd } from "node:process";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "sdk/configs/chains";
import { getOracleKeeperFallbackUrls, getOracleKeeperUrl } from "sdk/configs/oracleKeeper";

const WALLET = "0x9f3A2b6C4D5e6F708192A3b4C5d6E7f8091a2B3c";
const OTHER_WALLET = "0X1111111111111111111111111111111111111abc";
const CALLDATA = `0xa9059cbb${"0".repeat(24)}${WALLET.slice(2)}${"0".repeat(63)}1`;
const [KEEPER, ...FALLBACK_KEEPERS] = [getOracleKeeperUrl(ARBITRUM), ...getOracleKeeperFallbackUrls(ARBITRUM)].map(
  (host) => `${host}/report/ui/batch_report`
);
const REPORTER_SCRIPT =
  readFileSync(`${cwd()}/index.html`, "utf8").match(
    /<script>\s*(\/\/ Reports a failed start[\s\S]*?)<\/script>/
  )?.[1] ?? "";
const NO_WALLET = new RegExp(`${WALLET.slice(2, 10)}|${OTHER_WALLET.slice(-12)}`, "i");

const fetchMock = vi.fn();

function createError(message: string, stackFrame = "https://app.gmx.io/assets/index-AbCd1234.js:1:2") {
  const error = new TypeError(message);
  error.stack = `TypeError: ${message}\n    at ${stackFrame}`;
  return error;
}

function getSent() {
  return fetchMock.mock.calls.map(([target, init]) => ({ target, ...JSON.parse(init.body).items[0].payload }));
}

function getKept() {
  return JSON.parse(sessionStorage.getItem("gmx-startup-errors") ?? "[]");
}

/** The next load in this tab: a fresh module state whose metrics starts and sends what was kept */
async function startNextLoad() {
  vi.resetModules();
  const { metrics } = await import("lib/metrics");
  const { setStartupErrorReporter } = await import("lib/metrics/startupErrors");
  setStartupErrorReporter(metrics.pushError);
  return metrics.queue.map((item) => item.payload.customFields ?? {});
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeAll(async () => {
  // As the page runs it, before any app code
  new Function(REPORTER_SCRIPT)();
  // Loads the metrics module graph once, so the tests that start metrics stay fast
  await import("lib/metrics");
}, 60_000);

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
  vi.useRealTimers();
  window.history.pushState({}, "", "/");
});

describe("app load failure report", () => {
  it.each([
    ["answers 200", [new Response(null, { status: 200 })], [KEEPER], 0],
    ["answers 500", [500, 500, 500].map((status) => new Response(null, { status })), [KEEPER, ...FALLBACK_KEEPERS], 1],
    ["refuses with 400", [new Response(null, { status: 400 })], [KEEPER], 1],
    [
      "is unreachable",
      [new TypeError("Failed to fetch"), new Response(null, { status: 200 })],
      [KEEPER, FALLBACK_KEEPERS[0]],
      0,
    ],
  ])("when the keeper %s, tries the right hosts and keeps the copy only if unsent", async (_, answers, urls, kept) => {
    answers.forEach((answer) =>
      answer instanceof Error ? fetchMock.mockRejectedValueOnce(answer) : fetchMock.mockResolvedValueOnce(answer)
    );
    const { showAppLoadError } = await import("lib/appStartup");

    showAppLoadError(createError("Failed to fetch dynamically imported module: https://app.gmx.io/assets/a-1.js"));
    // Kept before the send settles, so a reload mid-send can't lose it
    expect(getKept()).toHaveLength(1);
    await flush();

    expect(getSent().map(({ target }) => target)).toEqual(urls);
    expect(getKept()).toHaveLength(kept);
  });

  it.each([
    [
      "an error from an extension",
      createError(`Invalid calldata ${CALLDATA}`, "chrome-extension://abc/x.js:1:2"),
      "extension",
    ],
    ["a thrown string", `Invalid calldata ${CALLDATA}`, "app"],
  ])(
    "gives %s one kind and fingerprint, sent directly, replayed or sent by running metrics",
    async (_, error, kind) => {
      fetchMock.mockResolvedValue(new Response(null, { status: 503 }));
      const { showAppLoadError } = await import("lib/appStartup");

      showAppLoadError(error);
      await flush();
      const direct = getSent()[0].customFields;
      const [replayed] = await startNextLoad();
      // The same load, now with metrics running
      (await import("lib/appStartup")).showAppLoadError(error);
      const live = (await import("lib/metrics")).metrics.queue.at(-1)?.payload.customFields;

      expect(direct.errorKind).toBe(kind);
      for (const fields of [replayed, live]) {
        expect(fields).toMatchObject({ errorKind: direct.errorKind, errorFingerprint: direct.errorFingerprint });
      }
    }
  );

  it("sends masked addresses, the app's context and no user agent", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    localStorage.setItem("production-preview", "1");
    localStorage.setItem("SELECTED_NETWORK", "42161");
    localStorage.setItem("ab-flags", JSON.stringify({ abSdk3: { enabled: true } }));
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    );
    const { showAppLoadError } = await import("lib/appStartup");

    // Unmasked, the stack would be cut at 300 characters 6 hex digits into the wallet
    showAppLoadError(createError(`Bad call ${CALLDATA} ${"x".repeat(133)}${WALLET}`));
    await flush();
    const [payload] = getSent();

    expect(payload).toMatchObject({ isDev: false, url: "http://localhost:3000/traders/<address><address>" });
    expect(payload.customFields).toMatchObject({
      errorName: "TypeError",
      errorMessage: expect.stringContaining("Bad call 0xa9059cbb<data>"),
      errorStackGroup: expect.stringContaining("x<hex>\n"),
      page: "/traders/<address><address>",
      networkId: 42161,
      abFlags: { abSdk3: true },
      browserName: "Chrome",
      browserVersion: "131",
      platform: "desktop",
    });
    expect(payload.customFields).not.toHaveProperty("userAgent");
    expect(JSON.stringify(payload)).not.toMatch(NO_WALLET);
  });

  it("only keeps the error during a recovery reload, which leaves for a fresh load", async () => {
    vi.doMock("lib/pwa/recoveryNavigation", () => ({ getIsReloadingFromNetwork: () => true }));
    const { showAppLoadError } = await import("lib/appStartup");

    showAppLoadError(createError("Failed to fetch dynamically imported module"));
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(getKept()).toHaveLength(1);
  });

  // Metrics starts in an effect that runs after the first render's crash
  it.each([
    ["app", false, 1, 0],
    ["page", false, 0, 1],
    ["app", true, 0, 1],
  ] as const)(
    "sends a %s boundary crash with metrics started: %s directly %i and through metrics %i time(s)",
    async (variant, isMetricsStarted, directReports, metricsReports) => {
      fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { metrics } = await import("lib/metrics");
      const { default: ErrorBoundary } = await import("components/Errors/ErrorBoundary");
      Object.assign(metrics, { fetcher: isMetricsStarted ? {} : undefined });
      const queued = metrics.queue.length;

      new ErrorBoundary({ id: "Page", variant, children: null }).componentDidCatch(createError(`${variant} crashed`), {
        componentStack: "",
      });
      await flush();

      expect(getSent()).toHaveLength(directReports);
      expect(metrics.queue.length - queued).toBe(metricsReports);
    }
  );

  it("reports what happens before the app starts from the page, or hands it to the app once it renders", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValue(new Response(null, { status: 503 }));
    const fail = (filename: string, message = "Ue is not defined") =>
      window.dispatchEvent(new ErrorEvent("error", { message, filename, error: createError(message, filename) }));
    const ownScript = `${window.location.origin}/assets/index-AbCd1234.js`;

    // Injected and third-party scripts are not ours
    fail("chrome-extension://abc/inpage.js");
    fail(`${window.location.origin}/trade`);
    fail(`${window.location.origin}/charting_library/charting_library.standalone.js`);
    fail(ownScript);
    fail(ownScript);
    const { completeAppStartup } = await import("lib/appStartup");
    const handedToApp = vi.fn();
    (await import("lib/metrics/startupErrors")).setStartupErrorReporter(handedToApp);
    completeAppStartup();
    fail(ownScript, "after start");

    expect(handedToApp.mock.calls.map(([error, source]) => [error.message, source])).toEqual([
      ["Ue is not defined", "globalError"],
      ["Ue is not defined", "globalError"],
    ]);

    // A load that never renders sends them itself, once per message and at most 3
    window.__appErrorsBeforeStart = [];
    ["n is not defined", "n is not defined", "e is not defined", "t is not defined", "r is not defined"].forEach(
      (message) => fail(ownScript, message)
    );
    document.body.insertAdjacentHTML(
      "beforeend",
      '<main id="app-loading" hidden></main><script type="module"></script>'
    );
    document.querySelector("script[type=module]")?.dispatchEvent(new Event("error"));
    await vi.runAllTimersAsync();
    document.querySelector("script[type=module]")?.remove();
    document.getElementById("app-loading")?.remove();

    const sent = getSent().filter(({ target }) => target === KEEPER);
    expect(sent.map(({ customFields }) => [customFields.errorSource, customFields.errorKind])).toEqual([
      ["app.scriptLoad", "network"],
      ["app.beforeStart", "app"],
      ["app.beforeStart", "app"],
    ]);
    expect(sent[1].customFields).toMatchObject({
      errorName: "TypeError",
      errorStack: expect.stringContaining("index-AbCd1234.js"),
      errorFingerprint: "app.beforeStart:TypeError: n is not defined",
    });
    // The main script's report got a 200; the others got 503 and wait for the next load, which gives them the same
    // kind and fingerprint
    const replayed = await startNextLoad();
    expect(
      replayed.map(({ errorSource, errorKind, errorFingerprint }) => [errorSource, errorKind, errorFingerprint])
    ).toEqual(
      sent
        .slice(1)
        .map(({ customFields }) => [customFields.errorSource, customFields.errorKind, customFields.errorFingerprint])
    );
  });
});
