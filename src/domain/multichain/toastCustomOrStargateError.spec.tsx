import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { makeError } from "ethers";
import type { ReactNode } from "react";
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  zeroAddress,
  type Abi,
  type Hex,
} from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { extractRelayTaskError } from "context/SyntheticsEvents/utils";
import { WithdrawalSwapDisabledError } from "domain/synthetics/features/assertWithdrawalSwapEnabled";
import { abis } from "sdk/abis";
import { StatusCode } from "sdk/utils/express";

import { toastCustomOrStargateError } from "./toastCustomOrStargateError";

const { helperToastError } = vi.hoisted(() => ({ helperToastError: vi.fn() }));

vi.mock("lib/helperToast", () => ({
  helperToast: { error: helperToastError },
}));

const viemRevert = (data: Hex) =>
  new ContractFunctionExecutionError(
    new ContractFunctionRevertedError({ abi: abis.CustomErrors as Abi, data, functionName: "multicall" }),
    { abi: [], functionName: "multicall" }
  );

const wrapExternalCall = (data: Hex) =>
  encodeErrorResult({ abi: abis.CustomErrors, errorName: "ExternalCallFailed", args: [data] });

describe("toastCustomOrStargateError", () => {
  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
    helperToastError.mockClear();
  });

  afterEach(cleanup);

  it.each([
    [
      "nested PnL-factor revert of the TON GM withdrawal PRO-4168",
      encodeErrorResult({
        abi: abis.CustomErrors,
        errorName: "ExternalCallFailed",
        args: [
          encodeErrorResult({
            abi: abis.CustomErrors,
            errorName: "PnlFactorExceededForShorts",
            args: [480103447088416912169261436793n, 450000000000000000000000000000n],
          }),
        ],
      }),
      "Withdrawal unavailable: selling this amount would raise short traders' PnL-to-pool ratio to 48.01%, above the 45% limit. Try a smaller amount or try again later",
      "ExternalCallFailed",
    ],
    [
      "top-level mapped revert",
      encodeErrorResult({ abi: abis.CustomErrors, errorName: "DisabledMarket", args: [zeroAddress] }),
      "Market temporarily disabled",
      "DisabledMarket",
    ],
    [
      "unmapped revert",
      encodeErrorResult({ abi: abis.CustomErrors, errorName: "EmptyWithdrawalAmount" }),
      "Transaction failed",
      "EmptyWithdrawalAmount",
    ],
    [
      "wrapped unmapped revert",
      encodeErrorResult({
        abi: abis.CustomErrors,
        errorName: "ExternalCallFailed",
        args: [encodeErrorResult({ abi: abis.CustomErrors, errorName: "EmptyWithdrawalAmount" })],
      }),
      "Transaction failed",
      "ExternalCallFailed",
    ],
  ])("shows readable copy for a %s and keeps the raw error under Show error", (_, data, message, rawErrorName) => {
    toastCustomOrStargateError(ARBITRUM, viemRevert(data), { actionName: "GM Withdrawal", isLpWithdrawal: true });

    const content: ReactNode = helperToastError.mock.calls[0][0];
    const { container, getByText } = render(<I18nProvider i18n={i18n}>{content}</I18nProvider>);

    expect(container.textContent).toContain(message);
    expect(container.textContent).not.toContain(rawErrorName);

    fireEvent.click(getByText("Show error"));

    expect(container.textContent).toContain(rawErrorName);
  });

  const maxRelayFeeSwapExceeded = encodeErrorResult({
    abi: abis.CustomErrors,
    errorName: "MaxRelayFeeSwapExceeded",
    args: [2n, 1n],
  });
  const emptyWithdrawalAmount = encodeErrorResult({ abi: abis.CustomErrors, errorName: "EmptyWithdrawalAmount" });

  it.each([
    ["too high relay fee", maxRelayFeeSwapExceeded, "Relay fee exceeds the maximum allowed"],
    ["nested too high relay fee", wrapExternalCall(maxRelayFeeSwapExceeded), "Relay fee exceeds the maximum allowed"],
    ["nested unmapped revert", wrapExternalCall(emptyWithdrawalAmount), "Transaction failed"],
    [
      "too low execution fee",
      encodeErrorResult({ abi: abis.CustomErrors, errorName: "InsufficientExecutionFee", args: [2n, 1n] }),
      "Transaction failed",
    ],
  ])("shows the reason of a GM or GLV buy or sell the relay refused with a %s TRD-401", (_, revertData, message) => {
    const error = extractRelayTaskError({ taskId: "task", statusCode: StatusCode.Rejected, revertData }) as Error;
    toastCustomOrStargateError(ARBITRUM, error, { actionName: "GM Withdrawal", isLpWithdrawal: true });

    const { container } = render(
      <I18nProvider i18n={i18n}>{helperToastError.mock.calls[0][0] as ReactNode}</I18nProvider>
    );

    expect(container.textContent?.replace("Show error", "").replace("Copy error", "")).toBe(message);
  });

  it("names the unavailable route when a sale from another network was refused because swaps are switched off", () => {
    toastCustomOrStargateError(ARBITRUM, new WithdrawalSwapDisabledError(), { actionName: "GM Withdrawal" });

    const { container } = render(
      <I18nProvider i18n={i18n}>{helperToastError.mock.calls[0][0] as ReactNode}</I18nProvider>
    );

    expect(container.textContent).toContain("Route temporarily unavailable");
  });

  it("shows the standard canceled message when the wallet request is rejected and does not count it as a failure", () => {
    toastCustomOrStargateError(
      ARBITRUM,
      makeError("user rejected action", "ACTION_REJECTED", {
        action: "signTypedData",
        reason: "rejected",
        info: { error: { code: 4001, message: "User rejected the request." } },
      }),
      { actionName: "GM Withdrawal" }
    );

    const [content, options] = helperToastError.mock.calls[0];
    const { container } = render(<I18nProvider i18n={i18n}>{content as ReactNode}</I18nProvider>);

    expect(container.textContent).toBe("Transaction canceled");
    expect(options.tradingErrorInfo.errorData.isUserRejectedError).toBe(true);
  });
});
