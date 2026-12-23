import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { makeError } from "ethers";
import { ReactNode, createElement, isValidElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM, AVALANCHE, SOURCE_BASE_MAINNET, SOURCE_ETHEREUM_MAINNET } from "config/chains";
import { ValidationBannerErrorName } from "domain/synthetics/trade/utils/validation";
import { CustomError, extendError, parseError } from "lib/errors";
import { getIsRelayUnavailableError } from "lib/errors/customErrors";
import { expandDecimals } from "lib/numbers";
import { getTokenBySymbol } from "sdk/configs/tokens";
import { TxErrorType } from "sdk/utils/errors/transactionsErrors";
import { GmxRelayError } from "sdk/utils/express";

import {
  getDebugErrorMessage,
  getInsufficientBalanceToastBanner,
  getInsufficientExecutionFeeToastContent,
  getTxnErrorToast,
} from "./errorToasts";
import { InsufficientNativeTokenBalanceMessage, InsufficientSourceChainNativeTokenBalanceMessage } from "./gasErrors";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const WETH = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
const GM_TOKEN = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const GLV_TOKEN = "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9";

const renderText = (content: ReactNode) => render(createElement(I18nProvider, { i18n }, content)).container.textContent;

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(cleanup);

describe("getDebugErrorMessage", () => {
  it("carries the taskId so the user can copy it out of a failure", () => {
    const message = getDebugErrorMessage({ errorMessage: "boom", data: { taskId: "0xabc" } });

    expect(message).toContain("boom");
    expect(message).toContain("0xabc");
  });

  it("shows the taskId even when there is no message to go with it", () => {
    expect(getDebugErrorMessage({ data: { taskId: "0xabc" } })).toContain("0xabc");
  });

  it("falls back to the trace id when the request never became a task", () => {
    const message = getDebugErrorMessage({ errorMessage: "refused", data: { traceId: "tr-1" } });

    expect(message).toContain("refused");
    expect(message).toContain("tr-1");
  });

  it("shows both when both are known", () => {
    const message = getDebugErrorMessage({ data: { taskId: "0xabc", traceId: "tr-1" } });

    expect(message).toContain("0xabc");
    expect(message).toContain("tr-1");
  });

  it("keeps the contract error and its arguments", () => {
    const message = getDebugErrorMessage({
      contractError: "InsufficientExecutionFee",
      contractErrorArgs: [1200, 1000],
      errorMessage: "boom",
    });

    expect(message).toContain("InsufficientExecutionFee");
    expect(message).toContain("1200");
  });

  it("lists the argument values of a contract error decoded by name", () => {
    const message = getDebugErrorMessage({
      contractError: "UnableToWithdrawCollateral",
      contractErrorArgs: { estimatedRemainingCollateralUsd: 90n },
      errorMessage: "boom",
    });

    expect(message).toBe("UnableToWithdrawCollateral [90] boom");
  });

  it("is unchanged when no task is involved", () => {
    expect(getDebugErrorMessage({ errorMessage: "boom" })).toBe("boom");
    expect(getDebugErrorMessage(undefined)).toBeUndefined();
  });
});

const ERC20_BALANCE_REVERT = { errorMessage: "execution reverted: ERC20: transfer amount exceeds balance" };

const WALLET_FEE_BANNER = {
  kind: "fee",
  validationBannerErrorName: ValidationBannerErrorName.insufficientWalletGasTokenBalance,
  gasPaymentTokenAddress: USDC,
};

