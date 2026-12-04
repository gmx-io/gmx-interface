import { describe, expect, it } from "vitest";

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
const TX_HASH = "0x8a3c9f6d2b1e4f5a6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f901a2b3c4";
const TRANSFER_CALLDATA = `0xa9059cbb000000000000000000000000${WALLET.slice(2)}0000000000000000000000000000000000000000000000000de0b6b3a7640000`;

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
    ["cut-off address", `${WALLET.slice(0, 12)}`, "<data>"],
    [
      "source-chain token, unchecksummed config entry and Multicall3",
      `${BASE_USDC} ${AVALANCHE_REFERRAL_STORAGE} ${MULTICALL3}`,
      `${BASE_USDC} ${AVALANCHE_REFERRAL_STORAGE} ${MULTICALL3}`,
    ],
    [
      "selector and bare build hash",
      "selector 0xa9059cbb build 5bd436f97e61f01bdc6ac724ef813dd4dbbe0adb",
      "selector 0xa9059cbb build 5bd436f97e61f01bdc6ac724ef813dd4dbbe0adb",
    ],
  ])("%s", (_, input, expected) => {
    expect(scrubPersonalData(input)).toBe(expected);
  });

  it("scrubs nested report data and keeps other values", () => {
    expect(
      scrubPersonalData({
        errorSource: "signing.chainSwapRestore",
        data: {
          chainId: 42161,
          address: WALLET,
          [WALLET]: "balance",
          [OTHER_WALLET]: "allowance",
        },
        contractErrorArgs: [WALLET, USDC],
        cause: Object.assign(new Error("Execution reverted"), { details: `from ${WALLET}` }),
        isUserError: false,
      })
    ).toEqual({
      errorSource: "signing.chainSwapRestore",
      data: { chainId: 42161, address: "<address>", "<address>": "balance", "<address> #2": "allowance" },
      contractErrorArgs: ["<address>", USDC],
      cause: { details: "from <address>" },
      isUserError: false,
    });
  });

  it("keeps the wallet out of every field of a reported error", () => {
    metrics.pushError(new Error(`Invalid account ${WALLET}${OTHER_WALLET}`), "scrubPersonalData.spec");

    const payload = metrics.queue.findLast((item) => item.type === "event")?.payload;

    expect(payload?.customFields).toMatchObject({
      errorMessage: "Invalid account <address><address>",
      errorGroup: "Invalid account <hex><hex>",
    });
    expect(JSON.stringify(payload)).not.toMatch(new RegExp(`${WALLET.slice(2)}|${OTHER_WALLET.slice(-12)}`, "i"));
  });
});
