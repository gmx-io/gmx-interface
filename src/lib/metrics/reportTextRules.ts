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
const NESTED_PARAMS_REGEX = /[?=]|%3[df]/i;
const URL_WITH_PARAMS_REGEX = /((?:[a-z][a-z\d+.-]*:\/\/|\/)[^\s"'`<>\\?#]*)([?#][^\s"'`<>\\]*)/gi;
// The position in a stack frame and the punctuation of the sentence around a URL
const URL_TAIL_REGEX = /(?::\d+){0,2}[).,;:\]}]*$/;
// Left when a quote or a mask split a URL. Shorter names are minified code
const LOOSE_PARAM_REGEX = /[?&#]([\w.~%[\]-]{3,})=[^&\s"'`<>\\]*/g;

/** Keeps the listed query parameters and a plain anchor. index.html copies these rules */
export function scrubReportUrl(url: string) {
  const [, base, query = "", fragment = ""] = /^([^?#]*)(?:\?([^#]*))?(?:#([\s\S]*))?$/.exec(url) ?? ["", ""];
  const params = query.split("&").filter((param) => {
    const nameLength = param.indexOf("=");
    return (
      REPORT_URL_PARAMS.includes(param.slice(0, nameLength)) && !NESTED_PARAMS_REGEX.test(param.slice(nameLength + 1))
    );
  });
  const anchor = /^[\w/-]+(?=$|\?)/.exec(fragment)?.[0];

  return `${base}${params.length ? `?${params.join("&")}` : ""}${anchor ? `#${anchor}` : ""}`;
}

export function scrubTextUrls(text: string) {
  return text
    .replace(URL_WITH_PARAMS_REGEX, (_, base: string, params: string) => {
      const tail = URL_TAIL_REGEX.exec(params)?.[0] ?? "";
      return scrubReportUrl(base + params.slice(0, params.length - tail.length)) + tail;
    })
    .replace(LOOSE_PARAM_REGEX, (param, name: string, offset: number, source: string) =>
      REPORT_URL_PARAMS.includes(name) || source[offset - 1] === "&" ? param : ""
    );
}