describe("getInsufficientBalanceToastBanner", () => {
  it("names the collateral token from the revert instead of the configured gas token", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: { contractError: "InsufficientMultichainBalance", contractErrorArgs: [ACCOUNT, WETH, 0n, 1n] },
        expressTxn: { gasPaymentTokenAddress: USDC, isGmxAccount: true },
      })
    ).toEqual({ kind: "payToken", isGmxAccount: true, tokenAddress: WETH });
  });

  it("keeps the fee banner when the revert names the gas token itself", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: { contractError: "InsufficientMultichainBalance", contractErrorArgs: [ACCOUNT, USDC, 0n, 1n] },
        expressTxn: { gasPaymentTokenAddress: USDC, isGmxAccount: true },
      })
    ).toEqual({
      kind: "fee",
      validationBannerErrorName: ValidationBannerErrorName.insufficientGmxAccountCurrentGasTokenBalance,
      gasPaymentTokenAddress: USDC,
    });
  });

  it("falls back to the configured gas token when the revert names a token outside the token config", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: { contractError: "InsufficientMultichainBalance", contractErrorArgs: [ACCOUNT, ACCOUNT, 0n, 1n] },
        expressTxn: { gasPaymentTokenAddress: USDC, isGmxAccount: true },
      })
    ).toEqual({
      kind: "fee",
      validationBannerErrorName: ValidationBannerErrorName.insufficientGmxAccountCurrentGasTokenBalance,
      gasPaymentTokenAddress: USDC,
    });
  });

  it.each([
    ["GM", GM_TOKEN],
    ["GLV", GLV_TOKEN],
  ])("names %s when the revert says the GMX Account is short of it TRD-401", (tokenSymbol, tokenAddress) => {
    const { errorContent } = getTxnErrorToast(
      ARBITRUM,
      { contractError: "InsufficientMultichainBalance", contractErrorArgs: [ACCOUNT, tokenAddress, 0n, 1n] },
      { expressTxn: { gasPaymentTokenAddress: USDC, isGmxAccount: true, payTokenAddresses: [tokenAddress] } }
    );

    expect(renderText(errorContent)).toContain(`Insufficient ${tokenSymbol} in GMX Account`);
  });

  it("blames the gas token for a bare ERC20 revert when the transaction pulls nothing else", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: ERC20_BALANCE_REVERT,
        expressTxn: { gasPaymentTokenAddress: USDC, isGmxAccount: false, payTokenAddresses: [USDC] },
      })
    ).toEqual(WALLET_FEE_BANNER);
  });

  it("names the collateral token when its balance is the only one that cannot cover the transaction", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: ERC20_BALANCE_REVERT,
        expressTxn: {
          gasPaymentTokenAddress: WETH,
          isGmxAccount: false,
          payTokenAddresses: [USDC, WETH],
          possiblyInsufficientTokenAddresses: [USDC],
        },
      })
    ).toEqual({ kind: "payToken", isGmxAccount: false, tokenAddress: USDC });
  });

  it("names the gas token when its balance is the only one that cannot cover the transaction", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: ERC20_BALANCE_REVERT,
        expressTxn: {
          gasPaymentTokenAddress: USDC,
          isGmxAccount: false,
          payTokenAddresses: [WETH, USDC],
          possiblyInsufficientTokenAddresses: [USDC],
        },
      })
    ).toEqual(WALLET_FEE_BANNER);
  });

  it("does not guess between the collateral and the gas token when the balances do not settle it", () => {
    const expressTxn = { gasPaymentTokenAddress: WETH, isGmxAccount: false, payTokenAddresses: [USDC, WETH] };

    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: ERC20_BALANCE_REVERT,
        expressTxn: { ...expressTxn, possiblyInsufficientTokenAddresses: [] },
      })
    ).toEqual({ kind: "unknown", isGmxAccount: false, gasPaymentTokenAddress: WETH, payTokenAddresses: [USDC] });

    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: ERC20_BALANCE_REVERT,
        expressTxn: { ...expressTxn, possiblyInsufficientTokenAddresses: [USDC, WETH] },
      })
    ).toEqual({ kind: "unknown", isGmxAccount: false, gasPaymentTokenAddress: WETH, payTokenAddresses: [USDC] });
  });

  it.each([
    {
      name: "the wallet",
      isGmxAccount: false,
      bannerName: ValidationBannerErrorName.insufficientWalletGasAndNativeTokenBalance,
    },
    {
      name: "a GMX Account",
      isGmxAccount: true,
      bannerName: ValidationBannerErrorName.insufficientGmxAccountCurrentGasTokenBalance,
    },
  ])("suggests the native token as a way to pay the fee only from $name TRD-323", ({ isGmxAccount, bannerName }) => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: ERC20_BALANCE_REVERT,
        expressTxn: {
          gasPaymentTokenAddress: USDC,
          isGmxAccount,
          payTokenAddresses: [USDC],
          shouldSuggestNativeToken: true,
        },
      })
    ).toEqual({ ...WALLET_FEE_BANNER, validationBannerErrorName: bannerName });
  });

  it("treats NotEnoughFunds on the Express path as a gas token shortfall, not a native one", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: { txErrorType: TxErrorType.NotEnoughFunds },
        expressTxn: { gasPaymentTokenAddress: USDC, isGmxAccount: false },
      })
    ).toEqual(WALLET_FEE_BANNER);
  });

  it("leaves NotEnoughFunds to the native banner when the transaction was not Express", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: { txErrorType: TxErrorType.NotEnoughFunds },
        expressTxn: undefined,
      })
    ).toBeUndefined();
  });

  it("ignores unrelated contract errors", () => {
    expect(
      getInsufficientBalanceToastBanner({
        chainId: ARBITRUM,
        errorData: { contractError: "OrderNotFound", contractErrorArgs: ["0xkey"] },
        expressTxn: { gasPaymentTokenAddress: USDC, isGmxAccount: true },
      })
    ).toBeUndefined();
  });
});

