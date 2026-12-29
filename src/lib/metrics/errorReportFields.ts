import { TxErrorType } from "sdk/utils/errors/transactionsErrors";

import { maskSolanaValues } from "./reportTextRules";

const ERROR_KINDS = ["user", "wallet", "network", "rpc", "contract", "extension", "app", "unknown"] as const;

export type ErrorKind = (typeof ERROR_KINDS)[number];

export type ErrorReportFields = {
  errorKind: ErrorKind;
  errorFingerprint: string;
};

type ReportedErrorData = {
  errorSource?: unknown;
  errorName?: unknown;
  errorMessage?: unknown;
  errorStack?: unknown;
  errorContext?: unknown;
  isUserError?: unknown;
  contractError?: unknown;
  txErrorType?: unknown;
  reason?: unknown;
  metricType?: unknown;
  errorKind?: unknown;
  errorFingerprint?: unknown;
  isReplayed?: unknown;
};

const EXTENSION_STACK_REGEX = /(?:chrome|moz|safari|safari-web)-extension:\/\/|user-script:/;
// Firefox on iOS runs its own scripts in the page
const INJECTED_SCRIPT_REGEX = /__firefox__/;
// InternalError is Firefox's stack overflow, IntegerOutOfRangeError is viem refusing a number our code encodes
const CODE_ERROR_NAMES = [
  "TypeError",
  "ReferenceError",
  "RangeError",
  "SyntaxError",
  "InternalError",
  "IntegerOutOfRangeError",
];
const WALLET_ERROR_NAMES = [
  "SwitchChainError",
  "ConnectorNotFoundError",
  "ConnectorNotConnectedError",
  "ProviderDisconnectedError",
  "ChainDisconnectedError",
];
// Includes WalletConnect and injected-provider internals that throw inside our handlers
const WALLET_MESSAGE_REGEX =
  /failed to connect to metamask|provider is disconnected|proposal expired|generic_connect_wallet_error|attempting to switch chain|setdefaultchain|getprovider|selectedaddress|call connect\(\) before request/i;
// Privy's connector code throws on an injected provider it can't use; method names survive minification
const WALLET_STACK_REGEX = /\b(?:setWalletProvider|createEthereumWalletConnector)\b/;
// Reverts caused by the user's own balance
const USER_CONTRACT_ERRORS = ["InsufficientMultichainBalance"];
const USER_ERROR_NAMES = ["ExpressEstimationInsufficientGasPaymentTokenBalanceError"];
const RPC_MESSAGE_REGEX =
  /compute units|request limit exceeded|rate limit|too many requests|header not found|internal json-rpc|rpc error|server response (?:403|5\d\d)|missing response for request|http request failed|took too long to respond|nonce too low|historical state|missing trie node|relay task \S+ did not resolve/i;
// What browsers throw when a request or a lazy chunk doesn't load
const LOAD_FAILURE_REGEX =
  /failed to fetch|load failed|networkerror|network request failed|network connection was lost|dynamically imported module|importing a module script failed|unable to preload css|not a valid javascript mime type|library failed to load its static files|no internet connection detected|exceeds response body/i;
const TIMEOUT_REGEX = /(?:signal|fetch) is aborted|timed out|timeout/i;
const CONTRACT_MESSAGE_REGEX = /execution reverted|reverted with|revert/i;
// useMulticall prefixes every failure, including exceptions thrown by our own parsing code
const MULTICALL_PREFIX_REGEX = /^Multicall request failed: \S+ /;
const OWN_MULTICALL_MESSAGES = ["Multicall request is empty", "Multicall response is empty"];
// Set by useMulticall when our code failed before or after the RPC call
const OWN_MULTICALL_SOURCES = ["multicall.request", "multicall.parse"];
// What executeMulticall throws when the call fails; some request builders call it themselves
const MULTICALL_CALL_FAILURE_REGEX = /^(?:Multicall failed|Response error|executeMulticall \S+ request failed)/;
// Selectors and small numbers stay, as in the scrubber; bare hex needs a letter, so long decimals stay numbers
// Scrubbed calldata comes first, so it matches the raw calldata a direct report hashes
const FINGERPRINT_HEX_REGEX =
  /0[xX][0-9a-fA-F]{0,8}<data>|0[xX](?:(?!0[xX])[0-9a-fA-F]){9,}|<address>|<hash>|<data>|\b(?=\d*[a-fA-F])[0-9a-fA-F]{16,}\b/g;
