import { scrubPersonalData } from "./scrubPersonalData";

export type ErrorKind = "user" | "wallet" | "network" | "rpc" | "contract" | "extension" | "app";

export type ErrorReportFields = {
  errorKind: ErrorKind;
  errorFingerprint: string;
  page: string;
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
};

const EXTENSION_STACK_REGEX = /(?:chrome|moz|safari|safari-web)-extension:\/\//;
const CODE_ERROR_NAMES = ["TypeError", "ReferenceError", "RangeError", "SyntaxError"];
const WALLET_ERROR_NAMES = [
  "SwitchChainError",
  "ConnectorNotFoundError",
  "ConnectorNotConnectedError",
  "ProviderDisconnectedError",
  "ChainDisconnectedError",
];
// Includes WalletConnect and injected-provider internals that throw inside our handlers
const WALLET_MESSAGE_REGEX =
  /failed to connect to metamask|provider is disconnected|proposal expired|generic_connect_wallet_error|attempting to switch chain|setdefaultchain|getprovider|selectedaddress/i;
const RPC_MESSAGE_REGEX =
  /compute units|request limit exceeded|rate limit|too many requests|header not found|internal json-rpc|rpc error|server response 5\d\d|http request failed|took too long to respond|nonce too low|historical state|missing trie node/i;
const FETCH_FAILURE_REGEX =
  /failed to fetch|load failed|networkerror|network request failed|network connection was lost|signal is aborted|timed out|timeout|dynamically imported module|importing a module script failed/i;
const CONTRACT_MESSAGE_REGEX = /execution reverted|reverted with|revert/i;
// useMulticall prefixes every failure, including exceptions thrown by our own parsing code
const MULTICALL_PREFIX_REGEX = /^Multicall request failed: \S+ /;
const OWN_MULTICALL_MESSAGES = ["Multicall request is empty", "Multicall response is empty"];
const MAX_FINGERPRINT_MESSAGE_LENGTH = 300;

function getText(value: unknown) {
  return typeof value === "string" ? value : "";
}

function getErrorKind(event: string, data: ReportedErrorData): ErrorKind {
  const source = getText(data.errorSource);
  const name = getText(data.errorName);
  const message = getText(data.errorMessage);
  const isMulticallError = MULTICALL_PREFIX_REGEX.test(message);
  const detail = message.replace(MULTICALL_PREFIX_REGEX, "");

  if (
    data.isUserError === true ||
    event.endsWith(".rejected") ||
    data.reason === "USER_INITIATED_CANCEL" ||
    // Privy reports a closed login window as an error
    message === "exited_auth_flow"
  ) {
    return "user";
  }

  if (EXTENSION_STACK_REGEX.test(getText(data.errorStack))) {
    return "extension";
  }

  // An order cancelled at execution was rejected by the contract, not by our code
  if (data.contractError || data.errorContext === "execution" || data.txErrorType === "SLIPPAGE") {
    return "contract";
  }

  if (
    event === "tokenPermit" ||
    source.startsWith("connectModal.") ||
    WALLET_ERROR_NAMES.includes(name) ||
    WALLET_MESSAGE_REGEX.test(message)
  ) {
    return "wallet";
  }

  if (
    event.endsWith(".timeout") ||
    name === "AbortError" ||
    name === "TimeoutError" ||
    FETCH_FAILURE_REGEX.test(detail)
  ) {
    return isMulticallError || event.startsWith("multicall.") ? "rpc" : "network";
  }

  if (
    data.txErrorType === "RPC_ERROR" ||
    event.startsWith("multicall.") ||
    event === "viemWsClient.error" ||
    RPC_MESSAGE_REGEX.test(detail)
  ) {
    return "rpc";
  }

  if (isMulticallError) {
    return CODE_ERROR_NAMES.includes(name) || OWN_MULTICALL_MESSAGES.includes(detail) ? "app" : "rpc";
  }

  if (!CODE_ERROR_NAMES.includes(name) && CONTRACT_MESSAGE_REGEX.test(message)) {
    return "contract";
  }

  // Data loads such as candlesDisplay.failed report no error details at all
  if (!message && !name && data.errorContext === undefined) {
    return "network";
  }

  return "app";
}

function normalizeMessage(message: string) {
  return (
    message
      .replace(/0x(?:(?!0x)[0-9a-fA-F])+|<address>|<hash>|<data>|\b[0-9a-fA-F]{16,}\b/g, "<hex>")
      // Vite file hashes change with every build
      .replace(/-[\w-]{8}\.(js|css)\b/g, "-<build>.$1")
      .replace(/https?:\/\/[^\s"'`)]+/g, "<url>")
      // Minified one- and two-letter names differ between builds and browsers
      .replace(/\b[a-zA-Z_$][\w$]?\.(?=[a-zA-Z_$])/g, "<id>.")
      // Keeps error codes such as React's #185 apart, drops amounts and ids
      .replace(/(#?)\d+/g, (match, hash: string) => (hash ? match : "N"))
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

export function getErrorReportFields(event: string, data: ReportedErrorData): ErrorReportFields {
  const fingerprintSource = [
    event,
    getText(data.errorSource),
    getText(data.errorName),
    normalizeMessage(getText(data.errorMessage)),
  ].join("|");

  return {
    errorKind: getErrorKind(event, data),
    errorFingerprint: hashText(fingerprintSource),
    page: scrubPersonalData(window.location.pathname),
  };
}
