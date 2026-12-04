import { describe, expect, it } from "vitest";

import { getErrorReportFields } from "../errorReportFields";

const WALLET = "0x9f3A2b6C4D5e6F708192A3b4C5d6E7f8091a2B3c";
// Only the rule a row names classifies it: the message matches no other rule
const NEUTRAL = { errorName: "Error", errorMessage: "Unknown error" };
const TYPE_ERROR = { errorName: "TypeError" };
const MULTICALL = "Multicall request failed: useX";

describe("getErrorReportFields", () => {
  it.each([
    ["error", { isUserError: true, errorMessage: "ethers-user-denied: User rejected the request." }, "user"],
    ["increasePosition.rejected", { errorMessage: "User denied transaction signature" }, "user"],
    ["error", { errorSource: "connectModal.connectOrCreateWallet", errorMessage: "exited_auth_flow" }, "user"],
    ["support.debugLog", NEUTRAL, "user"],
    ["error", { ...NEUTRAL, contractError: "InsufficientMultichainBalance" }, "user"],
    ["limitOrder.failed", { errorContext: "execution", reason: "USER_INITIATED_CANCEL" }, "user"],
    [
      "error",
      { ...TYPE_ERROR, errorMessage: "Failed to fetch", errorStack: "at chrome-extension://a/x.js:1:2" },
      "extension",
    ],
    ["error", { ...NEUTRAL, errorStack: "@moz-extension://abc/inpage.js:1:1" }, "extension"],
    ["error", { ...NEUTRAL, errorSource: "connectModal.connectWallet" }, "wallet"],
    ["error", { ...NEUTRAL, errorName: "SwitchChainError" }, "wallet"],
    [
      "error",
      { ...TYPE_ERROR, errorMessage: "s.on is not a function", errorStack: "at Y9.setWalletProvider (a.js:1:2)" },
      "wallet",
    ],
    [
      "error",
      { ...TYPE_ERROR, errorMessage: "Cannot read properties of undefined (reading 'setDefaultChain')" },
      "wallet",
    ],
    ["tokenPermit", { outcome: "fallback", reason: "failed" }, "wallet"],
    ["error", { errorMessage: `${MULTICALL} executeMulticall timeout` }, "rpc"],
    ["error", { errorMessage: "Your app has exceeded its compute units per second capacity." }, "rpc"],
    ["multicall.error", NEUTRAL, "rpc"],
    ["viemWsClient.error", NEUTRAL, "rpc"],
    ["error", { ...NEUTRAL, txErrorType: "RPC_ERROR" }, "rpc"],
    ["error", { errorName: "HttpRequestError", errorMessage: "Details: Failed to fetch" }, "rpc"],
    ["error", { ...NEUTRAL, errorMessage: `${MULTICALL} Unknown error` }, "rpc"],
    ["increasePosition.failed", { errorContext: "simulation", errorMessage: "server response 503" }, "rpc"],
    ["error", { ...TYPE_ERROR, errorMessage: "Load failed" }, "network"],
    ["error", { errorName: "AbortError", errorMessage: "Unknown error" }, "network"],
    ["error", { errorName: "Error", errorMessage: "Request timed out" }, "network"],
    ["accountInfo.timeout", NEUTRAL, "network"],
    ["candlesDisplay.failed", {}, "network"],
    ["error", { errorName: "Error", errorMessage: "execution reverted" }, "contract"],
    ["increasePosition.failed", { contractError: "LiquidatablePosition", errorMessage: "min collateral" }, "contract"],
    ["limitOrder.failed", { ...NEUTRAL, txErrorType: "SLIPPAGE" }, "contract"],
    ["limitOrder.failed", { errorContext: "execution", reason: "OrderNotFulfillableAtAcceptablePrice" }, "contract"],
    ["error", {}, "app"],
    ["error", { errorSource: "globalError", errorMessage: "Minified React error #185" }, "app"],
    ["marketsInfoLoad.failed", { ...TYPE_ERROR, errorMessage: "AbortSignal.timeout is not a function" }, "app"],
    ["multicall.timeout", { metricType: "workerTimeout", errorMessage: "Worker did not respond in time." }, "app"],
    ["error", { ...TYPE_ERROR, errorMessage: "x.revert is not a function" }, "app"],
    ["increasePosition.failed", { errorContext: "simulation" }, "app"],
    ["error", { errorName: "Error", errorMessage: `${MULTICALL} Multicall request is empty` }, "app"],
    ["error", { ...NEUTRAL, errorSource: "multicall.request", errorMessage: `${MULTICALL} No pre-built keys` }, "app"],
  ])("%s %o is %s", (event, data, errorKind) => {
    expect(getErrorReportFields(event, data).errorKind).toBe(errorKind);
  });

  it("gives one fingerprint to the same error from different users and builds", () => {
    const fingerprint = (message: string, source = "expressOrders.estimateGas", name = "Error", event = "error") =>
      getErrorReportFields(event, { errorSource: source, errorName: name, errorMessage: message }).errorFingerprint;
    const same = [
      [`Insufficient balance of ${WALLET}: 1250 < 3000`, "Insufficient balance of <address>: 7 < 12"],
      ["Amount 999999999999999 too low", "Amount 1000000000000000 too low"],
      ["Unable to preload /assets/bootstrap-LEdHmadw.css", "Unable to preload /assets/bootstrap-CdswNOrY.css"],
      ["s.on is not a function", "Gsa.on is not a function"],
      ["n is not a function", "t is not a function"],
      ["Cannot access 'JXt' before initialization", "Cannot access 'eYt' before initialization"],
      [`can't access property "length", e is undefined`, `can't access property "length", Ue is undefined`],
      ["Can't find variable: Ue", "Can't find variable: Qe"],
      ["undefined is not an object (evaluating 'n[0]')", "undefined is not an object (evaluating 'r[0]')"],
      ["Session 9f3a2b6c4d5e6f708192a3b4c5d6e7f8 expired", "Session 1b2c3d4e5f60718293a4b5c6d7e8f901 expired"],
    ];
    const different = [
      [fingerprint("Insufficient balance"), fingerprint("Insufficient allowance")],
      [fingerprint("Insufficient balance"), fingerprint("Insufficient balance", "tradebox.submit")],
      [fingerprint("Insufficient balance"), fingerprint("Insufficient balance", undefined, "TypeError")],
      [fingerprint("Insufficient balance"), fingerprint("Insufficient balance", undefined, undefined, "swap.failed")],
      [fingerprint("Minified React error #185"), fingerprint("Minified React error #310")],
      [fingerprint("reverted with signature 0x12ab34cd"), fingerprint("reverted with signature 0x56ab78cd")],
      [fingerprint("(reading 'map')"), fingerprint("(reading 'sub')")],
      [
        getErrorReportFields("error", { contractError: "OrderNotFulfillableAtAcceptablePrice" }).errorFingerprint,
        getErrorReportFields("error", { contractError: "LiquidatablePosition" }).errorFingerprint,
      ],
    ];

    for (const [first, second] of same) {
      expect(fingerprint(first)).toBe(fingerprint(second));
    }
    for (const [first, second] of different) {
      expect(first).not.toBe(second);
    }
  });
});
