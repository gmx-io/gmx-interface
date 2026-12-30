import { t } from "@lingui/macro";
import type { ReactNode } from "react";
import { Abi, decodeErrorResult } from "viem";

import type { AnyChainId } from "config/chains";
import { StargateErrorsAbi } from "config/multichain";
import { WithdrawalSwapDisabledError } from "domain/synthetics/features/assertWithdrawalSwapEnabled";
import { CustomError, parseError } from "lib/errors";
import {
  decodeInnermostCustomErrorFromError,
  extractErrorRevertData,
  getIsRelayUnavailableError,
} from "lib/errors/customErrors";
import { helperToast } from "lib/helperToast";
import { TradingActionName } from "lib/tradingErrorTracker";
import { abis } from "sdk/abis";
import { TxErrorType } from "sdk/utils/errors/transactionsErrors";

import {
  type ExpressTxnErrorContext,
  getInsufficientBalanceToastBanner,
  getTxnErrorToast,
} from "components/Errors/errorToasts";
import { getContractErrorToastContent } from "components/Errors/getContractErrorToastContent";

import { getRelayOutcomeUnknownMessage, RelayOutcomeUnknownError } from "./waitForRelayTxn";

export function toastRelayOutcomeUnknown() {
  helperToast.info(getRelayOutcomeUnknownMessage(), { autoClose: false });
}

export function toastCustomOrStargateError(
  chainId: AnyChainId,
  error: Error,
  errorInfo?: {
    actionName?: TradingActionName;
    requestId?: string;
    metricId?: string;
    collateral?: string;
    isLpWithdrawal?: boolean;
    defaultMessage?: ReactNode;
    expressTxn?: ExpressTxnErrorContext;
  }
) {
  if (error instanceof RelayOutcomeUnknownError) {
    toastRelayOutcomeUnknown();
    return error;
  }

  let prettyErrorName = error.name;
  let prettyErrorMessage = error.message;

  const data = extractErrorRevertData(error);
  if (data) {
    try {
      const parsedError = decodeErrorResult({
        abi: (abis.CustomErrors as Abi).concat(StargateErrorsAbi),
        data,
      });

      prettyErrorName = parsedError.errorName;
      prettyErrorMessage = JSON.stringify(parsedError, null, 2);
    } catch (decodeError) {
      // pass
    }
  }

  const errorData = parseError(error);
  // a relay refusal has the revert data only in its message, where parseError finds it
  const customError =
    decodeInnermostCustomErrorFromError(error) ??
    (errorData?.contractError
      ? decodeInnermostCustomErrorFromError(
          new CustomError({ name: errorData.contractError, message: "", args: errorData.contractErrorArgs })
        )
      : undefined);
  const expressTxn = errorInfo?.expressTxn;
  const defaultMessage =
    error instanceof WithdrawalSwapDisabledError ? t`Route temporarily unavailable` : errorInfo?.defaultMessage;

  const toastContext = getInsufficientBalanceToastBanner({ chainId, errorData, expressTxn })
    ? getTxnErrorToast(chainId, errorData, { defaultMessage, expressTxn })
    : getTxnErrorToast(
        chainId,
        {
          errorMessage: prettyErrorMessage,
          txErrorType: errorData?.isUserRejectedError ? TxErrorType.UserDenied : undefined,
          data: errorData?.data,
        },
        {
          defaultMessage:
            getContractErrorToastContent({
              chainId,
              errorData: { contractError: customError?.name, contractErrorArgs: customError?.args },
              isLpWithdrawal: errorInfo?.isLpWithdrawal,
            }) ?? defaultMessage,
          isRelayUnavailable: getIsRelayUnavailableError(error),
        }
      );

  helperToast.error(toastContext.errorContent, {
    autoClose: toastContext.autoCloseToast,
    tradingErrorInfo: errorInfo?.actionName
      ? {
          actionName: errorInfo.actionName,
          errorData,
          requestId: errorInfo.requestId,
          metricId: errorInfo.metricId,
          collateral: errorInfo.collateral,
        }
      : undefined,
  });

  const prettyError = new Error(prettyErrorMessage);
  prettyError.name = prettyErrorName;

  return prettyError;
}
