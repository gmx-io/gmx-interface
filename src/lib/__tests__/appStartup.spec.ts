import Bowser from "bowser";
import { readFileSync } from "node:fs";
import { cwd } from "node:process";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AB_FLAG_STORAGE_KEY,
  PRODUCTION_PREVIEW_KEY,
  SELECTED_NETWORK_LOCAL_STORAGE_KEY,
  SELECTED_SETTLEMENT_CHAIN_ID_KEY,
  SELECTED_SOLANA_NETWORK_LOCAL_STORAGE_KEY,
} from "config/localStorage";
import { normalizeMessage } from "lib/metrics/errorReportFields";
import { REPORT_URL_PARAMS } from "lib/metrics/reportTextRules";
import { scrubPersonalData } from "lib/metrics/scrubPersonalData";
import { SESSION_ID_KEY } from "lib/userAnalytics/sessionId";
import {
  ARBITRUM,
  AVALANCHE,
  CONTRACTS_CHAIN_IDS_DEV,
  SOLANA_NETWORK_ID,
  SOURCE_BASE_MAINNET,
} from "sdk/configs/chains";
import { getOracleKeeperFallbackUrls, getOracleKeeperUrl } from "sdk/configs/oracleKeeper";

const WALLET = "0x9f3A2b6C4D5e6F708192A3b4C5d6E7f8091a2B3c";
const OTHER_WALLET = "0X1111111111111111111111111111111111111abc";
const SOLANA_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const CALLDATA = `0xa9059cbb${"0".repeat(24)}${WALLET.slice(2)}${"0".repeat(63)}1`;
const [KEEPER, ...FALLBACK_KEEPERS] = [getOracleKeeperUrl(ARBITRUM), ...getOracleKeeperFallbackUrls(ARBITRUM)].map(
  (host) => `${host}/report/ui/batch_report`
);
const HTML = readFileSync(`${cwd()}/index.html`, "utf8");
const AB_SCRIPT = HTML.match(/<script>\s*(window\.__getStartupAbFlags[\s\S]*?)<\/script>/)?.[1] ?? "";
const PREFETCH_SCRIPT = HTML.match(/<script>\s*(\/\/ Warms ui-flags[\s\S]*?)<\/script>/)?.[1] ?? "";
const REPORTER_SCRIPT =
  AB_SCRIPT + (HTML.match(/<script>\s*(\/\/ Reports a failed start[\s\S]*?)<\/script>/)?.[1] ?? "");
const NO_WALLET = new RegExp(
  `${WALLET.slice(2, 10)}|${OTHER_WALLET.slice(-12)}|${SOLANA_WALLET.slice(1, 7)}|secret`,
  "i"
);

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
async function startNextLoad(networkId?: number) {
  vi.resetModules();
  const { metrics } = await import("lib/metrics");
  Object.assign(metrics.globalMetricData, { networkId });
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
  // As the page leaves it until the app renders
  window.__appErrorsBeforeStart = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.history.pushState({}, "", "/");
});

