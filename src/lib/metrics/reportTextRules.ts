// What a report URL keeps: which screen, market and network it was about. Any other parameter may identify the user.
// The last five belong to URLs in error text: a swap aggregator's request and React's error code
export const REPORT_URL_PARAMS = [
  "chainId",
  "network",
  "v",
  "lang",
  "mode",
  "operation",
  "from",
  "to",
  "market",
  "pool",
  "collateral",
  "closingPoolOrders",
  "tokenIn",
  "tokenOut",
  "amountIn",
  "invariant",
  "args[]",
];

// A value with its own parameters inside is a nested URL
const NESTED_PARAMS_REGEX = /[?=]|%(?:25)*3[df]/i;
// "&", "=", "?" and "#" as a serializer may escape them, once or more
const ESCAPED_DELIMITER_REGEX = /\\{1,8}u00(26|3d|3f|23)/gi;
// The limits here and below keep the time linear: a message may hold a whole request body
const URL_REGEX = /((?:[a-z][a-z\d+.-]{0,20}:\/\/|\/)[^\s"'`<>\\?#]*)([?#][^\s"'`<>\\]*)?/gi;
// The position in a stack frame and the punctuation of the sentence around a URL
const URL_TAIL_REGEX = /(?::\d+){0,2}[).,;:\]}]{0,10}$/;
// Left when a quote or an escape split a URL, or the whole URL is encoded. Shorter names are minified code
const LOOSE_PARAM_REGEX =
  /(?:[?&#]|%(?:25)*(?:3f|26|23))((?:[\w.~[\]-]|%(?!(?:25)*(?:3f|3d|26|23))){3,})(?:=|%(?:25)*3d)((?:(?!%(?:25)*26)[^&\s"'`<>\\])*)/gi;

// 32-byte addresses take 43-44 base58 characters and 64-byte signatures 87-88, rarely a few less. A git hash (40) and
// a SHA-256 (64) fall outside. A URL-encoded or escaped character may stand right before the value
const SOLANA_VALUE_REGEX =
  /(^|[^A-Za-z0-9]|%(?:25)*[0-9A-Fa-f]{2}|\\u[0-9A-Fa-f]{4}|\\[a-z])([1-9A-HJ-NP-Za-km-z]{85,88}|[1-9A-HJ-NP-Za-km-z]{41,44})(?![A-Za-z0-9])/g;
const MAX_SOLANA_ADDRESS_LENGTH = 44;

/** Keeps the listed query parameters and an anchor that is a route. index.html copies these rules */
export function scrubReportUrl(url: string) {
  const [, base, query = "", fragment = ""] = /^([^?#]*)(?:\?([^#]*))?(?:#([\s\S]*))?$/.exec(url) ?? ["", ""];
  const params = query.split("&").filter((param) => {
    const nameLength = param.indexOf("=");
    return (
      REPORT_URL_PARAMS.includes(param.slice(0, nameLength)) && !NESTED_PARAMS_REGEX.test(param.slice(nameLength + 1))
    );
  });
  const anchor = /^\/[\w/-]*(?=$|\?)/.exec(fragment)?.[0];

  return `${base}${params.length ? `?${params.join("&")}` : ""}${anchor ? `#${anchor}` : ""}`;
}

export function scrubTextUrls(text: string) {
  return text
    .replace(ESCAPED_DELIMITER_REGEX, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(URL_REGEX, (url, base: string, params: string | undefined) => {
      if (!params) {
        return url;
      }

      const tail = URL_TAIL_REGEX.exec(params)?.[0] ?? "";
      return scrubReportUrl(base + params.slice(0, params.length - tail.length)) + tail;
    })
    .replace(LOOSE_PARAM_REGEX, (param, name: string, value: string, offset: number, source: string) =>
      (REPORT_URL_PARAMS.includes(name) && !NESTED_PARAMS_REGEX.test(value)) || source[offset - 1] === "&" ? param : ""
    );
}

export function maskSolanaValues(text: string, getIsKnown?: (value: string) => boolean) {
  return text.replace(SOLANA_VALUE_REGEX, (match, before: string, value: string) => {
    if (getIsKnown?.(value)) {
      return match;
    }

    return `${before}${value.length > MAX_SOLANA_ADDRESS_LENGTH ? "<hash>" : "<address>"}`;
  });
}
