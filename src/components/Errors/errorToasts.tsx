import { t, Trans } from "@lingui/macro";
import { Signer } from "ethers";
import { ReactNode } from "react";

import { ContractsChainId, getChainName } from "config/chains";
import { MAX_EXECUTION_FEE_BUFFER_BPS } from "config/factors";
import { SAFE_MULTICHAIN_DOCS_URL } from "config/links";
import { TOAST_AUTO_CLOSE_TIME } from "config/ui";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { getNetworkFeeSource } from "domain/synthetics/fees/networkFeeSource";
import {
  type EditGasEstimate,
  getExecutionFeeBufferBps,
  getExecutionFeeGasPricePremium,
  getMinimumExecutionFeeBufferBps,
} from "domain/synthetics/fees/utils/executionFee";
import { isGlvAddress } from "domain/synthetics/markets/glv";
import { getInsufficientFeeButtonMessage, ValidationBannerErrorName } from "domain/synthetics/trade/utils/validation";
import { ErrorData, ErrorLike, parseError } from "lib/errors";
import {
  getInsufficientFeeError,
  SMART_WALLET_ACCOUNT_CHANGED_ERROR,
  SMART_WALLET_CHAIN_UNAVAILABLE_ERROR,
  SMART_WALLET_NOT_DEPLOYED_ERROR,
  SMART_WALLET_WRONG_CHAIN_ERROR,
  WALLET_BATCH_CONFIRMED_LATE_ERROR,
  WALLET_BATCH_PENDING_ERROR,
} from "lib/errors/customErrors";
import { helperToast } from "lib/helperToast";
import { formatPercentage } from "lib/numbers";
import { switchNetwork } from "lib/wallets";
import { EXPRESS_EXTRA_EXECUTION_FEE_BUFFER_BPS } from "sdk/configs/express";
import { isMarketTokenAddress } from "sdk/configs/markets";
import { isSourceChainForAnySettlementChain } from "sdk/configs/multichain";
import { getNativeToken, isValidTokenSafe } from "sdk/configs/tokens";
import { extractTxnError, TxError, TxErrorType } from "sdk/utils/errors/transactionsErrors";
import type { ExpressTxnParams } from "sdk/utils/express";
import type { ExecutionFeeEstimate } from "sdk/utils/orderTransactions";

import Button from "components/Button/Button";
import ExternalLink from "components/ExternalLink/ExternalLink";
import { ToastifyDebug } from "components/ToastifyDebug/ToastifyDebug";

import {
  InsufficientGmxAccountTokenBalanceMessage,
  InsufficientNativeTokenBalanceMessage,
  InsufficientSourceChainNativeTokenBalanceMessage,
  InsufficientUnknownTokenBalanceMessage,
  InsufficientWalletTokenBalanceMessage,
  ValidationBannerErrorContent,
} from "./gasErrors";
import { getContractErrorToastContent } from "./getContractErrorToastContent";

export type PermitIssueType = "invalidSignature" | "expiredDeadline" | "failedCheck";

export type AdditionalErrorParams = {
  additionalContent?: ReactNode;
  slippageInputId?: string;
  isSizeIncrease?: boolean;
  isDecrease?: boolean;
  defaultMessage?: ReactNode;
  isInternalSwapFallback?: boolean;
  isExternalSwapFallback?: boolean;
  permitIssueType?: PermitIssueType;
  isOutdatedSubaccountApproval?: boolean;
  isRelayUnavailable?: boolean;
  setIsSettingsVisible?: (isVisible: boolean) => void;
  expressTxn?: ExpressTxnErrorContext;
};

export type ExpressTxnErrorContext = {
  gasPaymentTokenAddress: string;
  isGmxAccount: boolean;
  shouldSuggestNativeToken?: boolean;
  /** Every token the transaction pulls from the paying balance, the gas payment token included */
  payTokenAddresses?: string[];
  possiblyInsufficientTokenAddresses?: string[];
};

export type InsufficientBalanceToastBanner =
  | { kind: "fee"; validationBannerErrorName: ValidationBannerErrorName; gasPaymentTokenAddress: string }
  | { kind: "payToken"; isGmxAccount: boolean; tokenAddress: string }
  | { kind: "poolToken"; isGmxAccount: boolean; tokenSymbol: "GM" | "GLV" }
  | { kind: "unknown"; isGmxAccount: boolean; gasPaymentTokenAddress: string; payTokenAddresses: string[] };

