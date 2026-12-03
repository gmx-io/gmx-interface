import { describe, expect, it } from "vitest";

import { getErrorReportFields } from "../errorReportFields";

const WALLET = "0x9f3A2b6C4D5e6F708192A3b4C5d6E7f8091a2B3c";

describe("getErrorReportFields", () => {
  it.each([
    ["error", { isUserError: true, errorMessage: "ethers-user-denied: User rejected the request." }, "user"],
    ["increasePosition.rejected", { errorMessage: "User denied transaction signature" }, "user"],
    ["error", { errorSource: "connectModal.connectOrCreateWallet", errorMessage: "exited_auth_flow" }, "user"],
    [
      "error",
      {
        errorMessage: "Cannot read properties of undefined (reading 'M_ID')",
        errorStack: "at chrome-extension://eppiocemhmnlbhjplcgkofciiegomcon/x.js:1:2",
      },
      "extension",
    ],
    [
      "error",
      {
        errorName: "TypeError",
        errorMessage: "Failed to fetch",
        errorStack: "at chrome-extension://abc/inpage.js:1:1",
      },
      "extension",
    ],
    ["error", { errorSource: "connectModal.connectWallet", errorMessage: "generic_connect_wallet_error" }, "wallet"],
    [
      "error",
      { errorName: "SwitchChainError", errorMessage: "An error occurred when attempting to switch chain." },
      "wallet",
    ],
    ["error", { errorMessage: "Multicall request failed: useMarketTokensData executeMulticall timeout" }, "rpc"],
    ["error", { errorMessage: "Your app has exceeded its compute units per second capacity." }, "rpc"],
    ["multicall.timeout", { errorMessage: "multicall timeout" }, "rpc"],
    ["error", { errorName: "TypeError", errorMessage: "Failed to fetch" }, "network"],
    ["error", { errorName: "TypeError", errorMessage: "Load failed" }, "network"],
    ["accountInfo.timeout", {}, "network"],
    ["error", { errorName: "Error", errorMessage: "execution reverted" }, "contract"],
    [
      "increasePosition.failed",
      { contractError: "LiquidatablePosition", errorMessage: "min collateral for leverage" },
      "contract",
    ],
    [
      "error",
      {
        errorSource: "globalError",
        errorMessage: "Minified React error #185; visit https://reactjs.org/docs/error-decoder.html?invariant=185",
      },
      "app",
    ],
    [
      "error",
      {
        errorSource: "app.startup",
        errorMessage: "TypeError: null is not an object (evaluating 'localStorage.getItem')",
      },
      "app",
    ],
    ["limitOrder.failed", { errorContext: "execution", reason: "USER_INITIATED_CANCEL" }, "user"],
    ["limitOrder.failed", { errorContext: "execution", reason: "OrderNotFulfillableAtAcceptablePrice" }, "contract"],
    ["tokenPermit", { outcome: "fallback", reason: "failed" }, "wallet"],
    [
      "error",
      { errorName: "TypeError", errorMessage: "Cannot read properties of undefined (reading 'setDefaultChain')" },
      "wallet",
    ],
    [
      "increasePosition.failed",
      { errorContext: "simulation", errorMessage: "server response 503 Service Unavailable" },
      "rpc",
    ],
    ["error", { txErrorType: "RPC_ERROR", errorMessage: "nonce too low" }, "rpc"],
    [
      "error",
      { errorName: "Error", errorMessage: "Multicall request failed: useGlvMarketsInfos Multicall request is empty" },
      "app",
    ],
    [
      "error",
      {
        errorName: "TypeError",
        errorMessage: "Multicall request failed: usePositionsData Cannot read properties of undefined",
      },
      "app",
    ],
    ["candlesDisplay.failed", {}, "network"],
  ])("%s %o is %s", (event, data, errorKind) => {
    expect(getErrorReportFields(event, data).errorKind).toBe(errorKind);
  });

  it("gives one fingerprint to the same error from different users and builds", () => {
    const fingerprint = (message: string, source = "expressOrders.estimateGas") =>
      getErrorReportFields("error", { errorSource: source, errorName: "Error", errorMessage: message })
        .errorFingerprint;

    expect(fingerprint(`Insufficient balance of ${WALLET}: 1250 < 3000`)).toBe(
      fingerprint("Insufficient balance of <address>: 7 < 12")
    );
    expect(fingerprint("Insufficient balance")).not.toBe(fingerprint("Insufficient allowance"));
    expect(fingerprint("Insufficient balance")).not.toBe(fingerprint("Insufficient balance", "tradebox.submit"));
    expect(fingerprint("Unable to preload CSS for /assets/bootstrap-LEdHmadw.css")).toBe(
      fingerprint("Unable to preload CSS for /assets/bootstrap-CdswNOrY.css")
    );
    expect(fingerprint("s.on is not a function")).toBe(fingerprint("t.on is not a function"));
    expect(fingerprint("Session topic 9f3a2b6c4d5e6f708192a3b4c5d6e7f8 expired")).toBe(
      fingerprint("Session topic 1b2c3d4e5f60718293a4b5c6d7e8f901 expired")
    );
    expect(fingerprint("Minified React error #185")).not.toBe(fingerprint("Minified React error #310"));
  });

  it("names the page without the address in it", () => {
    window.history.pushState({}, "", `/traders/${WALLET}?network=arbitrum`);

    expect(getErrorReportFields("error", {}).page).toBe("/traders/<address>");
  });
});
