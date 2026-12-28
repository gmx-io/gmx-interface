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
    ["error", { errorName: "Error", errorMessage: "Error: exited_auth_flow" }, "user"],
    ["error", { ...NEUTRAL, isReplayed: true, errorKind: "network", errorFingerprint: "app.scriptLoad:x" }, "network"],
    ["error", { ...NEUTRAL, isReplayed: true, errorKind: "other", errorFingerprint: "app.scriptLoad:x" }, "unknown"],
    ["error", { ...NEUTRAL, errorKind: "network", errorFingerprint: "app.scriptLoad:x" }, "unknown"],
    ["error", { ...NEUTRAL, contractError: "InsufficientMultichainBalance" }, "user"],
    ["limitOrder.failed", { errorContext: "execution", reason: "USER_INITIATED_CANCEL" }, "user"],
    [
      "error",
      { ...TYPE_ERROR, errorMessage: "Failed to fetch", errorStack: "at chrome-extension://a/x.js:1:2" },
      "extension",
    ],
    ["error", { ...NEUTRAL, errorStack: "@moz-extension://abc/inpage.js:1:1" }, "extension"],
    ["error", { ...NEUTRAL, errorStack: "_emit@user-script:7:207:36" }, "extension"],
    [
      "error",
      { ...TYPE_ERROR, errorMessage: "undefined is not an object (evaluating 'window.__firefox__.reader')" },
      "extension",
    ],
    ["error", { ...NEUTRAL, errorSource: "connectModal.connectWallet" }, "wallet"],
    ["error", { ...TYPE_ERROR, errorSource: "connectModal.switchNetwork", errorMessage: "e is undefined" }, "app"],
    [
      "limitOrder.failed",
      { errorContext: "sending", errorMessage: "Unable to retain the transaction signature before sending" },
      "app",
    ],
    [
      "error",
      { ...TYPE_ERROR, errorSource: "connectModal.rememberPickedEvmConnector", errorMessage: "Load failed" },
      "network",
    ],
    ["error", { ...NEUTRAL, errorName: "SwitchChainError" }, "wallet"],
    ["error", { errorName: "Error", errorMessage: "Please call connect() before request()" }, "wallet"],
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
    [
      "error",
      { errorSource: "useFastMarketsInfoRequest", errorName: "MulticallBatchError", errorMessage: "Multicall failed" },
      "rpc",
    ],
    ["viemWsClient.error", NEUTRAL, "rpc"],
    ["error", { ...NEUTRAL, txErrorType: "RPC_ERROR" }, "rpc"],
    ["error", { errorName: "HttpRequestError", errorMessage: "Details: Failed to fetch" }, "rpc"],
    ["error", { ...NEUTRAL, errorMessage: `${MULTICALL} Unknown error` }, "rpc"],
    ["increasePosition.failed", { errorContext: "simulation", errorMessage: "server response 503" }, "rpc"],
    [
      "increasePosition.failed",
      { errorContext: "relayer", errorMessage: "Relay task cancelled, unknown reason" },
      "rpc",
    ],
    ["error", { errorMessage: "Relay task 0x1 did not resolve: Timed out waiting" }, "rpc"],
    ["error", { ...NEUTRAL, errorSource: "multicall.request", errorMessage: `${MULTICALL} Multicall failed` }, "rpc"],
    ["error", { ...TYPE_ERROR, errorMessage: "Load failed" }, "network"],
    ["error", { errorName: "AbortError", errorMessage: "Unknown error" }, "network"],
    ["error", { errorName: "Error", errorMessage: "Request timed out" }, "network"],
    ["accountInfo.timeout", NEUTRAL, "network"],
    ["candlesDisplay.failed", {}, "network"],
    ["error", { errorName: "Error", errorMessage: "execution reverted" }, "contract"],
    ["increasePosition.failed", { contractError: "LiquidatablePosition", errorMessage: "min collateral" }, "contract"],
    ["limitOrder.failed", { ...NEUTRAL, txErrorType: "SLIPPAGE" }, "contract"],
    [
      "error",
      { errorMessage: `${MULTICALL} Response error reader: positions_0: The contract function reverted.` },
      "contract",
    ],
    ["limitOrder.failed", { errorContext: "execution", reason: "OrderNotFulfillableAtAcceptablePrice" }, "contract"],
    ["error", {}, "unknown"],
    ["error", NEUTRAL, "unknown"],
    ["error", { errorSource: "globalError", errorMessage: "Minified React error #185" }, "app"],
    ["marketsInfoLoad.failed", { ...TYPE_ERROR, errorMessage: "AbortSignal.timeout is not a function" }, "app"],
    ["multicall.timeout", { metricType: "workerTimeout", errorMessage: "Worker did not respond in time." }, "app"],
    ["error", { ...TYPE_ERROR, errorMessage: "x.revert is not a function" }, "app"],
    ["increasePosition.failed", { errorContext: "simulation" }, "unknown"],
    ["error", { errorName: "Error", errorMessage: `${MULTICALL} Multicall request is empty` }, "app"],
    ["error", { ...NEUTRAL, errorSource: "multicall.request", errorMessage: `${MULTICALL} No pre-built keys` }, "app"],
  ])("%s %o is %s", (event, data, errorKind) => {
    expect(getErrorReportFields(event, data).errorKind).toBe(errorKind);
  });

  // Messages from production reports, ids shortened
  it.each([
    ["app", "Order metric data not found"],
    ["app", "Error submitting order, missed data"],
    ["app", "Invalid swap parameters"],
    ["app", 'Incorrect address "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9" for chainId 43114'],
    ["app", "too much recursion", "InternalError"],
    ["app", 'Number "-326478882901600000" is not in safe 256-bit unsigned integer range', "IntegerOutOfRangeError"],
    ["user", "OKX Wallet Reject"],
    ["user", "Unknown error", "ExpressEstimationInsufficientGasPaymentTokenBalanceError"],
    ["extension", "Could not establish connection. Receiving end does not exist."],
    ["wallet", "Invalid Id"],
    ["wallet", "User disapproved requested methods"],
    ["wallet", "No matching key. session topic doesn't exist: 818f84f1172a1afb"],
    ["wallet", "Missing or invalid. Record was recently deleted - session: 0bfa7cefd355e4c6"],
    ["wallet", "Missing or invalid. request() chainId: eip155:42161"],
    ["wallet", "Failed to publish payload, please try again. id:1798025914351225856 tag:1108"],
    ["wallet", "WebSocket connection closed abnormally with code: 3000 (Country is blocked)"],
    ["wallet", "WebSocket connection failed for host: wss://relay.walletconnect.org"],
    ["wallet", "Session request expired or expiry param validation failed (MIN_INTERVAL: 300)"],
    ["wallet", "undefined is not an object (evaluating 'this.namespace.methods.includes')"],
    [
      "wallet",
      "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.",
      "InvalidStateError",
    ],
    ["wallet", "Internal error opening backing store for indexedDB.open.", "UnknownError"],
    ["wallet", "The user denied permission to access the database.", "UnknownError"],
    ["wallet", "Unable to open database file on disk", "UnknownError"],
    ["wallet", "The requested method and/or account has not been authorized by the user."],
    ["wallet", "Must call 'eth_requestAccounts' before other methods"],
    ["wallet", "An internal error was received. Details: KeyringController - The keyring is locked"],
    ["wallet", "The request could not be reviewed. Reload the page and try again."],
    ["wallet", "eth_signTypedData_v4 error"],
    ["wallet", "Chain 0xa4b1 not connected"],
    [
      "wallet",
      'could not coalesce error (error={ "code": -32603, "message": "Pop up window failed to open" }, payload={ "method": "eth_signTypedData_v4" })',
    ],
    ["unknown", 'could not coalesce error (error={ "code": -32000 }, payload={ "method": "eth_call" })'],
    ["network", "Error: Unable to preload CSS for /assets/bootstrap-C1DJxVq6.css"],
    ["network", "'text/html' is not a valid JavaScript MIME type.", "TypeError"],
    [
      "network",
      "There was an error when loading the library. Usually this error means the library failed to load its static files.",
    ],
    ["network", "No internet connection detected. Please restart your network and try again."],
    ["network", "GMX Relay request failed: Fetch is aborted", "GmxRelayError"],
    ["network", "Content-Length header of network response exceeds response Body.", "TypeError"],
    ["rpc", "GMX Relay /v1/relay/submit failed: Internal Server Error", "GmxRelayError"],
    ["rpc", "missing response for request (value=[ ])"],
    ["rpc", "server response 403 (request={ }, response={ })"],
    ["contract", '{ "abiItem": { "inputs": [], "name": "Transfer_TransferFailed", "type": "error" } }'],
    ["unknown", '{ "abiItem": { "inputs": [], "name": "transfer", "type": "function" } }'],
    // Nothing in these tells who failed
    ["unknown", `Unexpected token 'R', "Restricted"... is not valid JSON`],
    ["unknown", "Transaction cancelled", "TransactionCancelledError"],
    ["unknown", "GMX Relay /v1/relay/submit failed: The relay rejected this operation.", "GmxRelayError"],
    ["unknown", "User must be authenticated to add funds"],
  ])("is %s for %s", (errorKind, errorMessage, errorName = "Error") => {
    expect(getErrorReportFields("error", { errorName, errorMessage }).errorKind).toBe(errorKind);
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
      ["Bad value 0x123456789", "Bad value 0xabcdef123"],
      [`Bad call ${WALLET}0X1111111111111111111111111111111111111abc`, "Bad call <address><address>"],
      [`Bad call 0xa9059cbb${"0".repeat(63)}1`, "Bad call 0xa9059cbb<data>"],
      ["Bad owner 9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", "Bad owner <address>"],
      ["e is not a function. (In 'e(t)', 'e' is undefined)", "n is not a function. (In 'n(t)', 'n' is undefined)"],
      [
        "Cannot destructure property 'x' of 'e' as it is undefined.",
        "Cannot destructure property 'x' of 'Ue' as it is undefined.",
      ],
      ["Class constructor e cannot be invoked without 'new'", "Class constructor Qe cannot be invoked without 'new'"],
    ];
    const different = [
      [fingerprint("Insufficient balance"), fingerprint("Insufficient allowance")],
      [fingerprint("Insufficient balance"), fingerprint("Insufficient balance", "tradebox.submit")],
      [fingerprint("Insufficient balance"), fingerprint("Insufficient balance", undefined, "TypeError")],
      [fingerprint("Insufficient balance"), fingerprint("Insufficient balance", undefined, undefined, "swap.failed")],
      [fingerprint("Minified React error #185"), fingerprint("Minified React error #310")],
      [fingerprint("reverted with signature 0x12ab34cd"), fingerprint("reverted with signature 0x56ab78cd")],
      [fingerprint("(reading 'map')"), fingerprint("(reading 'sub')")],
      [fingerprint("data.map is not a function"), fingerprint("list.map is not a function")],
      [fingerprint("Map is not defined"), fingerprint("Ue is not defined")],
      [fingerprint("Bad call 0x12ab34cd0xa9059cbb"), fingerprint("Bad call 0x12ab34cd0xa9051cbb")],
      [
        getErrorReportFields("limitOrder.failed", { errorContext: "execution", reason: "USER_INITIATED_CANCEL" })
          .errorFingerprint,
        getErrorReportFields("limitOrder.failed", { errorContext: "execution", reason: "AUTO_CANCEL" })
          .errorFingerprint,
      ],
      [
        getErrorReportFields("error", { contractError: "OrderNotFulfillableAtAcceptablePrice" }).errorFingerprint,
        getErrorReportFields("error", { contractError: "LiquidatablePosition" }).errorFingerprint,
      ],
    ];

    for (const [first, second] of same) {
      expect(fingerprint(first)).toBe(fingerprint(second));
    }
    expect(fingerprint("Error: Error: boom")).toBe(fingerprint("boom"));
    expect(
      getErrorReportFields("error", { isReplayed: true, errorKind: "network", errorFingerprint: "app.scriptLoad:x" })
    ).toEqual({
      errorKind: "network",
      errorFingerprint: "app.scriptLoad:x",
    });
    // A startup error kept for a later load has its name in the message; sent by running metrics it doesn't
    expect(fingerprint("TypeError: x is null", undefined, "TypeError")).toBe(
      fingerprint("x is null", undefined, "TypeError")
    );
    for (const [first, second] of different) {
      expect(first).not.toBe(second);
    }
  });
});