describe("getTxnErrorToast NotEnoughFunds", () => {
  it("renders the native banner for a settlement chain", () => {
    const { errorContent } = getTxnErrorToast(ARBITRUM, { txErrorType: TxErrorType.NotEnoughFunds }, {});

    expect(isValidElement(errorContent) && errorContent.type).toBe(InsufficientNativeTokenBalanceMessage);
  });

  it("renders the source chain banner instead of the native one for a source chain id", () => {
    const { errorContent } = getTxnErrorToast(SOURCE_BASE_MAINNET, { txErrorType: TxErrorType.NotEnoughFunds }, {});

    expect(isValidElement(errorContent) && errorContent.type).toBe(InsufficientSourceChainNativeTokenBalanceMessage);
  });
});

describe("getTxnErrorToast", () => {
  it("names the gas token and the chain's native token in the wallet fee toast TRD-323", () => {
    const avalancheUsdc = getTokenBySymbol(AVALANCHE, "USDC").address;
    const { errorContent } = getTxnErrorToast(AVALANCHE, ERC20_BALANCE_REVERT, {
      expressTxn: {
        gasPaymentTokenAddress: avalancheUsdc,
        isGmxAccount: false,
        payTokenAddresses: [avalancheUsdc],
        shouldSuggestNativeToken: true,
      },
    });

    expect(renderText(createElement(MemoryRouter, null, errorContent))).toContain(
      "Not enough USDC or AVAX in your wallet to pay the network fee. Swap or bridge USDC or AVAX."
    );
  });

  it("explains a decrease that the order simulation rejects for the leverage reason", () => {
    const simulationError = extendError(
      new CustomError({
        name: "LiquidatablePosition",
        message: "{}",
        args: {
          reason: "min collateral for leverage",
          remainingCollateralUsd: expandDecimals(90, 30),
          minCollateralUsd: expandDecimals(5, 30),
          minCollateralUsdForLeverage: expandDecimals(120, 30),
        },
      }),
      { errorContext: "simulation" }
    );

    const { errorContent } = getTxnErrorToast(ARBITRUM, parseError(simulationError), { isDecrease: true });

    // formatUsd separates the sign with a non-breaking space, so match on the shape
    expect(errorContent).toMatch(
      /^The remaining position would exceed the maximum allowed leverage\. Close a larger part, withdraw less, or add margin first\. Remaining margin: \$\s?90\.00, required: \$\s?120\.00$/
    );
  });
});