function getFeeToastBannerErrorName({
  isGmxAccount,
  shouldSuggestNativeToken,
}: {
  isGmxAccount: boolean;
  shouldSuggestNativeToken: boolean;
}): ValidationBannerErrorName {
  if (isGmxAccount) {
    return ValidationBannerErrorName.insufficientGmxAccountCurrentGasTokenBalance;
  }

  return shouldSuggestNativeToken
    ? ValidationBannerErrorName.insufficientWalletGasAndNativeTokenBalance
    : ValidationBannerErrorName.insufficientWalletGasTokenBalance;
}

export function getInsufficientBalanceToastBanner({
  chainId,
  errorData,
  expressTxn,
}: {
  chainId: number;
  errorData: ErrorData | undefined;
  expressTxn: ExpressTxnErrorContext | undefined;
}): InsufficientBalanceToastBanner | undefined {
  if (!errorData || !expressTxn) {
    return undefined;
  }

  const feeError = getInsufficientFeeError(errorData);
  const isNotEnoughFunds = errorData.txErrorType === TxErrorType.NotEnoughFunds;

  if (!feeError.isErrorMatched && !isNotEnoughFunds) {
    return undefined;
  }

  const { gasPaymentTokenAddress, isGmxAccount, shouldSuggestNativeToken = false } = expressTxn;

  const feeBanner: InsufficientBalanceToastBanner = {
    kind: "fee",
    validationBannerErrorName: getFeeToastBannerErrorName({ isGmxAccount, shouldSuggestNativeToken }),
    gasPaymentTokenAddress,
  };

  const missingTokenAddress = feeError.isErrorMatched ? feeError.tokenAddress : undefined;

  if (missingTokenAddress && isGlvAddress(chainId, missingTokenAddress)) {
    return { kind: "poolToken", isGmxAccount, tokenSymbol: "GLV" };
  }

  if (missingTokenAddress && isMarketTokenAddress(chainId, missingTokenAddress)) {
    return { kind: "poolToken", isGmxAccount, tokenSymbol: "GM" };
  }

  const revertTokenAddress =
    missingTokenAddress && isValidTokenSafe(chainId, missingTokenAddress) ? missingTokenAddress : undefined;

  const possiblyInsufficientTokenAddresses = expressTxn.possiblyInsufficientTokenAddresses ?? [];
  const namedTokenAddress =
    revertTokenAddress ??
    (possiblyInsufficientTokenAddresses.length === 1 ? possiblyInsufficientTokenAddresses[0] : undefined);

  if (namedTokenAddress !== undefined) {
    return namedTokenAddress === gasPaymentTokenAddress
      ? feeBanner
      : { kind: "payToken", isGmxAccount, tokenAddress: namedTokenAddress };
  }

  const otherPayTokenAddresses = (expressTxn.payTokenAddresses ?? []).filter(
    (tokenAddress) => tokenAddress !== gasPaymentTokenAddress
  );

  if (otherPayTokenAddresses.length === 0) {
    return feeBanner;
  }

  return { kind: "unknown", isGmxAccount, gasPaymentTokenAddress, payTokenAddresses: otherPayTokenAddresses };
}

export function getInsufficientBalanceToastContent({
  chainId,
  banner,
  debugErrorMessage,
}: {
  chainId: number;
  banner: InsufficientBalanceToastBanner;
  debugErrorMessage: string | undefined;
}) {
  let message: ReactNode;

  switch (banner.kind) {
    case "fee":
      message = (
        <ValidationBannerErrorContent
          validationBannerErrorName={banner.validationBannerErrorName}
          chainId={chainId as ContractsChainId}
          gasPaymentTokenAddress={banner.gasPaymentTokenAddress}
        />
      );
      break;
    case "payToken":
      message = banner.isGmxAccount ? (
        <InsufficientGmxAccountTokenBalanceMessage
          chainId={chainId as ContractsChainId}
          tokenAddress={banner.tokenAddress}
        />
      ) : (
        <InsufficientWalletTokenBalanceMessage
          chainId={chainId as ContractsChainId}
          tokenAddress={banner.tokenAddress}
        />
      );
      break;
    case "poolToken":
      message = getInsufficientFeeButtonMessage({
        tokenSymbol: banner.tokenSymbol,
        feeSource: getNetworkFeeSource({ isGmxAccount: banner.isGmxAccount }),
      });
      break;
    case "unknown":
      message = (
        <InsufficientUnknownTokenBalanceMessage
          chainId={chainId as ContractsChainId}
          isGmxAccount={banner.isGmxAccount}
          gasPaymentTokenAddress={banner.gasPaymentTokenAddress}
          payTokenAddresses={banner.payTokenAddresses}
        />
      );
      break;
  }

  return (
    <div>
      {message}
      <br />
      <br />
      {debugErrorMessage && <ToastifyDebug error={debugErrorMessage} />}
    </div>
  );
}

