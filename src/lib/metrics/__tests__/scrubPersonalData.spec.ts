import { beforeAll, describe, expect, it } from "vitest";

import { metrics } from "../Metrics";
import { scrubPersonalData } from "../scrubPersonalData";

const WALLET = "0x9f3A2b6C4D5e6F708192A3b4C5d6E7f8091a2B3c";
const OTHER_WALLET = "0x1111111111111111111111111111111111111abc";
const BTC_USD_MARKET = "0x47c031236e19d024b42f8AE6780E44A573170703";
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const USDC_UNCHECKSUMMED = "0xaf88d065e77c8cc2239327c5edb3a432268e5831";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
// Written unchecksummed in the contracts config
const AVALANCHE_REFERRAL_STORAGE = "0x827ED045002eCdAbEb6e2b0d1604cf5fC3d322F8";
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
const STARGATE_USDC_POOL = "0xe8CDF27AcD73a434D661C84887215F7598e7d0d3";
const TX_HASH = "0x8a3c9f6d2b1e4f5a6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f901a2b3c4";
const TRANSFER_CALLDATA = `0xa9059cbb000000000000000000000000${WALLET.slice(2)}0000000000000000000000000000000000000000000000000de0b6b3a7640000`;
const SIGNATURE = `0x${"7e".repeat(65)}`;
const SOLANA_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const SOLANA_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOLANA_SIGNATURE = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnb".repeat(2).slice(0, 87);
// MetaMask's EIP-7702 delegate
const DELEGATE = "0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B";

// What the lazy Solana code does when it loads
beforeAll(() => import("domain/gmsol/registerKnownAddresses"));