describe("getTxnErrorToast wallet errors", () => {
  const sendTransactionError = (error: { code?: number; message: string }) =>
    makeError("could not coalesce error", "UNKNOWN_ERROR", {
      error,
      payload: { id: 3, jsonrpc: "2.0", method: "eth_sendTransaction", params: [] },
    });

  it("explains a wallet request that expired before it was confirmed PRO-3577", () => {
    const walletError = sendTransactionError({ message: "Request expired. Please try again." });

    const { errorContent } = getTxnErrorToast(SOURCE_ETHEREUM_MAINNET, parseError(walletError), {
      defaultMessage: "Deposit failed",
    });

    expect(errorContent).toBe("Wallet request expired. Try again and confirm in your wallet");
  });

  it.each([
    {
      name: "MetaMask revert on gas estimation",
      error: makeError("missing revert data", "CALL_EXCEPTION", {
        action: "estimateGas",
        data: null,
        reason: null,
        transaction: { to: null, data: "0x" },
        invocation: null,
        revert: null,
        info: {
          error: {
            code: -32603,
            message: "Internal JSON-RPC error.",
            data: { code: 3, message: "execution reverted" },
          },
        },
      }),
      setIsSettingsVisible: undefined,
      shows: "Deposit failed",
      hides: "RPC error",
    },
    {
      name: "node revert in a flow with settings",
      error: sendTransactionError({ code: -32000, message: "execution reverted" }),
      setIsSettingsVisible: vi.fn(),
      shows: "Deposit failed",
      hides: "RPC error",
    },
    {
      name: "Besu revert, capitalized",
      error: sendTransactionError({ code: -32000, message: "Execution reverted" }),
      setIsSettingsVisible: undefined,
      shows: "Deposit failed",
      hides: "RPC error",
    },
    {
      name: "wallet RPC failure in a flow without settings",
      error: sendTransactionError({ code: -32603, message: "Internal JSON-RPC error." }),
      setIsSettingsVisible: undefined,
      shows: "Update your wallet's RPC via chainlist.org",
      hides: "Express Trading",
    },
    {
      name: "wallet RPC failure in a flow with settings",
      error: sendTransactionError({ code: -32603, message: "Internal JSON-RPC error." }),
      setIsSettingsVisible: vi.fn(),
      shows: "Express Trading",
      hides: "Deposit failed",
    },
  ])("tells a contract revert from an RPC failure: $name PRO-3577", ({ error, setIsSettingsVisible, shows, hides }) => {
    const { errorContent } = getTxnErrorToast(SOURCE_ETHEREUM_MAINNET, parseError(error), {
      defaultMessage: "Deposit failed",
      setIsSettingsVisible,
    });

    const text = renderText(errorContent);

    expect(text).toContain(shows);
    expect(text).not.toContain(hides);
  });
});

describe("getTxnErrorToast relay failures", () => {
  it.each([
    {
      name: "relay down, order update paid from the wallet",
      error: new GmxRelayError("GMX Relay /v1/relay/submit failed: Internal Server Error", 503),
      isGmxAccount: false,
      defaultMessage: "Order update failed",
      shows:
        "Order update failedExpress relayer is temporarily unavailable.Try again shortly or switch to Classic Trading in settings",
    },
    {
      name: "relay unreachable, order paid from GMX Account",
      error: new GmxRelayError("GMX Relay request failed: Failed to fetch"),
      isGmxAccount: true,
      shows: "Express relayer is temporarily unavailable. Try again shortly",
      hides: "Classic",
    },
    {
      name: "relay refuses the order",
      error: new GmxRelayError("GMX Relay /v1/relay/submit failed: The relay rejected this operation.", 400),
      isGmxAccount: false,
      shows: "Transaction failed",
      hides: "relayer",
    },
  ])("names a relayer outage: $name PRO-4548", ({ error, isGmxAccount, defaultMessage, shows, hides }) => {
    const { errorContent } = getTxnErrorToast(ARBITRUM, parseError(error), {
      defaultMessage,
      isRelayUnavailable: getIsRelayUnavailableError(error),
      setIsSettingsVisible: vi.fn(),
      expressTxn: { gasPaymentTokenAddress: USDC, isGmxAccount },
    });

    const text = renderText(errorContent);

    expect(text).toContain(shows);
    expect(text).toContain("Show error");

    if (hides) {
      expect(text).not.toContain(hides);
    }
  });
});