function getInsufficientNativeTokenToastContent(chainId: number): ReactNode | undefined {
  if (getNativeToken(chainId)) {
    return <InsufficientNativeTokenBalanceMessage chainId={chainId as ContractsChainId} />;
  }

  if (isSourceChainForAnySettlementChain(chainId)) {
    return <InsufficientSourceChainNativeTokenBalanceMessage srcChainId={chainId} />;
  }

  return undefined;
}

export function getTxnErrorToast(
  chainId: number,
  errorData: ErrorData | undefined,
  {
    additionalContent,
    slippageInputId,
    isSizeIncrease,
    isDecrease,
    defaultMessage = getDefaultErrorMessage(errorData),
    isInternalSwapFallback,
    isExternalSwapFallback,
    permitIssueType,
    isOutdatedSubaccountApproval,
    isRelayUnavailable,
    setIsSettingsVisible,
    expressTxn,
  }: AdditionalErrorParams
) {
  const debugErrorMessage = getDebugErrorMessage(errorData);

  const toastParams: {
    autoCloseToast: number | false;
    errorContent: ReactNode | undefined;
  } = {
    autoCloseToast: TOAST_AUTO_CLOSE_TIME,
    errorContent: (
      <div>
        {defaultMessage}
        {additionalContent}
        <br />
        <br />
        {debugErrorMessage && <ToastifyDebug error={debugErrorMessage} />}
      </div>
    ),
  };

  if (!errorData) {
    return toastParams;
  }

  const walletBatchContent = getWalletBatchToastContent(errorData.errorMessage);

  if (walletBatchContent) {
    toastParams.errorContent = walletBatchContent;
    toastParams.autoCloseToast = false;

    return toastParams;
  }

  if (errorData.errorMessage === signerAddressError) {
    toastParams.errorContent = (
      <Trans>
        <div>Order failed: wallet address mismatch</div>
        <br />
        <div>Refresh and retry</div>
      </Trans>
    );

    return toastParams;
  }

  const smartWalletContent = getSmartWalletErrorToastContent(
    chainId,
    errorData.errorMessage,
    errorData.data?.walletName
  );

  if (smartWalletContent) {
    toastParams.errorContent = smartWalletContent;
    toastParams.autoCloseToast = false;

    return toastParams;
  }

  if (isRelayUnavailable) {
    toastParams.errorContent = getRelayUnavailableToastContent({
      defaultMessage,
      debugErrorMessage,
      setIsSettingsVisible: expressTxn && !expressTxn.isGmxAccount ? setIsSettingsVisible : undefined,
    });
    toastParams.autoCloseToast = false;

    return toastParams;
  }

  if (isOutdatedSubaccountApproval) {
    toastParams.errorContent = getOutdatedSubaccountApprovalToastContent();
    return toastParams;
  }

  if (isInternalSwapFallback) {
    toastParams.errorContent = (
      <div>
        {defaultMessage}
        <br />
        <br />
        <Trans>External swap temporarily disabled. Try again</Trans>
        <br />
        <br />
        {debugErrorMessage && <ToastifyDebug error={debugErrorMessage} />}
      </div>
    );

    return toastParams;
  }

  if (isExternalSwapFallback) {
    toastParams.errorContent = (
      <div>
        {defaultMessage}
        <br />
        <br />
        <Trans>Switching to external swap route. Try again</Trans>
        <br />
        <br />
        {debugErrorMessage && <ToastifyDebug error={debugErrorMessage} />}
      </div>
    );

    return toastParams;
  }

  if (permitIssueType === "invalidSignature" || permitIssueType === "failedCheck") {
    toastParams.errorContent = getInvalidPermitSignatureToastContent();
    return toastParams;
  } else if (permitIssueType === "expiredDeadline") {
    toastParams.errorContent = getExpiredPermitDeadlineToastContent();
    return toastParams;
  }

  const balanceBanner = getInsufficientBalanceToastBanner({ chainId, errorData, expressTxn });
  if (balanceBanner) {
    toastParams.errorContent = getInsufficientBalanceToastContent({
      chainId,
      banner: balanceBanner,
      debugErrorMessage,
    });
    return toastParams;
  }

  const contractErrorMessage = getContractErrorToastContent({
    chainId,
    errorData,
    slippageInputId,
    isSizeIncrease,
    isDecrease,
  });
  if (contractErrorMessage) {
    toastParams.errorContent = contractErrorMessage;
    return toastParams;
  }

  switch (errorData.txErrorType) {
    case TxErrorType.NotEnoughFunds:
      toastParams.errorContent = getInsufficientNativeTokenToastContent(chainId) ?? toastParams.errorContent;
      break;
    case TxErrorType.NetworkChanged:
      toastParams.errorContent = getInvalidNetworkToastContent(chainId);
      break;
    case TxErrorType.UserDenied:
      toastParams.errorContent = t`Transaction canceled`;
      break;
    case TxErrorType.Expired:
      toastParams.errorContent = t`Wallet request expired. Try again and confirm in your wallet`;
      break;
    case TxErrorType.Slippage:
      toastParams.errorContent = t`Mark price changed. Increase allowed slippage`;
      break;
    case TxErrorType.RpcError: {
      const isContractRevert = /execution reverted/i.test(errorData.errorMessage ?? "");

      if (isContractRevert) {
        break;
      }

      toastParams.autoCloseToast = false;

      if (!setIsSettingsVisible) {
        toastParams.errorContent = getRpcErrorToastContent(debugErrorMessage);
        break;
      }

      toastParams.errorContent = (
        <div>
          <Trans>
            RPC error.
            <br />
            <br />
            Enable{" "}
            <Button variant="link" className="link-underline" onClick={() => setIsSettingsVisible?.(true)}>
              Express Trading
            </Button>{" "}
            in settings for better reliability
          </Trans>
          <br />
          <br />
          <Trans>
            Or update your wallet's RPC via <ExternalLink href="https://chainlist.org">chainlist.org</ExternalLink>
          </Trans>
          <br />
          <br />
          {debugErrorMessage && <ToastifyDebug error={debugErrorMessage} />}
        </div>
      );
      break;
    }
    default:
      break;
  }

  return toastParams;
}

