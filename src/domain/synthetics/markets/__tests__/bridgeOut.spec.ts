import type { Provider } from "ethers";
import { encodeErrorResult, zeroAddress, zeroHash } from "viem";
import { expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";
import { toastCustomOrStargateError } from "domain/multichain/toastCustomOrStargateError";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { parseError } from "lib/errors";
import { getInsufficientFeeError } from "lib/errors/customErrors";
import { helperToast } from "lib/helperToast";
import "lib/monkeyPatching";
import { sendExpressTransaction } from "lib/transactions";
import type { ISigner } from "lib/transactions/iSigner";
import { abis } from "sdk/abis";
import { getTokenBySymbol, getWrappedToken } from "sdk/configs/tokens";
import { StatusCode } from "sdk/utils/express";
import { getEmptyBridgeFeeParams } from "sdk/utils/multichain/api";

import { createBridgeOutTxn } from "../createBridgeOutTxn";
import { getIsWntInsufficientForBridgeOut } from "../feeEstimation/stargateTransferFees";

vi.mock("lib/transactions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendExpressTransaction: vi.fn(),
}));

vi.mock("lib/helperToast", () => ({ helperToast: { error: vi.fn(), info: vi.fn() } }));

const ACCOUNT = "0xD2A54e7AFC36f6D09627c7c9ABdd033Ac3800613";
const WETH = getWrappedToken(ARBITRUM).address;
const USDC = getTokenBySymbol(ARBITRUM, "USDC").address;
const BRIDGE_FEE = 932056846347321n;
const BUFFERED_BRIDGE_FEE = 1211673900251517n;
const WETH_NETWORK_FEE = 60608268084000n;
const WITHDRAWN_WETH = 10n ** 16n;

const signTypedData = vi.fn(async () => "0x" + "11".repeat(65));
const simulate = vi.fn(async () => "0x");

const revertData = encodeErrorResult({
  abi: abis.CustomErrors,
  errorName: "InsufficientMultichainBalance",
  args: [ACCOUNT, WETH, 896111255926944n, 932056846347321n],
});

function bridgeOutGm() {
  return createBridgeOutTxn({
    chainId: ARBITRUM,
    srcChainId: SOURCE_BASE_MAINNET,
    account: ACCOUNT,
    signer: { address: ACCOUNT, signTypedData } as unknown as ISigner,
    provider: { call: simulate } as unknown as Provider,
    relayerFeeTokenAddress: WETH,
    relayerFeeAmount: WETH_NETWORK_FEE,
    params: {
      token: "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336",
      amount: 2717900000000000000n,
      minAmountOut: 0n,
      provider: zeroAddress,
      data: "0x",
      bridgeFee: getEmptyBridgeFeeParams(),
    },
    expressTxnParams: {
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
        fee: { feeToken: WETH, feeAmount: WETH_NETWORK_FEE, feeSwapPath: [] },
        desChainId: BigInt(ARBITRUM),
        userNonce: 0n,
        eip6492SignatureWrapperHash: zeroHash,
      },
    } as unknown as ExpressTxnParams,
  });
}

it.each([
  ["WETH", "both fees", BRIDGE_FEE + WETH_NETWORK_FEE, BUFFERED_BRIDGE_FEE, false],
  ["WETH", "1 wei less than both fees", BRIDGE_FEE + WETH_NETWORK_FEE - 1n, BUFFERED_BRIDGE_FEE, true],
  ["USDC", "the bridge fee but not its buffered quote", BRIDGE_FEE, BUFFERED_BRIDGE_FEE, false],
  ["USDC", "1 wei less than the bridge fee", BRIDGE_FEE - 1n, BUFFERED_BRIDGE_FEE, true],
  ["USDC", "nothing and the bridge fee is unknown", 0n, undefined, undefined],
  ["USDC", "an unknown amount", undefined, BUFFERED_BRIDGE_FEE, undefined],
  ["USDC", "nothing and there is no bridge fee", 0n, 0n, false],
  [
    "USDC",
    "the withdrawn WETH and the bridge fee",
    WITHDRAWN_WETH + BRIDGE_FEE,
    BUFFERED_BRIDGE_FEE,
    false,
    WITHDRAWN_WETH,
  ],
  [
    "USDC",
    "1 wei less than the withdrawn WETH and the bridge fee",
    WITHDRAWN_WETH + BRIDGE_FEE - 1n,
    BUFFERED_BRIDGE_FEE,
    true,
    WITHDRAWN_WETH,
  ],
] as const)(
  "network fee in %s, the GMX Account holds %s TRD-401",
  (gasPaymentTokenSymbol, _, gmxAccountBalance, bufferedNativeFee, expected, bridgedWntAmount?: bigint) => {
    expect(
      getIsWntInsufficientForBridgeOut({
        chainId: ARBITRUM,
        tokensData: {
          [WETH]: {
            ...getWrappedToken(ARBITRUM),
            prices: { minPrice: 1n, maxPrice: 1n },
            gmxAccountBalance,
            walletBalance: 10n ** 18n,
          },
        },
        bufferedNativeFee,
        bridgedWntAmount,
        gasPaymentParams:
          gasPaymentTokenSymbol === "WETH"
            ? { gasPaymentTokenAddress: WETH, gasPaymentTokenAmount: WETH_NETWORK_FEE }
            : { gasPaymentTokenAddress: USDC, gasPaymentTokenAmount: 182130n },
      })
    ).toBe(expected);
  }
);

it("rejects with the relay's revert when the relay refuses a signed withdrawal TRD-401", async () => {
  vi.mocked(sendExpressTransaction).mockResolvedValue({
    taskId: "task",
    wait: async () => ({
      status: "failed",
      transactionHash: undefined,
      blockNumber: undefined,
      relayStatus: { taskId: "task", statusCode: StatusCode.Rejected, message: "simulation reverted", revertData },
    }),
  });

  const error = await bridgeOutGm().catch((e) => e);

  expect(parseError(error)?.contractError).toBe("InsufficientMultichainBalance");
});

it("doesn't ask for a signature when WETH no longer covers the fees at submit TRD-401", async () => {
  signTypedData.mockClear();
  simulate.mockRejectedValueOnce(Object.assign(new Error("execution reverted"), { data: revertData }));

  const error = await bridgeOutGm().catch((e) => e);

  expect(getInsufficientFeeError(parseError(error))).toEqual({ isErrorMatched: true, tokenAddress: WETH });
  expect(signTypedData).not.toHaveBeenCalled();
});

it("says the outcome is unknown instead of failed when the relay gives no final answer TRD-401", async () => {
  vi.mocked(sendExpressTransaction).mockResolvedValue({
    taskId: "task",
    wait: async () => {
      throw new Error("Relay task task did not resolve: pending");
    },
  });

  const error = await bridgeOutGm().catch((e) => e);
  toastCustomOrStargateError(ARBITRUM, error, { defaultMessage: "Withdrawal failed" });

  expect(helperToast.error).not.toHaveBeenCalled();
  expect(helperToast.info).toHaveBeenCalledWith("Transaction status unknown. Check your balance before retrying.", {
    autoClose: false,
  });
});
