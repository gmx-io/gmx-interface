import { Trans, t } from "@lingui/macro";
import { Signer, ethers } from "ethers";
import { Link } from "react-router-dom";
import { type Address, maxUint256 } from "viem";

import { getChainName, getExplorerUrl } from "config/chains";
import { JUMPER_BRIDGE_URL } from "config/links";
import { getMultichainTokenId } from "config/multichain";
import { AddTokenPermitFn } from "context/TokenPermitsContext/TokenPermitsContextProvider";
import { type ErrorLike, parseError, TxErrorType } from "lib/errors";
import { INVALID_PERMIT_SIGNATURE_ERROR, PERMIT_WALLET_CHANGED_ERROR } from "lib/errors/customErrors";
import { estimateGasLimit } from "lib/gas/estimateGasLimit";
import { helperToast } from "lib/helperToast";
import { metrics, type TokenApprovalEvent, type TokenApprovalMetricParams } from "lib/metrics";
import { getTokenPermitId, sendTokenPermitMetric } from "lib/metrics/tokenPermitMetrics";
import { getTxnErrorOutcome } from "lib/metrics/txnErrorOutcome";
import { getProvider } from "lib/rpc";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { abis } from "sdk/abis";
import TokenAbi from "sdk/abis/Token";
import { getNativeToken } from "sdk/configs/tokens";
import { InfoTokens, TokenInfo } from "sdk/utils/tokens/types";

import ExternalLink from "components/ExternalLink/ExternalLink";
import { ToastifyDebug } from "components/ToastifyDebug/ToastifyDebug";

import { sendTokenApprovalMetric } from "./tokenApprovalMetric";

type Params = {
  setIsApproving: (val: boolean) => void;
  signer: Signer | undefined;
  tokenAddress: string;
  spender: string;
  chainId: number;
  /** Set only when a permit can stand in for the approval of this token */
  permitParams:
    | {
        addTokenPermit: AddTokenPermitFn;
        disableTokenPermits: (tokenAddresses: string[]) => void;
        accountType: string | undefined;
      }
    | undefined;
  onApproveSubmitted?: ({ isPermit }: { isPermit: boolean }) => void;
  onApproveFail?: (error: Error, { isPermit }: { isPermit: boolean }) => void;
  getTokenInfo?: (infoTokens: InfoTokens, tokenAddress: string) => TokenInfo;
  infoTokens?: InfoTokens;
  pendingTxns?: any[];
  setPendingTxns?: (txns: any[]) => void;
  includeMessage?: boolean;
  approveAmount: bigint | undefined;
  metric: TokenApprovalMetricParams;
};

type PermitFallbackReason = "failed" | "invalidSignature";

export type ApproveTokensResult = {
  hash: `0x${string}`;
};

// parseError patterns are case-sensitive, so keep the old case-insensitive check for rejections without code 4001
function getPermitErrorOutcome(error: unknown): "rejected" | "failed" {
  if (getTxnErrorOutcome(error) === "rejected") {
    return "rejected";
  }

  const message = (error as Error | undefined)?.message;
  const lowerMessage = typeof message === "string" ? message.toLowerCase() : "";

  return lowerMessage.includes("user rejected") || lowerMessage.includes("user denied") ? "rejected" : "failed";
}

export function getApproveSubmittedToastContent({ txUrl }: { txUrl: string }) {
  return (
    <div>
      <Trans>
        Approval submitted
        <br />
        <br />
        <ExternalLink href={txUrl}>View</ExternalLink>
      </Trans>
    </div>
  );
}