function getDefaultErrorMessage(errorData: ErrorData | undefined) {
  if (errorData?.errorContext === "simulation") {
    return t`Order simulation failed`;
  }

  return t`Transaction failed`;
}

export function getDebugErrorMessage(errorData: ErrorData | undefined) {
  const contractErrorArgs = errorData?.contractErrorArgs;
  const contractErrorArgValues =
    contractErrorArgs && typeof contractErrorArgs === "object" && !Array.isArray(contractErrorArgs)
      ? Object.values(contractErrorArgs)
      : contractErrorArgs;

  const message = errorData?.contractError
    ? `${errorData.contractError} [${contractErrorArgValues}] ${errorData.errorMessage}`
    : errorData?.errorMessage;

  const handles = [
    typeof errorData?.data?.taskId === "string" ? `taskId: ${errorData.data.taskId}` : undefined,
    typeof errorData?.data?.traceId === "string" ? `traceId: ${errorData.data.traceId}` : undefined,
  ].filter(Boolean);

  return [message, ...handles].filter(Boolean).join("\n") || undefined;
}

export function getErrorDebugContent(error: ErrorLike): ReactNode {
  const debugErrorMessage = getDebugErrorMessage(parseError(error));

  return debugErrorMessage ? <ToastifyDebug error={debugErrorMessage} /> : undefined;
}

/**
 * @deprecated Use `parseError` for retrieving error fields or
 */