describe("scrubPersonalData", () => {
  it.each([
    [
      "trader page url",
      `https://app.gmx.io/traders/${WALLET}?network=arbitrum`,
      "https://app.gmx.io/traders/<address>?network=arbitrum",
    ],
    [
      "market url",
      `https://app.gmx.io/pools/details?market=${BTC_USD_MARKET}`,
      `https://app.gmx.io/pools/details?market=${BTC_USD_MARKET}`,
    ],
    ["unchecksummed known token", `token ${USDC_UNCHECKSUMMED}`, `token ${USDC_UNCHECKSUMMED}`],
    [
      "account in a contract error",
      `{"account": "${WALLET}", "token": "${USDC}"}`,
      `{"account": "<address>", "token": "${USDC}"}`,
    ],
    [
      "calldata keeps its selector",
      `transaction={ "data": "${TRANSFER_CALLDATA}" }`,
      `transaction={ "data": "0xa9059cbb<data>" }`,
    ],
    ["tx hash", `Transaction ${TX_HASH} reverted`, "Transaction <hash> reverted"],
    ["url-encoded quote before an address", `q=%22${WALLET}%22`, "q=%22<address>%22"],
    ["glued values", `${WALLET}${USDC}`, `<address>${USDC}`],
    ["uppercase prefix", `0X${WALLET.slice(2)}0X${USDC.slice(2)}`, `<address>0X${USDC.slice(2)}`],
    ["signature", `signature ${SIGNATURE}`, "signature <data>"],
    [
      "calldata to our contracts keeps its selector",
      `cancelOrder 0x7489ec23${TX_HASH.slice(2)}`,
      "cancelOrder 0x7489ec23<data>",
    ],
    // ExchangeRouter.createOrder takes a tuple: the selector comes from its expanded signature, in any case
    ["selector of a tuple function", `0xF59C48EB${TX_HASH.slice(2)}`, "0xF59C48EB<data>"],
    // GlvRouter.simulateExecuteGlvDeposit takes a tuple array
    ["selector of a tuple array function", `0x0db48e41${TX_HASH.slice(2)}`, "0x0db48e41<data>"],
    ["known selector without whole ABI words", `0x7489ec23${"ab".repeat(20)}`, "<data>"],
    ["packed data that starts with a wallet", `${WALLET}${"0".repeat(63)}1`, "<data>"],
    ["packed data shaped like calldata", `${WALLET}${"0".repeat(31)}1`, "<data>"],
    ["cut-off address", `${WALLET.slice(0, 12)}`, "<data>"],
    ["shortest masked value", "0x123456789", "<data>"],
    [
      "source-chain token, Stargate pool, unchecksummed config entry and Multicall3",
      `${BASE_USDC} ${STARGATE_USDC_POOL} ${AVALANCHE_REFERRAL_STORAGE} ${MULTICALL3}`,
      `${BASE_USDC} ${STARGATE_USDC_POOL} ${AVALANCHE_REFERRAL_STORAGE} ${MULTICALL3}`,
    ],
    [
      "selector and bare build hash",
      "selector 0xa9059cbb build 5bd436f97e61f01bdc6ac724ef813dd4dbbe0adb",
      "selector 0xa9059cbb build 5bd436f97e61f01bdc6ac724ef813dd4dbbe0adb",
    ],
    [
      "Solana wallet, signature and known mint",
      `owner ${SOLANA_WALLET} mint ${SOLANA_USDC} tx ${SOLANA_SIGNATURE}.`,
      `owner <address> mint ${SOLANA_USDC} tx <hash>.`,
    ],
    [
      "shorter and longer Solana values, known market",
      `${SOLANA_WALLET.slice(1)} ${SOLANA_SIGNATURE.slice(2)} ${SOLANA_SIGNATURE}z DAY6Qr1FKgJQFvjJAhFUZUWHzx8UbbbkRmt6G6AYswWG`,
      "<address> <hash> <hash> DAY6Qr1FKgJQFvjJAhFUZUWHzx8UbbbkRmt6G6AYswWG",
    ],
    ["Solana wallet in a path", `/accounts/${SOLANA_WALLET}`, "/accounts/<address>"],
    [
      "Solana wallet after an escape",
      `%22${SOLANA_WALLET}%22 \\u0022${SOLANA_WALLET} %2522${SOLANA_WALLET}`,
      "%22<address>%22 \\u0022<address> %2522<address>",
    ],
    [
      "base58-like asset name and SHA-256",
      "vendor-solana-CdswNOrY.js 3a7bd3e2362a3d29eea436fcfb7e44c735d117c42d1c1835421b6b9942dd4f1b",
      "vendor-solana-CdswNOrY.js 3a7bd3e2362a3d29eea436fcfb7e44c735d117c42d1c1835421b6b9942dd4f1b",
    ],
    [
      "URL in a stack frame",
      "at load (https://app.gmx.io/trade?ref=abc&network=arbitrum&secret=1#token=2:10:15)",
      "at load (https://app.gmx.io/trade?network=arbitrum:10:15)",
    ],
    ["URL without a scheme", 'Failed: "/trade/long?next=%2Fpools&mode=limit".', 'Failed: "/trade/long?mode=limit".'],
    [
      "nested URL in an allowed parameter",
      "https://a.io/x?from=https://b.io/?secret=1&to=USDC",
      "https://a.io/x?to=USDC",
    ],
    [
      "encoded URL",
      "next=https%3A%2F%2Fa.io%2F%3Fsecret%3D1%26network%3Dbase https%253A%252F%252Fa.io%253Fsecret%253D1",
      "next=https%3A%2F%2Fa.io%2F%26network%3Dbase https%253A%252F%252Fa.io",
    ],
    ["double-encoded URL in an allowed parameter", "/x?from=https%253A%252F%252Fb.io%253Fsecret%253D1", "/x"],
    ["URL in escaped JSON", '{"url":"/trade?network=base\\u0026secret=1"}', '{"url":"/trade?network=base"}'],
    [
      "URL with escaped delimiters",
      "/trade\\u003fnetwork=base\\u0026secret\\u003d1 \\\\u0026secret\\\\u003d1",
      "/trade?network=base ",
    ],
    ["anchor that isn't a route", "https://a.io/#secret1 https://a.io/#/trade", "https://a.io/ https://a.io/#/trade"],
    // Quadratic matching would take this past the test's time limit
    [
      "long request body",
      `${"ab".repeat(100_000)}?${"/".repeat(100_000)}`,
      `${"ab".repeat(100_000)}?${"/".repeat(100_000)}`,
    ],
    ["parameters cut from their URL", "…?secret=1&code=2&market=ETH", "…&market=ETH"],
    [
      "React error URL",
      "Minified React error #185; visit https://react.dev/errors/185?invariant=185&args[]=x for more",
      "Minified React error #185; visit https://react.dev/errors/185?invariant=185&args[]=x for more",
    ],
    ["code with conditions", "a?b=1:c&&foo=2", "a?b=1:c&&foo=2"],
  ])("%s", (_, input, expected) => {
    expect(scrubPersonalData(input)).toBe(expected);
  });

  it("scrubs nested report data and keeps other values", () => {
    const shared = { account: WALLET };
    const nest = (depth: number, leaf: unknown): unknown => (depth ? { next: nest(depth - 1, leaf) } : leaf);

    expect(
      scrubPersonalData({
        errorSource: "signing.chainSwapRestore",
        data: {
          chainId: 42161,
          address: WALLET,
          [WALLET]: "balance",
          [OTHER_WALLET]: "allowance",
          [SOLANA_WALLET]: 1,
        },
        contractErrorArgs: [WALLET, USDC],
        cause: Object.assign(new Error("Execution reverted"), { details: `from ${WALLET}` }),
        request: { from: shared, to: shared },
        json: { toJSON: () => WALLET },
        broken: Object.defineProperty({}, "account", {
          enumerable: true,
          get: () => {
            throw new Error("Not readable");
          },
        }),
        capabilities: { delegateAddress: DELEGATE },
        deep: nest(8, WALLET),
        isUserError: false,
      })
    ).toEqual({
      errorSource: "signing.chainSwapRestore",
      data: {
        chainId: 42161,
        address: "<address>",
        "<address>": "balance",
        "<address> #2": "allowance",
        "<address> #3": 1,
      },
      contractErrorArgs: ["<address>", USDC],
      cause: { details: "from <address>" },
      request: { from: { account: "<address>" }, to: { account: "<address>" } },
      json: "<address>",
      broken: "<unreadable>",
      capabilities: { delegateAddress: "<address>" },
      deep: nest(7, "<too deep>"),
      isUserError: false,
    });
  });

  it("keeps the wallet out of every field of a report", () => {
    window.history.pushState({}, "", `/traders/${WALLET}?secret=1&network=arbitrum#secret=2`);
    metrics.pushError(
      new Error(`Invalid account ${WALLET}${OTHER_WALLET} of ${SOLANA_WALLET}`),
      "scrubPersonalData.spec"
    );
    const errorPayload = metrics.queue.findLast((item) => item.type === "event")?.payload;
    metrics.pushEvent({
      event: "scrubPersonalData.spec",
      isError: false,
      // The second field is longer than the 500-character cut and ends with the wallet
      data: { [WALLET]: "balance", note: `${"x".repeat(490)}${WALLET}`, delegateAddress: WALLET },
    });
    const eventPayload = metrics.queue.findLast((item) => item.type === "event")?.payload;
    metrics.pushCounter<{ event: "scrubPersonalData.spec" }>("scrubPersonalData.spec");
    metrics.pushTiming<{ event: "scrubPersonalData.spec" }>("scrubPersonalData.spec", 1);
    // Only the top-level delegate of this event keeps its address
    metrics.pushEvent({
      event: "wallet.capabilities",
      isError: false,
      data: { delegateAddress: DELEGATE, error: { delegateAddress: WALLET } },
    });
    const capabilitiesPayload = metrics.queue.findLast((item) => item.type === "event")?.payload;
    // Only an address
    metrics.pushEvent({ event: "wallet.capabilities", isError: false, data: { delegateAddress: `${WALLET} (7702)` } });
    window.history.pushState({}, "", "/");

    expect(errorPayload?.customFields).toMatchObject({
      errorMessage: "Invalid account <address><address> of <address>",
      errorGroup: "Invalid account <hex><hex> of <address>",
      errorStackGroup: expect.stringContaining("Invalid account <hex><hex> of <address>"),
      errorKind: "unknown",
      errorFingerprint: expect.any(String),
      page: "/traders/<address>",
    });
    expect(eventPayload?.customFields).not.toHaveProperty("errorKind");
    expect(capabilitiesPayload?.customFields).toMatchObject({
      delegateAddress: DELEGATE,
      error: { delegateAddress: "<address>" },
    });
    const items = metrics.queue.slice(-6);
    expect(
      items
        .map((item) => item.payload)
        .filter((payload) => "url" in payload && payload.url?.endsWith("?network=arbitrum"))
    ).toHaveLength(6);
    expect(JSON.stringify(items)).not.toMatch(
      new RegExp(`${WALLET.slice(2, 10)}|${OTHER_WALLET.slice(-12)}|${SOLANA_WALLET.slice(1, 7)}|secret`, "i")
    );
  });

  it.each([
    ["encoded", "next=%2Ftrade%3Fsecret%3DabCd", "next=%XXXFtrade"],
    ["escaped", '{"u":"/trade?mode=a\\u0026secret=abCd"}', '{"u":"/trade?mode=a"}'],
  ])("drops the parameters of an %s URL from the error groups", (_, message, errorGroup) => {
    metrics.pushError(new Error(message), "scrubPersonalData.spec");
    const fields = metrics.queue.at(-1)?.payload.customFields;

    expect(fields?.errorGroup).toBe(errorGroup);
    expect(JSON.stringify(fields)).not.toMatch(/secret|abCd/);
  });

  it("groups an error of different Solana wallets as one", () => {
    const getFields = (wallet: string) => {
      const createError = (message: string) =>
        Object.assign(new Error(message), { stack: `Error: ${message}\n    at send (index.js:1:2)` });
      const error = Object.assign(createError(`Bad owner ${wallet}`), {
        parentError: createError(`Bad payer ${wallet}`),
      });
      metrics.pushError(error, "scrubPersonalData.spec");
      return metrics.queue.at(-1)?.payload.customFields;
    };
    const fields = getFields(SOLANA_WALLET);

    expect(fields).toMatchObject({
      errorGroup: "Bad owner <address>",
      errorStackHash: expect.any(String),
      parentError: { errorGroup: "Bad payer <address>" },
    });
    expect(getFields(SOLANA_USDC.replace("E", "F"))).toMatchObject({
      errorStackHash: fields?.errorStackHash,
      errorFingerprint: fields?.errorFingerprint,
      parentError: fields?.parentError,
    });
  });
});
