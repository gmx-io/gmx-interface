import { zeroAddress, zeroHash } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";
import { WithdrawalSwapDisabledError } from "domain/synthetics/features/assertWithdrawalSwapEnabled";

import { createMultichainGlvWithdrawalTxn } from "../createMultichainGlvWithdrawalTxn";
import { createMultichainWithdrawalTxn } from "../createMultichainWithdrawalTxn";
import { createSourceChainGlvWithdrawalTxn } from "../createSourceChainGlvWithdrawalTxn";
import { createSourceChainWithdrawalTxn } from "../createSourceChainWithdrawalTxn";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
// BTC/USD [WBTC-USDC] and GLV [WBTC-USDC], only USDC can be bridged to Base
const BTC_POOL = "0x47c031236e19d024b42f8AE6780E44A573170703";
const BTC_GLV = "0xdF03EEd325b82bC1d4Db8b49c30ecc9E05104b96";
// WITHDRAWAL_SWAP_FEATURE_DISABLED keys of the Arbitrum handlers
const GM_SWITCH = "0x38006218cdad2192ad4a72bd1a2f7c9f7d16145add46797ba960b6dbf02c3405";
const GLV_SWITCH = "0x535c3b007d4ccf7536a306691bd79509c5ba15d54275ca7a90e21a68e9f4749f";

const chain = vi.hoisted(() => ({ switchesOn: [] as string[], failedReads: 0, isHanging: false }));
const steps = vi.hoisted(() => [] as string[]);

vi.mock("lib/wallets/walletConfig", () => ({
  getWagmiConfig: () => undefined,
  getPublicClientWithRpc: () => ({
    readContract: async ({ args: [key] }: { args: [string] }) => {
      if (chain.isHanging) {
        await new Promise(() => undefined);
      }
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
  sendExpressTransaction: async () => {
    steps.push("send");
    return { taskId: "1" };
  },
}));

const SENDERS = {
  "another chain": { gm: createSourceChainWithdrawalTxn, glv: createSourceChainGlvWithdrawalTxn },
  "the GMX Account": { gm: createMultichainWithdrawalTxn, glv: createMultichainGlvWithdrawalTxn },
};

const relayParamsPayload = {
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
};

function sell({
  from,
  isGlv,
  swapPath,
  shortTokenSwapPath = [],
}: {
  from: string;
  isGlv: boolean;
  swapPath: string[];
  shortTokenSwapPath?: string[];
}) {
  const send = SENDERS[from as keyof typeof SENDERS][isGlv ? "glv" : "gm"] as (params: object) => Promise<unknown>;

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
        shortTokenSwapPath,
      },
      minLongTokenAmount: 0n,
      minShortTokenAmount: 0n,
      shouldUnwrapNativeToken: false,
      executionFee: 1n,
      callbackGasLimit: 0n,
      dataList: [],
    },
    fees: { executionFee: 1n, txnEstimatedComposeGas: 1n, txnEstimatedNativeFee: 1n, relayParamsPayload },
    expressTxnParams: {
      gasPaymentParams: { relayerFeeAmount: 1n, relayerFeeTokenAddress: zeroAddress },
      relayParamsPayload,
    },
  });
}

const withSwap = [BTC_POOL];

describe.each(Object.keys(SENDERS))("sale from %s", (from) => {
  beforeEach(() => {
    steps.length = 0;
    chain.switchesOn = [];
    chain.failedReads = 0;
    chain.isHanging = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { sale: "GM", isGlv: false, on: "no switch", switchesOn: [], expected: ["read", "sign", "send"] },
    { sale: "GM", isGlv: false, on: "the GLV switch", switchesOn: [GLV_SWITCH], expected: ["read", "sign", "send"] },
    { sale: "GLV", isGlv: true, on: "no switch", switchesOn: [], expected: ["read", "read", "sign", "send"] },
  ])("reads the switches, then signs and sends $sale with a swap while $on is on", async (row) => {
    chain.switchesOn = row.switchesOn;

    await sell({ from, isGlv: row.isGlv, swapPath: withSwap });

    expect(steps).toEqual(row.expected);
  });

  it.each([
    { sale: "GM", isGlv: false, on: "the GM switch", switchesOn: [GM_SWITCH] },
    { sale: "GLV", isGlv: true, on: "the GM switch", switchesOn: [GM_SWITCH] },
    { sale: "GLV", isGlv: true, on: "the GLV switch", switchesOn: [GLV_SWITCH] },
  ])("does not sign or send $sale with a swap while $on is on", async ({ isGlv, switchesOn }) => {
    chain.switchesOn = switchesOn;

    await expect(sell({ from, isGlv, swapPath: withSwap })).rejects.toBeInstanceOf(WithdrawalSwapDisabledError);

    expect(steps).not.toContain("sign");
    expect(steps).not.toContain("send");
  });

  it.each([
    { sale: "GM", isGlv: false },
    { sale: "GLV", isGlv: true },
  ])(
    "does not sign or send $sale while the GM switch is on when only the short token is swapped",
    async ({ isGlv }) => {
      chain.switchesOn = [GM_SWITCH];

      await expect(sell({ from, isGlv, swapPath: [], shortTokenSwapPath: withSwap })).rejects.toBeInstanceOf(
        WithdrawalSwapDisabledError
      );

      expect(steps).not.toContain("sign");
      expect(steps).not.toContain("send");
    }
  );

  it.each([
    { sale: "GM", isGlv: false },
    { sale: "GLV", isGlv: true },
  ])("does not sign or send $sale with a swap when the switches can't be read", async ({ isGlv }) => {
    chain.failedReads = Infinity;

    await expect(sell({ from, isGlv, swapPath: withSwap })).rejects.toThrow("RPC is unavailable");

    expect(steps).toEqual([]);
  });

  it.each([
    { sale: "GM", isGlv: false },
    { sale: "GLV", isGlv: true },
  ])("does not sign or send $sale with a swap when the switches don't answer in 12 s", async ({ isGlv }) => {
    vi.useFakeTimers();
    chain.isHanging = true;
    let error: Error | undefined;
    sell({ from, isGlv, swapPath: withSwap }).catch((e) => (error = e));

    await vi.advanceTimersByTimeAsync(11_900);
    expect(error).toBeUndefined();

    await vi.advanceTimersByTimeAsync(200);
    expect(error?.message).toContain("timeout");
    expect(steps).toEqual([]);
  });

  it("sends when the second try reads the switch", async () => {
    chain.failedReads = 1;

    await sell({ from, isGlv: false, swapPath: withSwap });

    expect(steps).toEqual(["read", "sign", "send"]);
  });

  it.each([
    { sale: "GM", isGlv: false },
    { sale: "GLV", isGlv: true },
  ])("sends $sale without a swap without reading the switches", async ({ isGlv }) => {
    chain.switchesOn = [GM_SWITCH, GLV_SWITCH];

    await sell({ from, isGlv, swapPath: [] });

    expect(steps).toEqual(["sign", "send"]);
  });
});