export function getErrorMessage(
  chainId: number,
  ex: TxError,
  txnMessage?: string,
  additionalContent?: React.ReactNode
) {
  const [message, type, errorData] = extractTxnError(ex);

  const walletBatchContent = getWalletBatchToastContent(message);

  if (walletBatchContent) {
    return { failMsg: walletBatchContent, autoCloseToast: false };
  }

  let failMsg;
  let autoCloseToast: any = 5000;

  switch (type) {
    case TxErrorType.NotEnoughFunds:
      failMsg = <InsufficientNativeTokenBalanceMessage chainId={chainId as ContractsChainId} />;
      break;
    case TxErrorType.NetworkChanged:
      failMsg = getInvalidNetworkToastContent(chainId);
      break;
    case TxErrorType.UserDenied:
      failMsg = t`Transaction canceled`;
      break;
    case TxErrorType.Slippage:
      failMsg = t`Mark price changed. Increase allowed slippage`;
      break;
    case TxErrorType.RpcError: {
      autoCloseToast = false;

      const originalError = errorData?.error?.message || errorData?.message || message;

      failMsg = getRpcErrorToastContent(originalError);
      break;
    }
    default:
      autoCloseToast = false;

      failMsg = (
        <div>
          {txnMessage || t`Transaction failed`}
          {additionalContent}
          <br />
          <br />
          {message && <ToastifyDebug error={message} />}
        </div>
      );
  }

  return { failMsg, autoCloseToast };
}

// a batch the wallet accepted can still land, so these say what happened instead of inviting a retry
function getWalletBatchToastContent(errorMessage: string | undefined) {
  if (errorMessage === WALLET_BATCH_PENDING_ERROR) {
    return t`Your wallet hasn't confirmed the transaction yet. Check its status in your wallet before trying again, so it isn't sent twice.`;
  }

  if (errorMessage === WALLET_BATCH_CONFIRMED_LATE_ERROR) {
    return t`Your previous transaction went through. Check your positions, orders and balances before sending it again.`;
  }

  return undefined;
}

function getRelayUnavailableToastContent({
  defaultMessage,
  debugErrorMessage,
  setIsSettingsVisible,
}: {
  defaultMessage: ReactNode;
  debugErrorMessage: string | undefined;
  setIsSettingsVisible: ((isVisible: boolean) => void) | undefined;
}) {
  return (
    <div>
      {defaultMessage}
      <br />
      <br />
      {setIsSettingsVisible ? (
        <Trans>
          Express relayer is temporarily unavailable.
          <br />
          <br />
          Try again shortly or switch to Classic Trading in{" "}
          <Button variant="link" className="link-underline" onClick={() => setIsSettingsVisible(true)}>
            settings
          </Button>
        </Trans>
      ) : (
        <Trans>Express relayer is temporarily unavailable. Try again shortly</Trans>
      )}
      <br />
      <br />
      {debugErrorMessage && <ToastifyDebug error={debugErrorMessage} />}
    </div>
  );
}

function getRpcErrorToastContent(debugErrorMessage: string | undefined) {
  return (
    <div>
      <Trans>
        RPC error. Update your wallet's RPC via <ExternalLink href="https://chainlist.org">chainlist.org</ExternalLink>.{" "}
        <ExternalLink href="https://docs.gmx.io/docs/trading/overview/#rpc-urls">Read more</ExternalLink>.
      </Trans>
      <br />
      <br />
      {debugErrorMessage && <ToastifyDebug error={debugErrorMessage} />}
    </div>
  );
}

export function getSmartWalletChainUnavailableToastContent(chainId: number, walletName = "wallet") {
  return (
    <>
      <Trans>
        <div>
          Your {walletName} is not available on {getChainName(chainId)}
        </div>
        <br />
        <div>
          Add {getChainName(chainId)} to your {walletName}, then reconnect and try again
        </div>
      </Trans>
      <br />
      <SafeAddNetworkLink />
    </>
  );
}

/** Undefined for anything that is not a smart-wallet chain error. */
export function getSmartWalletErrorToastContent(
  chainId: number,
  errorMessage: string | undefined,
  rawWalletName?: string
): ReactNode | undefined {
  const walletName = rawWalletName || "wallet";

  if (errorMessage === SMART_WALLET_CHAIN_UNAVAILABLE_ERROR) {
    return getSmartWalletChainUnavailableToastContent(chainId, walletName);
  }

  if (errorMessage === SMART_WALLET_WRONG_CHAIN_ERROR) {
    return (
      <Trans>
        <div>Your {walletName} is on a different network</div>
        <br />
        <div>
          Switch your {walletName} to {getChainName(chainId)}, then try again
        </div>
      </Trans>
    );
  }

  if (errorMessage === SMART_WALLET_NOT_DEPLOYED_ERROR) {
    return (
      <Trans>
        <div>
          Your {walletName} is not deployed on {getChainName(chainId)} yet
        </div>
        <br />
        <div>Make any transaction from it on {getChainName(chainId)}, then try again</div>
      </Trans>
    );
  }

  if (errorMessage === SMART_WALLET_ACCOUNT_CHANGED_ERROR) {
    return (
      <>
        <Trans>
          <div>Your wallet switched to a different account</div>
          <br />
          <div>
            Signing on {getChainName(chainId)} requires the same account you started with. Instead of selecting another
            account, add {getChainName(chainId)} to your current one in your wallet, then try again.
          </div>
        </Trans>
        <br />
        <SafeAddNetworkLink />
      </>
    );
  }

  return undefined;
}