export async function approveTokens({
  setIsApproving,
  signer,
  tokenAddress,
  spender,
  chainId,
  onApproveSubmitted,
  onApproveFail,
  getTokenInfo,
  infoTokens,
  pendingTxns,
  setPendingTxns,
  includeMessage,
  approveAmount,
  permitParams,
  metric,
}: Params): Promise<ApproveTokensResult | undefined> {
  setIsApproving(true);

  if (approveAmount === undefined) {
    approveAmount = maxUint256;
  }

  const isUnlimited = approveAmount === maxUint256;

  let permitFallbackReason: PermitFallbackReason | undefined;

  const sendMetric = (
    method: TokenApprovalEvent["data"]["method"],
    outcome: TokenApprovalEvent["data"]["outcome"],
    error?: unknown
  ) => {
    const permitSkipReason =
      method === "transaction" ? (permitFallbackReason ? "permitFailed" : metric.permitSkipReason) : undefined;

    sendTokenApprovalMetric({
      metric: { ...metric, permitSkipReason },
      method,
      outcome,
      chainId,
      tokenAddress,
      spender,
      isUnlimited,
      error,
    });
  };

  if (permitParams) {
    const permitMetricParams = { chainId, tokenAddress, accountType: permitParams.accountType };

    try {
      const permit = await permitParams.addTokenPermit(tokenAddress, spender, approveAmount);
      sendTokenPermitMetric({ ...permitMetricParams, outcome: "signed", permitId: getTokenPermitId(permit) });
      sendMetric("permit", "accepted");
      onApproveSubmitted?.({ isPermit: true });
      helperToast.success(
        <div>
          <Trans>Permit signed</Trans>
          <br />
        </div>
      );
      setIsApproving(false);
      return;
    } catch (e) {
      // wallets can reject with a nullish value, hence the optional chaining below
      const error = e as Error;
      const outcome = getPermitErrorOutcome(error);

      if (outcome === "rejected") {
        sendTokenPermitMetric({ ...permitMetricParams, outcome: "rejected" });
        sendMetric("permit", "rejected", error);
        onApproveFail?.(error, { isPermit: true });
        helperToast.error(t`Permit signing cancelled`);
        setIsApproving(false);
        return;
      }

      // the approval was started for the previous account or chain, so neither a fallback nor a transaction fits
      if (error?.message === PERMIT_WALLET_CHANGED_ERROR) {
        onApproveFail?.(error, { isPermit: true });
        setIsApproving(false);
        return;
      }

      permitFallbackReason = error?.message?.includes(INVALID_PERMIT_SIGNATURE_ERROR) ? "invalidSignature" : "failed";

      // a wallet timeout or rpc hiccup can pass next time, so only a bad signature keeps the token on approvals
      if (permitFallbackReason === "invalidSignature") {
        permitParams.disableTokenPermits([tokenAddress]);
      }

      metrics.pushError(error, "approveTokens.permitError");
      sendTokenPermitMetric({ ...permitMetricParams, outcome: "fallback", reason: permitFallbackReason });
      sendMetric("permit", outcome, error);
    }
  }

  if (permitFallbackReason) {
    helperToast.info(getPermitFallbackToastContent(permitFallbackReason));
  }

  const contract = new ethers.Contract(tokenAddress, TokenAbi, signer);
  const nativeToken = getNativeToken(chainId);
  const networkName = getChainName(chainId);

  const finalApproveAmount = approveAmount ?? maxUint256;

  try {
    if (finalApproveAmount > 0n && getMultichainTokenId(chainId, tokenAddress)?.isApprovalResetRequired) {
      const owner = await signer!.getAddress();
      const allowance: bigint = await contract.allowance(owner, spender);

      if (allowance > 0n) {
        const resetTxn = await contract.approve(spender, 0n, { chainId });
        // the signer's wait() only polls this hash: viem follows a sped-up or cancelled reset and gives up after 3 min,
        // and it reads the app's rpc, the one the estimate below uses
        const client = getPublicClientWithRpc(chainId);
        await client.waitForTransactionReceipt({ hash: resetTxn.hash });

        const allowanceAfterReset = await client.readContract({
          address: tokenAddress as Address,
          abi: abis.ERC20,
          functionName: "allowance",
          args: [owner as Address, spender as Address],
        });

        if (allowanceAfterReset > 0n) {
          throw new Error("The allowance reset didn't go through");
        }
      }
    }

    const gasLimit = await estimateGasLimit(getProvider(undefined, chainId), {
      to: tokenAddress,
      data: contract.interface.encodeFunctionData("approve", [spender, finalApproveAmount]),
      from: await signer!.getAddress(),
      value: undefined,
    });

    const res = await contract.approve(spender, finalApproveAmount, { chainId, gasLimit });

    sendMetric("transaction", "accepted");

    const txUrl = getExplorerUrl(chainId) + "tx/" + res.hash;
    helperToast.success(getApproveSubmittedToastContent({ txUrl }));

    if (onApproveSubmitted) {
      onApproveSubmitted({ isPermit: false });
    }
    if (getTokenInfo && infoTokens && pendingTxns && setPendingTxns) {
      const token = getTokenInfo(infoTokens, tokenAddress);
      const pendingTxn = {
        hash: res.hash,
        chainId,
        message: includeMessage ? t`${token.symbol} approved` : false,
      };
      setPendingTxns([...pendingTxns, pendingTxn]);
    }

    return { hash: res.hash as `0x${string}` };
  } catch (e) {
    const outcome = getTxnErrorOutcome(e);
    sendMetric("transaction", outcome, e);
    onApproveFail?.(e, { isPermit: false });
    // eslint-disable-next-line no-console
    console.error(e);
    let failMsg;
    if (
      ["not enough funds for gas", "failed to execute call with revert code InsufficientGasFunds"].includes(
        e.data?.message
      ) ||
      parseError(e as ErrorLike)?.txErrorType === TxErrorType.NotEnoughFunds
    ) {
      failMsg = (
        <div>
          <Trans>
            Insufficient {nativeToken.symbol} for gas on {networkName}
            <br />
            <br />
            <Link className="underline" to={`/trade/swap?to=${nativeToken.symbol}`}>
              Swap
            </Link>{" "}
            or <ExternalLink href={JUMPER_BRIDGE_URL}>bridge</ExternalLink> {nativeToken.symbol} to {networkName}
          </Trans>
        </div>
      );
    } else if (outcome === "rejected") {
      failMsg = t`Approval cancelled`;
    } else {
      failMsg = (
        <>
          <Trans>Approval failed</Trans>
          <br />
          <br />
          <ToastifyDebug error={String(e)} />
        </>
      );
    }
    helperToast.error(failMsg);
  } finally {
    setIsApproving(false);
  }
}

function getPermitFallbackToastContent(reason: PermitFallbackReason) {
  let reasonText: string;

  switch (reason) {
    case "invalidSignature":
      reasonText = t`The permit signature could not be validated.`;
      break;
    case "failed":
      reasonText = t`Permit approval could not be completed.`;
      break;
  }

  return (
    <div>
      {reasonText}
      <br />
      <br />
      <Trans>A standard approval transaction is required to continue</Trans>
    </div>
  );
}
