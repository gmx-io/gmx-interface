import { zeroAddress, zeroHash } from "viem";
import { beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";
import { WithdrawalSwapDisabledError } from "domain/synthetics/features/assertWithdrawalSwapEnabled";

import { createSourceChainGlvWithdrawalTxn } from "../createSourceChainGlvWithdrawalTxn";
import { createSourceChainWithdrawalTxn } from "../createSourceChainWithdrawalTxn";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
// BTC/USD [WBTC-USDC] and GLV [WBTC-USDC], only USDC can be bridged to Base
const BTC_POOL = "0x47c031236e19d024b42f8AE6780E44A573170703";
const BTC_GLV = "0xdF03EEd325b82bC1d4Db8b49c30ecc9E05104b96";
// WITHDRAWAL_SWAP_FEATURE_DISABLED keys of the Arbitrum handlers
const GM_SWITCH = "0x38006218cdad2192ad4a72bd1a2f7c9f7d16145add46797ba960b6dbf02c3405";
const GLV_SWITCH = "0x535c3b007d4ccf7536a306691bd79509c5ba15d54275ca7a90e21a68e9f4749f";

const chain = vi.hoisted(() => ({ switchesOn: [] as string[], failedReads: 0 }));
const steps = vi.hoisted(() => [] as string[]);

vi.mock("lib/wallets/walletConfig", () => ({
  getWagmiConfig: () => undefined,
  getPublicClientWithRpc: () => ({
    readContract: async ({ args: [key] }: { args: [string] }) => {
      if (chain.failedReads > 0) {
        chain.failedReads -= 1;
        throw new Error("RPC is unavailable");
      }
      steps.push("read");
      return chain.switchesOn.includes(key);
    },
  }),
}));
vi.mock("domain/multichain/assertCrossChainDepositWallet", () => ({ assertCrossChainDepositWallet: () => undefined }));
vi.mock("lib/wallets/signing", () => ({
  signTypedData: async () => {
    steps.push("sign");
    return zeroHash;
  },
}));
vi.mock("lib/transactions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/transactions")>()),
  sendWalletTransaction: async () => {
    steps.push("send");
    return { transactionHash: zeroHash };
  },
}));

function sell({ isGlv, swapPath }: { isGlv: boolean; swapPath: string[] }) {
  const send = (isGlv ? createSourceChainGlvWithdrawalTxn : createSourceChainWithdrawalTxn) as (
    params: object
  ) => Promise<unknown>;

  return send({
    chainId: ARBITRUM,
    srcChainId: SOURCE_BASE_MAINNET,
    signer: { address: ACCOUNT, getAddress: async () => ACCOUNT },
    transferRequests: { tokens: [], receivers: [], amounts: [] },
    tokenAmount: 10n ** 18n,
    params: {
      addresses: {
        receiver: ACCOUNT,
        callbackContract: zeroAddress,
        uiFeeReceiver: zeroAddress,
        market: BTC_POOL,
        glv: BTC_GLV,
        longTokenSwapPath: swapPath,
        shortTokenSwapPath: [],
      },
      minLongTokenAmount: 0n,
      minShortTokenAmount: 0n,
      shouldUnwrapNativeToken: false,
      callbackGasLimit: 0n,
      dataList: [],
    },
    fees: {
      executionFee: 1n,
      txnEstimatedComposeGas: 1n,
      txnEstimatedNativeFee: 1n,
      relayParamsPayload: {
        oracleParams: { tokens: [], providers: [], data: [] },
        tokenPermits: [],
        externalCalls: {
          sendTokens: [],
          sendAmounts: [],
          externalCallTargets: [],
          externalCallDataList: [],
          refundTokens: [],
          refundReceivers: [],
        },
        fee: { feeToken: zeroAddress, feeAmount: 1n, feeSwapPath: [] },
        userNonce: 0n,
        deadline: 1n,
        desChainId: BigInt(ARBITRUM),
        eip6492SignatureWrapperHash: zeroHash,
      },
    },
  });
}

beforeEach(() => {
  steps.length = 0;
  chain.switchesOn = [];
  chain.failedReads = 0;
});

const withSwap = [BTC_POOL];

it.each([
  { sale: "GM", isGlv: false, on: [], expected: ["read", "sign", "send"] },
  { sale: "GM", isGlv: false, on: [GLV_SWITCH], expected: ["read", "sign", "send"] },
  { sale: "GLV", isGlv: true, on: [], expected: ["read", "read", "sign", "send"] },
])("reads the switches before signing a $sale sale with a swap and sends it ($on on)", async (row) => {
  chain.switchesOn = row.on;

  await sell({ isGlv: row.isGlv, swapPath: withSwap });

  expect(steps).toEqual(row.expected);
});

it.each([
  { sale: "GM", isGlv: false, on: [GM_SWITCH] },
  { sale: "GLV", isGlv: true, on: [GM_SWITCH] },
  { sale: "GLV", isGlv: true, on: [GLV_SWITCH] },
])("does not sign or send a $sale sale with a swap when $on is on", async ({ isGlv, on }) => {
  chain.switchesOn = on;

  await expect(sell({ isGlv, swapPath: withSwap })).rejects.toBeInstanceOf(WithdrawalSwapDisabledError);

  expect(steps).not.toContain("sign");
  expect(steps).not.toContain("send");
});

it.each([{ isGlv: false }, { isGlv: true }])(
  "does not sign or send a sale with a swap when the switches can't be read (GLV: $isGlv)",
  async ({ isGlv }) => {
    chain.failedReads = Infinity;

    await expect(sell({ isGlv, swapPath: withSwap })).rejects.toThrow("RPC is unavailable");

    expect(steps).toEqual([]);
  }
);

it("sends the sale when the second try reads the switch", async () => {
  chain.failedReads = 1;

  await sell({ isGlv: false, swapPath: withSwap });

  expect(steps).toEqual(["read", "sign", "send"]);
});

it.each([{ isGlv: false }, { isGlv: true }])(
  "sends a sale without a swap whatever the switches say (GLV: $isGlv)",
  async ({ isGlv }) => {
    chain.switchesOn = [GM_SWITCH, GLV_SWITCH];
    chain.failedReads = Infinity;

    await sell({ isGlv, swapPath: [] });

    expect(steps).toEqual(["sign", "send"]);
  }
);