function SafeAddNetworkLink() {
  return (
    <ExternalLink href={SAFE_MULTICHAIN_DOCS_URL}>
      <Trans>Using Safe? Learn how to add a network</Trans>
    </ExternalLink>
  );
}

export const INVALID_NETWORK_TOAST_ID = "invalid-network";

export function getInvalidNetworkToastContent(chainId: number) {
  return (
    <Trans>
      <div>Wallet not connected to {getChainName(chainId)}</div>
      <br />
      <div className="clickable underline" onClick={() => switchNetwork(chainId, true)}>
        Switch to {getChainName(chainId)}
      </div>
    </Trans>
  );
}

export function getMultipleWalletsConnectedToastContent(
  detectedWallets: { chainId: number; walletName: string }[],
  desiredChainId: number
) {
  const desiredChainName = getChainName(desiredChainId);

  return (
    <div>
      <Trans>Multiple wallets are connected on different networks. GMX expects {desiredChainName}.</Trans>
      <br />
      <br />
      {detectedWallets.map((wallet, index) => (
        <div key={`${wallet.walletName}-${wallet.chainId}-${index}`}>
          {wallet.walletName}: {getChainName(wallet.chainId)}
        </div>
      ))}
      <br />
      <Trans>
        Before confirming a transaction, make sure the wallet prompt is using {desiredChainName}. To avoid this warning,
        disable other wallet extensions in your browser settings
      </Trans>
    </div>
  );
}

export function InvalidSignatureToastContent() {
  const { setIsSettingsVisible } = useSettings();

  return (
    <div>
      <Trans>
        Invalid signature.
        <br />
        <br />
        Try a different wallet provider or switch to Classic Trading or One-Click Trading in{" "}
        <span className="clickable underline" onClick={() => setIsSettingsVisible(true)}>
          settings
        </span>
      </Trans>
    </div>
  );
}