// Minified names of up to three characters differ between builds: before a property, an index or a call,
// and in the engines' "is not a function", "is undefined" and "before initialization" messages.
// Built-in globals of that length stay
const MINIFIED_NAME_REGEX =
  /(^|[^\w$.])(?!(?:Map|Set|URL)\b)[a-zA-Z_$][\w$]{0,2}(?=\.[a-zA-Z_$]|\[|\(|' (?:is|as it is) (?:undefined|null)\b|' before initialization| is not (?:a function|defined|iterable|a constructor|an object)\b| is (?:undefined|null)\b| cannot be invoked)/g;
// Safari's "Can't find variable: X"
const MINIFIED_VARIABLE_REGEX = /(variable: )[a-zA-Z_$][\w$]{0,2}\b/g;
const MAX_FINGERPRINT_MESSAGE_LENGTH = 300;
// Tried last, for messages no other rule recognizes
const MESSAGE_KINDS: [RegExp, ErrorKind][] = [
  // Our own throws, and React's, which are about our components
  [
    /^(?:Order metric data not found|Error submitting order, missed data|Invalid swap parameters|Unable to retain the transaction signature before sending|Incorrect address "\S*" for chainId \d+$|Minified React error #\d+)/,
    "app",
  ],
  [/^OKX Wallet Reject$/, "user"],
  // chrome.runtime messaging, which a page has no access to
  [/^Could not establish connection\. Receiving end does not exist/, "extension"],
  // WalletConnect's client and relay
  [
    /^No matching key\. |Record was recently deleted|^Missing or invalid\. |^Failed to publish payload|expiry param validation failed|^WebSocket connection (?:closed abnormally|failed for host)|this\.namespace\.methods|^User disapproved requested methods/,
    "wallet",
  ],
  // Only the wallet libraries use IndexedDB
  [/IDBDatabase|indexedDB|permission to access the database|open database file on disk/, "wallet"],
  // What wallets answer to a request. "Invalid Id" comes from MetaMask mobile
  [
    /^Invalid Id$|has not been authorized by the user|^Must call 'eth_requestAccounts'|KeyringController|^The request could not be reviewed|^eth_signTypedData_v4 error$|^Chain 0x[\da-f]+ not connected$/i,
    "wallet",
  ],
  // ethers' wrapper around a failed signature request, which only a wallet receives
  [/^could not coalesce error [\s\S]*"method": "(?:eth_signTypedData|personal_sign)/, "wallet"],
  // The 5xx answers of the relay seen in reports
  [/^GMX Relay \S+ failed: (?:Internal Server Error|Service Unavailable)$/, "rpc"],
  // A decoded contract error printed as an ABI item
  [/"abiItem": \{[\s\S]*"type": "error"/, "contract"],
];

function getIsErrorKind(value: unknown): value is ErrorKind {
  return ERROR_KINDS.some((kind) => kind === value);
}

function getText(value: unknown) {
  return typeof value === "string" ? value : "";
}

function getErrorKind(event: string, data: ReportedErrorData): ErrorKind {
  const source = getText(data.errorSource);
  const name = getText(data.errorName);
  const message = getText(data.errorMessage);
  const stack = getText(data.errorStack);
  const isMulticallError = MULTICALL_PREFIX_REGEX.test(message);
  const detail = message.replace(MULTICALL_PREFIX_REGEX, "");

  if (
    data.isUserError === true ||
    event.endsWith(".rejected") ||
    // A support request, not an error: the error it mentions was reported on its own
    event.startsWith("support.") ||
    data.reason === "USER_INITIATED_CANCEL" ||
    USER_CONTRACT_ERRORS.includes(getText(data.contractError)) ||
    USER_ERROR_NAMES.includes(name) ||
    // Privy reports a closed login window as an error
    message === "exited_auth_flow"
  ) {
    return "user";
  }

  if (EXTENSION_STACK_REGEX.test(stack) || INJECTED_SCRIPT_REGEX.test(message)) {
    return "extension";
  }

  // An order cancelled at execution was rejected by the contract, not by our code
  if (data.contractError || data.errorContext === "execution" || data.txErrorType === TxErrorType.Slippage) {
    return "contract";
  }

  // The relayer failed the task without a revert we could decode
  if (data.errorContext === "relayer") {
    return "rpc";
  }

  if (WALLET_ERROR_NAMES.includes(name) || WALLET_MESSAGE_REGEX.test(message) || WALLET_STACK_REGEX.test(stack)) {
    return "wallet";
  }

  const isLoadFailure = LOAD_FAILURE_REGEX.test(detail);

  // A bug in our code stays ours even when its message mentions a timeout or a request, or it happened in a wallet
  // flow; a stalled multicall worker is ours too, not the RPC's
  if ((CODE_ERROR_NAMES.includes(name) && !isLoadFailure) || data.metricType === "workerTimeout") {
    return "app";
  }

  if (!isLoadFailure && (event === "tokenPermit" || source.startsWith("connectModal."))) {
    return "wallet";
  }

  if (
    data.txErrorType === TxErrorType.RpcError ||
    event.startsWith("multicall.") ||
    event === "viemWsClient.error" ||
    // viem wraps a failed RPC call, so its details may read like a network failure
    name === "HttpRequestError" ||
    name === "MulticallBatchError" ||
    RPC_MESSAGE_REGEX.test(detail)
  ) {
    return "rpc";
  }

  if (
    event.endsWith(".timeout") ||
    name === "AbortError" ||
    name === "TimeoutError" ||
    isLoadFailure ||
    TIMEOUT_REGEX.test(detail)
  ) {
    return isMulticallError ? "rpc" : "network";
  }

  if (CONTRACT_MESSAGE_REGEX.test(detail)) {
    return "contract";
  }

  if (isMulticallError) {
    const isOwnFailure =
      OWN_MULTICALL_MESSAGES.includes(detail) ||
      (OWN_MULTICALL_SOURCES.includes(source) && !MULTICALL_CALL_FAILURE_REGEX.test(detail));

    return isOwnFailure ? "app" : "rpc";
  }

  // Data loads such as candlesDisplay.failed report no error details at all
  if (event.endsWith(".failed") && !message && !name && data.errorContext === undefined) {
    return "network";
  }

  return MESSAGE_KINDS.find(([regex]) => regex.test(message))?.[1] ?? "unknown";
}

/** index.html copies these rules for the reports it sends without the app's code */
export function normalizeMessage(message: string) {
  return (
    maskSolanaValues(message)
      .replace(FINGERPRINT_HEX_REGEX, "<hex>")
      // Vite file hashes change with every build
      .replace(/-[\w-]{8}\.(js|css)\b/g, "-<build>.$1")
      .replace(/https?:\/\/[^\s"'`)]+/g, "<url>")
      .replace(MINIFIED_NAME_REGEX, "$1<id>")
      .replace(MINIFIED_VARIABLE_REGEX, "$1<id>")
      // Keeps error codes such as React's #185 and short hex such as selectors, drops amounts and ids
      .replace(/#\d+|0[xX](?:(?!0[xX])[0-9a-fA-F])+|\d+/g, (match) => (/^\d+$/.test(match) ? "N" : match))
      .replace(/\s+/g, " ")
      .slice(0, MAX_FINGERPRINT_MESSAGE_LENGTH)
  );
}

// cyrb53: a short stable hash, no crypto needed for grouping
function hashText(text: string) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;

  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ char, 2654435761);
    h2 = Math.imul(h2 ^ char, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Has no heavy imports, so the startup code can classify a failed load too */
export function getErrorReportFields(event: string, data: ReportedErrorData): ErrorReportFields {
  // A copy index.html kept is replayed with the kind and fingerprint it was sent with
  if (data.isReplayed === true && getIsErrorKind(data.errorKind) && typeof data.errorFingerprint === "string") {
    return { errorKind: data.errorKind, errorFingerprint: data.errorFingerprint };
  }

  const source = getText(data.errorSource);
  const name = getText(data.errorName);
  // Startup errors kept for a later load carry their name in the message; reported live they don't
  let unprefixedMessage = getText(data.errorMessage);
  while (name && unprefixedMessage.startsWith(`${name}: `)) {
    unprefixedMessage = unprefixedMessage.slice(name.length + 2);
  }
  const fingerprintSource = [
    event,
    source,
    name,
    getText(data.contractError),
    // Keeps a keeper cancel apart from a user cancel of the same order
    getText(data.reason),
    normalizeMessage(unprefixedMessage),
  ].join("|");

  return {
    errorKind: getErrorKind(event, { ...data, errorMessage: unprefixedMessage }),
    errorFingerprint: hashText(fingerprintSource),
  };
}