describe("getInsufficientExecutionFeeToastContent", () => {
  const renderToast = (p: {
    minExecutionFee: bigint;
    executionFee: bigint;
    gasLimit: bigint | undefined;
    executionFeeBufferBps: number;
    expressOrdersEnabled: boolean;
    spikeBufferGasPrice?: bigint;
    spikeBufferLimit?: "balance" | "allowance" | "swap";
    isExpress?: boolean;
    editGasEstimate?: { gasPrice: bigint; gasLimit: bigint };
  }) =>
    renderText(
      getInsufficientExecutionFeeToastContent({
        minExecutionFee: p.minExecutionFee,
        executionFee: p.executionFee,
        chainId: ARBITRUM,
        executionFeeBufferBps: p.executionFeeBufferBps,
        isExpress: p.isExpress ?? false,
        estimatedExecutionFee: p.gasLimit === undefined ? undefined : p.executionFee,
        estimatedExecutionGasLimit: p.gasLimit,
        editGasEstimate: p.editGasEstimate,
        txUrl: undefined,
        errorMessage: undefined,
        shouldOfferExpress: !p.expressOrdersEnabled,
        expressOrdersEnabled: p.expressOrdersEnabled,
        spikeBufferGasPrice: p.spikeBufferGasPrice,
        spikeBufferLimit: p.spikeBufferLimit,
        setIsSettingsVisible: vi.fn(),
      })
    )?.replace(/\s+/g, " ");

  // reverted Arbitrum wallet transactions; the contract accepts the fee at the suggested buffer
  it.each([
    {
      name: "Express on, the fee carries its extra 10%",
      minExecutionFee: 542809832108922n,
      executionFee: 322046945539200n,
      gasLimit: 4126014n,
      executionFeeBufferBps: 13000,
      expressOrdersEnabled: true,
      shows: "buffer to 402%",
    },
    {
      name: "Express retry recalculates the spike at the suggested gas price",
      minExecutionFee: 80_000_000n * 3_000_000n,
      executionFee: 65_800_000n * 3_000_000n,
      gasLimit: 3_000_000n,
      executionFeeBufferBps: 3000,
      expressOrdersEnabled: true,
      isExpress: true,
      spikeBufferGasPrice: 37_800_000n,
      shows: "buffer to 65%",
    },
    {
      name: "Express retry reaches the 0.2 gwei spike cap",
      minExecutionFee: 400_000_000n * 3_000_000n,
      executionFee: 329_000_000n * 3_000_000n,
      gasLimit: 3_000_000n,
      executionFeeBufferBps: 3000,
      expressOrdersEnabled: true,
      isExpress: true,
      spikeBufferGasPrice: 189_000_000n,
      shows: "buffer to 95%",
    },
    {
      name: "the 3x minimum keeps the spike capped on retry",
      minExecutionFee: 315_000_000n * 3_000_000n,
      executionFee: 310_000_000n * 3_000_000n,
      gasLimit: 3_000_000n,
      executionFeeBufferBps: 0,
      expressOrdersEnabled: true,
      isExpress: true,
      spikeBufferGasPrice: 200_000_000n,
      shows: "buffer to 10%",
    },
    {
      name: "the 3x minimum drops below the cap on retry",
      minExecutionFee: 300_100_001n * 3_000_000n,
      executionFee: 300_100_000n * 3_000_000n,
      gasLimit: 3_000_000n,
      executionFeeBufferBps: 0,
      expressOrdersEnabled: true,
      isExpress: true,
      spikeBufferGasPrice: 200_000_000n,
      shows: "buffer to 35%",
    },
    {
      name: "Express off",
      minExecutionFee: 443001007262658n,
      executionFee: 231509167336200n,
      gasLimit: 4122417n,
      executionFeeBufferBps: 3000,
      expressOrdersEnabled: false,
      shows: "buffer to 290%",
    },
  ])("suggests a buffer that covers the failed transaction: $name TRD-37", ({ shows, ...p }) => {
    expect(renderToast(p)).toContain(shows);
  });

  it.each([
    ["balance", "Add more of the gas payment token"],
    ["allowance", "Approve again or reduce the amount"],
    ["swap", "Try again in a few minutes"],
  ] as const)("does not suggest raising a buffer limited by %s", (spikeBufferLimit, suggestion) => {
    const text = renderToast({
      minExecutionFee: 80_000_000n * 3_000_000n,
      executionFee: 36_300_000n * 3_000_000n,
      gasLimit: 3_000_000n,
      executionFeeBufferBps: 3000,
      expressOrdersEnabled: true,
      isExpress: true,
      spikeBufferGasPrice: 8_300_000n,
      spikeBufferLimit,
    });
    expect(text).toContain(suggestion);
    expect(text).not.toContain("in settings");
  });

  it("shows no empty buffer value without the fee estimate TRD-37", () => {
    const text = renderToast({
      minExecutionFee: 542809832108922n,
      executionFee: 322046945539200n,
      gasLimit: undefined,
      executionFeeBufferBps: 3000,
      expressOrdersEnabled: true,
    });

    expect(text).toContain("Increase the max network fee buffer in settings");
  });

  // reverted Arbitrum fork transactions; the relay row reuses the second one
  it.each([
    {
      name: "Express off, suggests Express or a retry",
      minExecutionFee: 2148933256218000n,
      executionFee: 232398813083400n,
      gasLimit: 4130991n,
      expressOrdersEnabled: false,
      shows: "Or try again in a few minutes.",
      hides: "buffer to",
    },
    {
      name: "Express on and the order sent as a Classic transaction, suggests a retry",
      minExecutionFee: 2842467472194000n,
      executionFee: 318438451071600n,
      gasLimit: 5464203n,
      expressOrdersEnabled: true,
      shows: "Try again in a few minutes.",
      hides: "Express Trading",
    },
    {
      name: "Express relay failure, keeps the buffer hint",
      minExecutionFee: 2842467472194000n,
      executionFee: 318438451071600n,
      gasLimit: 5464203n,
      expressOrdersEnabled: true,
      isExpress: true,
      shows: "buffer to",
      hides: "Try again",
    },
  ])("a buffer above the settings limit: $name TRD-334", ({ shows, hides, ...p }) => {
    const text = renderToast({ ...p, executionFeeBufferBps: 3000 });

    expect(text).toContain(shows);
    expect(text).not.toContain(hides);
  });

  // Arbitrum Classic: 10,000,000 wei base gas price plus a 30,000,000 wei allowance.
  it.each([
    { bufferBps: 3000, expressOn: false, paidPrice: 43_000_000n, minPrice: 139_500_000n, shows: "buffer to 1000%" },
    { bufferBps: 3000, expressOn: false, paidPrice: 43_000_000n, minPrice: 139_501_000n, shows: "Or try again" },
    { bufferBps: 3000, expressOn: true, paidPrice: 44_000_000n, minPrice: 140_000_000n, shows: "buffer to 995%" },
    { bufferBps: 0, expressOn: false, paidPrice: 40_000_000n, minPrice: 139_501_000n, shows: "Or try again" },
    { bufferBps: 0, expressOn: false, paidPrice: 40_000_000n, minPrice: 139_500_000n, shows: "buffer in settings" },
  ])("suggests $shows at gas price $minPrice, buffer $bufferBps bps and Express $expressOn TRD-334", (row) => {
    const gasLimit = 4_000_000n;
    const text = renderToast({
      minExecutionFee: row.minPrice * gasLimit,
      executionFee: row.paidPrice * gasLimit,
      gasLimit,
      executionFeeBufferBps: row.bufferBps,
      expressOrdersEnabled: row.expressOn,
    });

    expect(text).toContain(row.shows);
  });

  it.each([
    { storedFee: 4_123_486n * 1_000_000_000n, topUp: 4_123_486n * 330_000_000n },
    { storedFee: 4_123_486n * 2_500_000_000n, topUp: 0n },
  ])(
    "keeps the settings hint up to 1000% for a Classic edit with a $topUp wei top-up TRD-334",
    ({ storedFee, topUp }) => {
      const gasLimit = 4_123_486n;
      const edit = {
        executionFee: storedFee + topUp,
        gasLimit: undefined,
        executionFeeBufferBps: 3000,
        expressOrdersEnabled: false,
        editGasEstimate: { gasPrice: 1_330_000_000n, gasLimit },
      };

      for (const price of [10_970_000_000n, 10_980_000_000n]) {
        expect(renderToast({ ...edit, minExecutionFee: price * gasLimit })).toContain("buffer in settings");
      }
      const aboveLimit = renderToast({ ...edit, minExecutionFee: 10_980_100_000n * gasLimit });
      expect(aboveLimit).toContain("Or try again in a few minutes.");
      expect(aboveLimit).not.toContain("network fee buffer");
    }
  );
});