describe("app load failure report", () => {
  it.each([
    ["answers 200", [new Response(null, { status: 200 })], [KEEPER], 0],
    ["answers 500", [500, 500, 500].map((status) => new Response(null, { status })), [KEEPER, ...FALLBACK_KEEPERS], 1],
    ["refuses with 400", [new Response(null, { status: 400 })], [KEEPER], 1],
    ["limits the rate", [429, 200].map((status) => new Response(null, { status })), [KEEPER, FALLBACK_KEEPERS[0]], 0],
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
    ["a thrown string", `Invalid calldata ${CALLDATA}`, "unknown"],
    ["a thrown object", { code: -1, message: "Something odd happened" }, "unknown"],
    // Metrics cuts a message at 500 characters
    ["a long message", new Error(Array.from({ length: 200 }, (_, i) => i + 1000).join(" ")), "unknown"],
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

  it.each<[string, string, import("config/ab").AbFlag[], number]>([
    ["release.gmx-interface.pages.dev", "Solana", ["abSdk3", "solanaNetwork", "abWebsocket"], 0],
    ["release.gmx-interface.pages.dev", "EVM", ["abSdk3", "solanaNetwork", "abWebsocket"], 2],
    ["release.gmx-interface.pages.dev", "manual", ["abWebsocket", "useTestApi"], 2],
    ["release.gmx-interface.pages.dev", "manual", ["abSdk3", "abWebsocket", "useTestApi"], 2],
    ["release.gmx-interface.pages.dev", "production-preview", [], 0],
    ["8f7f52ef.gmx-interface.pages.dev", "Solana", [], 2],
    ["release-139-1.gmx-interface.pages.dev", "Solana", [], 2],
    ["app.gmx.io", "Solana", [], 0],
    ["gmxapp.io", "Solana", [], 0],
    ["gmxalt.io", "Solana", [], 0],
  ])("%s %s enabled=%j TRD-385", async (host, mode, enabled, requests) => {
    vi.stubGlobal("location", new URL(`https://${host}`));
    if (mode !== "EVM") localStorage.setItem("SELECTED_SOLANA_NETWORK", "true");
    if (mode === "production-preview") localStorage.setItem(PRODUCTION_PREVIEW_KEY, "1");
    if (mode === "manual") {
      const ab = await import("config/ab");
      if (!enabled.includes("abSdk3")) ab.setAbFlagEnabled("abSdk3", false);
      ab.setAbFlagEnabled("solanaNetwork", false);
      ab.setAbFlagEnabled("useTestApi", true);
      vi.resetModules();
    }
    fetchMock.mockImplementation(async () => new Response("{}"));
    // The prefetch calls the shared helpers while the page is parsed
    expect(HTML.indexOf(AB_SCRIPT)).toBeLessThan(HTML.indexOf(PREFETCH_SCRIPT));
    new Function(PREFETCH_SCRIPT)();
    expect(fetchMock).toHaveBeenCalledTimes(requests);
    delete window.__uiFlagsPrefetch;
    fetchMock.mockClear();
    const { AB_FLAG_NAMES, getAbFlags, getIsFlagEnabled } = await import("config/ab");
    const flags = Object.fromEntries(AB_FLAG_NAMES.map((flag) => [flag, enabled.includes(flag)]));
    expect(getIsFlagEnabled("abSdk3")).toBe(flags.abSdk3);
    expect(getAbFlags()).toEqual(flags);
    if (mode !== "manual") expect(localStorage.getItem(AB_FLAG_STORAGE_KEY)).not.toContain("true");
    (await import("lib/appStartup")).showAppLoadError(createError("Failed to start"));
    await flush();
    const [{ isDev, customFields }] = getSent();
    expect(isDev).toBe((await import("config/env")).isDevelopment());
    expect(customFields.abFlags).toEqual(flags);
    // Without Solana the EVM flags are requested
    expect(customFields.networkId).toBe(requests ? undefined : SOLANA_NETWORK_ID);
  });

  it("sends masked addresses, the app's context and no user agent", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    localStorage.setItem(PRODUCTION_PREVIEW_KEY, "1");
    localStorage.setItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY, "8453");
    localStorage.setItem(AB_FLAG_STORAGE_KEY, JSON.stringify({ abSdk3: { enabled: true } }));
    localStorage.setItem(SESSION_ID_KEY, "session-1");
    window.history.pushState({}, "", `${window.location.pathname}?secret=1&network=base#secret=2`);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    );
    const { showAppLoadError } = await import("lib/appStartup");

    // Unmasked, the stack would be cut at 300 characters 6 hex digits into the wallet
    showAppLoadError(
      createError(
        `Bad call ${CALLDATA} ${"x".repeat(133)}${WALLET} packed ${WALLET}${"0".repeat(31)}1`,
        `https://app.gmx.io/trade?secret=1 ${SOLANA_WALLET}`
      )
    );
    await flush();
    const [payload] = getSent();

    expect(payload).toMatchObject({
      isDev: false,
      url: "http://localhost:3000/traders/<address><address>?network=base",
      version: "%VITE_APP_VERSION%",
    });
    expect(payload.customFields).toMatchObject({
      errorSource: "app.startup",
      reportId: expect.any(String),
      sessionId: "session-1",
      errorName: "TypeError",
      errorMessage: expect.stringContaining("Bad call 0xa9059cbb<data>"),
      errorGroup: `TypeError: Bad call <hex> ${"x".repeat(24)}`,
      errorStackGroup: expect.stringContaining("x<hex> packed <hex>\n"),
      page: "/traders/<address><address>",
      networkId: ARBITRUM,
      selectedNetworkId: 8453,
      abFlags: { abSdk3: true },
      browserName: "Chrome",
      browserVersion: "131.0.0.0",
      platform: "desktop",
    });
    expect(payload.customFields).not.toHaveProperty("userAgent");
    expect(JSON.stringify(payload)).not.toMatch(NO_WALLET);
  });

  it("scrubs text and keeps URL parameters like the app does", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    const allowed = REPORT_URL_PARAMS.map((name) => `${name}=1`).join("&");
    expect(REPORTER_SCRIPT).toContain(`"${REPORT_URL_PARAMS.join(",")}"`);
    window.history.pushState({}, "", `/trade?${allowed}&secret=1`);
    const texts = [
      `at a (https://a.io/x?${allowed}&secret=1#secret=2:1:2)`,
      `"/trade?from=https://b.io/?secret=1&to=USDC#/pools/list" ?secret=1&mode=2 a&&b=1 https%3A%2F%2Fa.io%3Fsecret%3D1%26mode%3D2 \\u0026secret=1`,
      `%22${SOLANA_WALLET}%22 ${"5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnb".repeat(2).slice(0, 87)}`,
      `/x?from=https%253A%252F%252Fb.io%253Fsecret%253D1 …?from=b%3Fsecret=1 https%253A%252F%252Fa.io%253Fsecret%253D1 /a#x1 /b#/x`,
      `%2522${SOLANA_WALLET} \\u0022${SOLANA_WALLET} /a\\\\u0023x /trade\\u003fmode=1\\u0026secret\\u003d1 (/x?mode=1${")".repeat(12)}`,
      `index-CdswNOrY.js 5bd436f97e61f01bdc6ac724ef813dd4dbbe0adb ${WALLET}`,
    ];

    for (const text of texts) {
      fetchMock.mockClear();
      await window.__reportAppLoadError?.({
        source: "x",
        name: "Error",
        message: text,
        reportId: "1",
        kind: "app",
        fingerprint: "x",
      });
      expect(getSent()[0].customFields.errorMessage).toBe(scrubPersonalData(text));
    }
    expect(new URL(getSent()[0].url).search).toBe(`?${allowed}`);
  });

  it.each<[string, Record<string, string | number | boolean>, number | undefined]>([
    ["no saved network", {}, undefined],
    ...CONTRACTS_CHAIN_IDS_DEV.map(
      (id) => [`chain ${id}`, { [SELECTED_NETWORK_LOCAL_STORAGE_KEY]: id }, id] satisfies [string, object, number]
    ),
    [
      "a source chain",
      { [SELECTED_NETWORK_LOCAL_STORAGE_KEY]: SOURCE_BASE_MAINNET, [SELECTED_SETTLEMENT_CHAIN_ID_KEY]: AVALANCHE },
      AVALANCHE,
    ],
    [
      "Solana",
      {
        [SELECTED_SOLANA_NETWORK_LOCAL_STORAGE_KEY]: true,
        [AB_FLAG_STORAGE_KEY]: '{"solanaNetwork":{"enabled":true}}',
      },
      SOLANA_NETWORK_ID,
    ],
    [
      "Solana that is turned off",
      { [SELECTED_SOLANA_NETWORK_LOCAL_STORAGE_KEY]: true, [SELECTED_NETWORK_LOCAL_STORAGE_KEY]: ARBITRUM },
      ARBITRUM,
    ],
  ])("names the last network in direct and replayed startup reports: %s", async (_, stored, networkId) => {
    fetchMock.mockResolvedValue(new Response(null, { status: 503 }));
    Object.entries(stored).forEach(([key, value]) => localStorage.setItem(key, String(value)));
    const { showAppLoadError } = await import("lib/appStartup");

    showAppLoadError(createError("Load failed"));
    await flush();

    expect(getSent()[0].customFields.networkId).toBe(networkId);
    // The next load may be on another network
    expect((await startNextLoad(SOLANA_NETWORK_ID))[0].networkId).toBe(networkId ?? SOLANA_NETWORK_ID);
    const { metrics } = await import("lib/metrics");
    const sent = metrics.fillMissedGlobalProps(metrics.queue[0]).payload.customFields;
    expect(sent?.networkId).toBe(networkId ?? SOLANA_NETWORK_ID);
  });

  it.each([
    [
      "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86",
      "Microsoft Edge",
      "desktop",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
      "Samsung Internet for Android",
      "mobile",
    ],
    ["Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", "Chrome", "tablet"],
    [
      "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1",
      "Safari",
      "tablet",
    ],
  ])("names the browser of %s as the app's parser does", async (userAgent, browserName, platform) => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    const { showAppLoadError } = await import("lib/appStartup");

    showAppLoadError(createError("Load failed"));
    await flush();

    const parsed = Bowser.parse(userAgent);
    expect([parsed.browser.name, parsed.platform.type]).toEqual([browserName, platform]);
    expect(getSent()[0].customFields).toMatchObject({
      browserName,
      browserVersion: parsed.browser.version,
      platform,
    });
  });

  it("sends the report when cookies and site storage are blocked", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    for (const storage of ["localStorage", "sessionStorage"] as const) {
      vi.spyOn(window, storage, "get").mockImplementation(() => {
        throw new DOMException("Storage denied", "SecurityError");
      });
    }
    const { showAppLoadError } = await import("lib/appStartup");

    showAppLoadError(createError("null is not an object (evaluating 'localStorage.getItem')"));
    await flush();

    expect(getSent()).toHaveLength(1);
  });

  // Metrics starts in an effect that runs after the first render's crash
  it.each([
    ["app", false, 1, 0],
    ["page", false, 0, 1],
    ["block", false, 0, 1],
    ["app", true, 0, 1],
  ] as const)(
    "sends a %s boundary crash with metrics started: %s directly %i and through metrics %i time(s)",
    async (variant, isMetricsStarted, directReports, metricsReports) => {
      fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { metrics } = await import("lib/metrics");
      const { default: ErrorBoundary } = await import("components/Errors/ErrorBoundary");
      if (isMetricsStarted) {
        (await import("lib/metrics/startupErrors")).setStartupErrorReporter(metrics.pushError);
      }
      const queued = metrics.queue.length;

      new ErrorBoundary({ id: "Page", variant, children: null }).componentDidCatch(createError(`${variant} crashed`), {
        componentStack: "",
      });
      await flush();

      expect(getSent().map(({ customFields }) => customFields.errorSource)).toEqual(
        directReports ? ["ErrorBoundary.Page"] : []
      );
      expect(metrics.queue.length - queued).toBe(metricsReports);
    }
  );

  it("sends errors from before the start directly when the app boundary crashed before metrics started", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    window.__appErrorsBeforeStart = [createError("Ue is not defined")];
    const { completeAppStartup } = await import("lib/appStartup");

    completeAppStartup();
    await flush();

    expect(getSent().map(({ customFields }) => customFields.errorSource)).toEqual(["globalError"]);
  });

  it("fingerprints what the page sends by itself like the app does", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    const ownScript = `${window.location.origin}/assets/index-AbCd1234.js`;
    // Each page sends at most 3 reports, so every message gets a page of its own
    const getPageFields = (error: Error) => {
      const listeners: Record<string, (event: Event) => void> = {};
      const page = {
        addEventListener: (type: string, listener: (event: Event) => void) => {
          listeners[type] = listener;
        },
        localStorage,
        sessionStorage,
      };
      new Function("window", REPORTER_SCRIPT)(page);
      fetchMock.mockClear();
      listeners.error(new ErrorEvent("error", { message: error.message, filename: ownScript, error }));
      listeners.pagehide(new Event("pagehide"));
      return getSent()[0].customFields;
    };
    const getPageFingerprint = (message: string) => getPageFields(createError(message, ownScript)).errorFingerprint;
    const messages = [
      "i.initialize is not a function",
      "n.initialize is not a function",
      "Cannot access 'JXt' before initialization",
      "Can't find variable: Ue",
      "Unable to preload /assets/bootstrap-LEdHmadw.css from https://app.gmx.io/x",
      `Bad value 0x123456789 at 0x7489ec23 for ${WALLET}: Minified React error #185, 1250 < 3000`,
      "Map.get is not a function\n  and  t is undefined",
      `build 5bd436f97e61f01bdc6ac724ef813dd4dbbe0adb ${"x".repeat(300)}`,
      `Bad owner ${SOLANA_WALLET} at https://app.gmx.io/trade?network=base`,
    ];

    for (const message of messages) {
      expect(getPageFingerprint(message)).toBe(`app.beforeStart:${normalizeMessage(`TypeError: ${message}`)}`);
    }
    expect(getPageFingerprint(messages[0])).toBe(getPageFingerprint(messages[1]));
    expect(getPageFields(createError("e is undefined", ownScript)).errorKind).toBe("app");
    // A library in our files
    expect(getPageFields(new Error("Session expired")).errorKind).toBe("unknown");
    // The page's fingerprint is readable text
    expect(getPageFingerprint("Failed to open /trade?secret=a")).toBe(
      "app.beforeStart:TypeError: Failed to open /trade"
    );
  });

  it("reports what happens before the app starts from the page, or hands it to the app once it renders", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(new Response(null, { status: 503 }));
    localStorage.setItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY, String(ARBITRUM));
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
    expect(window.__appErrorsBeforeStart).toBeUndefined();

    expect(handedToApp.mock.calls.map(([error, source]) => [error.message, source])).toEqual([
      ["Ue is not defined", "globalError"],
    ]);

    // A load that never renders sends them itself: after 60 seconds, keeping a copy until a send succeeds
    window.__appErrorsBeforeStart = [];
    fail(ownScript, "Cannot read properties of undefined (reading 'marketsInfoData')");
    await vi.runAllTimersAsync();
    expect(window.__appErrorsBeforeStart).toBeUndefined();
    // The main script failing, also kept
    document.body.insertAdjacentHTML(
      "beforeend",
      '<main id="app-loading" hidden></main><script type="module"></script>'
    );
    document.querySelector("script[type=module]")?.dispatchEvent(new Event("error"));
    document.querySelector("script[type=module]")?.remove();
    document.getElementById("app-loading")?.remove();
    // Or when the page closes. It keeps 3 different errors and sends at most 3 reports per page
    window.__appErrorsBeforeStart = [];
    [
      `e is not defined ${WALLET}`,
      `e is not defined ${WALLET}`,
      "t is not defined",
      "r is not defined",
      "s is not defined",
    ].forEach((message) => fail(ownScript, message));
    expect(window.__appErrorsBeforeStart?.map((error) => (error instanceof Error ? error.message : error))).toEqual([
      `e is not defined ${WALLET}`,
      "t is not defined",
      "r is not defined",
    ]);
    window.dispatchEvent(new Event("pagehide"));
    await vi.runAllTimersAsync();

    const sent = getSent().filter(({ target }) => target === KEEPER);
    expect(sent.map(({ customFields }) => [customFields.errorSource, customFields.errorKind])).toEqual([
      ["app.beforeStart", "app"],
      ["app.scriptLoad", "network"],
      ["app.beforeStart", "app"],
    ]);
    // The report id is opaque, so the wallet in the message reaches no field
    expect(sent.map(({ customFields }) => customFields.reportId)).toEqual(
      Array(3).fill(expect.stringMatching(/^\d+-0\.\d+$/))
    );
    expect(JSON.stringify(sent)).not.toMatch(NO_WALLET);
    expect(sent[0].customFields).toMatchObject({
      errorName: "TypeError",
      errorStack: expect.stringContaining("index-AbCd1234.js"),
      errorFingerprint: "app.beforeStart:TypeError: Cannot read properties of undefined (reading 'marketsInfoData')",
    });
    // The next load sends the kept copies with the same kind, fingerprint and reportId, marked as replayed
    const replayed = await startNextLoad();
    expect(replayed).toEqual(
      sent.map(({ customFields }) =>
        expect.objectContaining({
          errorSource: customFields.errorSource,
          errorKind: customFields.errorKind,
          errorFingerprint: customFields.errorFingerprint,
          reportId: customFields.reportId,
          isReplayed: true,
          errorVersion: "%VITE_APP_VERSION%",
          errorTime: expect.any(Number),
          networkId: ARBITRUM,
        })
      )
    );
  });
});