export function getInsufficientExecutionFeeToastContent({
  minExecutionFee,
  executionFee,
  chainId,
  executionFeeBufferBps,
  isExpress,
  estimatedExecutionFee,
  estimatedExecutionGasLimit,
  estimatedOrders,
  spikeBufferGasPrice = 0n,
  spikeBufferLimit,
  editGasEstimate,
  txUrl,
  errorMessage,
  shouldOfferExpress,
  expressOrdersEnabled,
  setIsSettingsVisible,
}: {
  minExecutionFee: bigint;
  executionFee: bigint;
  chainId: number;
  executionFeeBufferBps: number | undefined;
  isExpress: boolean;
  estimatedExecutionFee: bigint | undefined;
  estimatedExecutionGasLimit: bigint | undefined;
  estimatedOrders?: ExecutionFeeEstimate[];
  spikeBufferGasPrice?: bigint;
  spikeBufferLimit?: ExpressTxnParams["spikeBufferLimit"];
  editGasEstimate?: EditGasEstimate;
  txUrl: string | undefined;
  errorMessage: string | undefined;
  shouldOfferExpress: boolean;
  expressOrdersEnabled: boolean;
  setIsSettingsVisible: (isVisible: boolean) => void;
}) {
  const expressBufferBps = BigInt(expressOrdersEnabled ? EXPRESS_EXTRA_EXECUTION_FEE_BUFFER_BPS : 0);
  const userBufferBps = getExecutionFeeBufferBps(chainId, executionFeeBufferBps);
  const currentBufferBps = userBufferBps + expressBufferBps;
  const minimumBufferBps = getMinimumExecutionFeeBufferBps({
    minExecutionFee,
    executionFee,
    estimatedExecutionFee,
    estimatedExecutionGasLimit,
    estimatedOrders,
    editGasEstimate,
    currentBufferBps,
    premium: getExecutionFeeGasPricePremium(chainId, isExpress),
    spike:
      isExpress && spikeBufferGasPrice > 0n
        ? { chainId: chainId as ContractsChainId, signedExtra: spikeBufferGasPrice, bufferBps: Number(userBufferBps) }
        : undefined,
  });
  const requiredBufferBps = minimumBufferBps !== undefined ? minimumBufferBps - expressBufferBps : undefined;

  const bufferText =
    !editGasEstimate && currentBufferBps !== 0n && requiredBufferBps !== undefined
      ? t`to ${formatPercentage(requiredBufferBps, { displayDecimals: 0 })} `
      : "";

  const isRequiredBufferAboveSettingsLimit =
    !isExpress && requiredBufferBps !== undefined && requiredBufferBps > BigInt(MAX_EXECUTION_FEE_BUFFER_BPS);

  const settingsLink = (
    <div className="inline-block cursor-pointer underline" onClick={() => setIsSettingsVisible(true)}>
      <Trans>settings</Trans>
    </div>
  );

  const bufferSuggestText = shouldOfferExpress ? (
    <Trans>
      Enable{" "}
      <span className="inline-block cursor-pointer underline" onClick={() => setIsSettingsVisible(true)}>
        Express Trading
      </span>{" "}
      in settings for better reliability.
      <br />
      <br />
      Or increase the max network fee buffer {bufferText} in {settingsLink}
    </Trans>
  ) : (
    <Trans>
      Increase the max network fee buffer {bufferText} in {settingsLink}
    </Trans>
  );

  const retrySuggestText = shouldOfferExpress ? (
    <Trans>
      Enable{" "}
      <span className="inline-block cursor-pointer underline" onClick={() => setIsSettingsVisible(true)}>
        Express Trading
      </span>{" "}
      in settings for better reliability.
      <br />
      <br />
      Or try again in a few minutes.
    </Trans>
  ) : (
    <Trans>Try again in a few minutes.</Trans>
  );

  const suggestText =
    spikeBufferLimit === "balance" ? (
      <Trans>Add more of the gas payment token or reduce the order amount and try again.</Trans>
    ) : spikeBufferLimit === "allowance" ? (
      <Trans>The approved amount is lower than the required amount. Approve again or reduce the amount</Trans>
    ) : spikeBufferLimit === "swap" || isRequiredBufferAboveSettingsLimit ? (
      retrySuggestText
    ) : (
      bufferSuggestText
    );

  return (
    <div>
      <Trans>
        Execution fee validation failed.
        <br />
        <br />
        {suggestText}
      </Trans>
      {txUrl && (
        <>
          <br />
          <br />
          <ExternalLink href={txUrl}>
            <Trans>View</Trans>
          </ExternalLink>
        </>
      )}
      <br />
      <br />
      {errorMessage && <ToastifyDebug error={errorMessage} />}
    </div>
  );
}

export const signerAddressError = "Signer address does not match account address";

export function getInvalidPermitSignatureToastContent() {
  return (
    <Trans>
      <div>Permit approval failed. A standard approval transaction is required. Approve the token and try again</div>
    </Trans>
  );
}

export function getExpiredPermitDeadlineToastContent() {
  return (
    <Trans>
      <div>Permit has expired. Try again</div>
    </Trans>
  );
}

export const SMART_WALLET_SUBACCOUNT_TOAST_ID = "smart-wallet-subaccount";

export function getSmartWalletSubaccountToastContent(onDeactivate: () => void) {
  return (
    <Trans>
      <div>One-Click Trading is not available for smart wallets</div>
      <br />
      <div className="clickable underline" onClick={onDeactivate}>
        Deactivate One-Click Trading
      </div>
    </Trans>
  );
}

export function getOutdatedSubaccountApprovalToastContent() {
  return (
    <Trans>
      <div>One-Click Trading approval was outdated and has been refreshed. Try again</div>
    </Trans>
  );
}

/**
 * @deprecated
 */
export async function validateSignerAddress(signer: Signer, receiverAddress: string, skipToast?: boolean) {
  const signerAddress = await signer.getAddress();

  if (signerAddress !== receiverAddress) {
    if (!skipToast) {
      helperToast.error(
        <Trans>
          <div>Order failed: wallet address mismatch</div>
          <br />
          <div>Refresh and retry</div>
        </Trans>
      );
    }

    throw new Error(signerAddressError);
  }
}
