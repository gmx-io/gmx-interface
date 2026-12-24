import { t, Trans } from "@lingui/macro";
import { useEffect, useRef, useState } from "react";
import { encodeFunctionData, zeroAddress } from "viem";

import type { SettlementChainId } from "config/chains";
import { getViemChain } from "config/chains";
import { selectExpressGlobalParams } from "context/SyntheticsStateContext/selectors/expressSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { assertCrossChainDepositWallet } from "domain/multichain/assertCrossChainDepositWallet";
import { type MultichainAction, MultichainActionType } from "domain/multichain/codecs/CodecUiHelper";
import { getMultichainTransferSendParams } from "domain/multichain/getSendParams";
import { toastCustomOrStargateError } from "domain/multichain/toastCustomOrStargateError";
import { SendParam } from "domain/multichain/types";
import { useCrossChainDepositWalletError } from "domain/multichain/useCrossChainDepositWalletError";
import { useMultichainReferralDepositToken } from "domain/multichain/useMultichainReferralDepositToken";
import {
  createRelayEmptyParamsPayload,
  useMultichainReferralQuote,
} from "domain/multichain/useMultichainReferralQuote";
import { useMultichainStargateApproval } from "domain/multichain/useMultichainStargateApproval";
import { validateReferralCodeExists } from "domain/referrals/hooks";
import { isProtocolReferralCode } from "domain/referrals/utils/referralCode";
import { signSetTraderReferralCode } from "domain/synthetics/express/expressOrderUtils";
import { getSourceChainNetworkFeeSource } from "domain/synthetics/fees/networkFeeSource";
import { useChainId } from "lib/chains";
import { useDebounce } from "lib/debounce/useDebounce";
import { helperToast } from "lib/helperToast";
import { sendWalletTransaction } from "lib/transactions";
import { useHasOutdatedUi } from "lib/useHasOutdatedUi";
import useWallet from "lib/wallets/useWallet";
import { abis } from "sdk/abis";
import { quoteFromNativeFee } from "sdk/utils/multichain/sendParams";
import { encodeReferralCode, REFERRAL_CODE_REGEX } from "sdk/utils/referrals";

import Button from "components/Button/Button";
import { NetworkFeeValue } from "components/NetworkFeeRow/NetworkFeeValue";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import { ButtonTooltipWrapper } from "components/Tooltip/ButtonTooltipWrapper";

import { getReferralCodeButtonState } from "./getReferralCodeButtonState";
import { ReferralCodeInput } from "./ReferralCodeInput";

export function ReferralCodeFormMultichain({
  userReferralCodeString = "",
  type = "join",
  callAfterSuccess,
}: {
  callAfterSuccess?: (code: string) => void;
  userReferralCodeString?: string;
  type?: "join" | "edit";
}) {
  const { chainId, srcChainId } = useChainId();
  const { account, signer } = useWallet();
  const depositWalletError = useCrossChainDepositWalletError(srcChainId);
  const [referralCode, setReferralCode] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [referralCodeExists, setReferralCodeExists] = useState(true);
  const debouncedReferralCode = useDebounce(referralCode, 300);
  const hasOutdatedUi = useHasOutdatedUi();

  const globalExpressParams = useSelector(selectExpressGlobalParams);

  const { depositTokenAddress, sourceChainDepositTokenId } = useMultichainReferralDepositToken();

  const quoteResult = useMultichainReferralQuote({
    depositTokenAddress,
    actionType: MultichainActionType.SetTraderReferralCode,
    referralCode,
  });

  const { needsApproval, isApproving, isAllowanceLoaded, handleApprove } = useMultichainStargateApproval({
    depositTokenAddress,
    amountToApprove: quoteResult.data?.amount,
  });

  async function handleSubmit() {
    if (!account || srcChainId === undefined) {
      return;
    }

    setIsSubmitting(true);

    try {
      if (
        sourceChainDepositTokenId === undefined ||
        globalExpressParams === undefined ||
        signer === undefined ||
        quoteResult.data === undefined
      ) {
        throw new Error("Missing required parameters");
      }

      // the debounced existence check can lag behind a quick submit
      if (isProtocolReferralCode(referralCode)) {
        throw new Error("Referral code does not exist");
      }

      const relayParamsPayload = createRelayEmptyParamsPayload(chainId as SettlementChainId, globalExpressParams);

      const referralCodeHex = encodeReferralCode(referralCode);

      assertCrossChainDepositWallet(signer, account);
      const signature = await signSetTraderReferralCode({
        chainId: chainId as SettlementChainId,
        srcChainId,
        signer,
        relayParams: relayParamsPayload,
        referralCode: referralCodeHex,
      });

      const action: MultichainAction = {
        actionType: MultichainActionType.SetTraderReferralCode,
        actionData: {
          relayParams: relayParamsPayload,
          signature,
          referralCode: referralCodeHex,
        },
      };

      const sendParams: SendParam = getMultichainTransferSendParams({
        dstChainId: chainId,
        account,
        srcChainId,
        amountLD: quoteResult.data.amount,
        composeGas: quoteResult.data.composeGas,
        isToGmx: true,
        action,
      });

      const sourceChainStargateAddress = sourceChainDepositTokenId.stargate;

      const value =
        sourceChainDepositTokenId.address === zeroAddress
          ? quoteResult.data.nativeFee + quoteResult.data.amount
          : quoteResult.data.nativeFee;

      const txnResult = await sendWalletTransaction({
        chainId: srcChainId,
        to: sourceChainStargateAddress,
        signer,
        validateBeforeSend: () => assertCrossChainDepositWallet(signer, account),
        callData: encodeFunctionData({
          abi: abis.IStargate,
          functionName: "send",
          args: [sendParams, quoteFromNativeFee(quoteResult.data.nativeFee), account],
        }),
        value,
      });

      const receipt = await txnResult.wait();

      if (callAfterSuccess) {
        callAfterSuccess(referralCode);
      }

      if (receipt.status === "success") {
        setReferralCode("");
      }

      helperToast.success(
        <>
          <Trans>Referral code added</Trans>
          <br />
          <br />
          <Trans>Changes may take a few minutes to appear</Trans>
        </>
      );
    } catch (error) {
      toastCustomOrStargateError(chainId, error);
    } finally {
      setIsSubmitting(false);
      setIsValidating(false);
    }
  }

  const buttonState = getReferralCodeButtonState({
    type,
    referralCode,
    userReferralCodeString,
    hasOutdatedUi,
    isApproving,
    isSubmitting,
    isValidating,
    referralCodeExists,
    isLoadingQuote: quoteResult.isLoading || !quoteResult.data || !isAllowanceLoaded,
    needsApproval,
    depositWalletError: depositWalletError && { ...depositWalletError, onSubmit: depositWalletError.onClick },
    depositTokenSymbol: sourceChainDepositTokenId?.symbol,
    onSubmit: handleSubmit,
    onApprove: handleApprove,
  });

  useEffect(() => {
    let cancelled = false;
    async function checkReferralCode() {
      if (debouncedReferralCode === "" || !REFERRAL_CODE_REGEX.test(debouncedReferralCode)) {
        setIsValidating(false);
        setReferralCodeExists(false);
        return;
      }

      setIsValidating(true);
      const codeExists = await validateReferralCodeExists(debouncedReferralCode, chainId);
      if (!cancelled) {
        setReferralCodeExists(codeExists);
        setIsValidating(false);
      }
    }
    checkReferralCode();
    return () => {
      cancelled = true;
    };
  }, [debouncedReferralCode, chainId]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        buttonState.onSubmit?.(event);
      }}
      className="flex flex-col gap-12"
    >
      <ReferralCodeInput ref={inputRef} disabled={isSubmitting} value={referralCode} onChange={setReferralCode} />
      {srcChainId && (
        <SyntheticsInfoRow
          label={t`Network fee`}
          labelClassName="whitespace-nowrap"
          value={
            quoteResult.networkFee !== undefined ? (
              <NetworkFeeValue
                amount={quoteResult.networkFee}
                usd={quoteResult.networkFeeUsd}
                decimals={getViemChain(srcChainId).nativeCurrency.decimals}
                symbol={getViemChain(srcChainId).nativeCurrency.symbol}
                source={getSourceChainNetworkFeeSource(srcChainId)}
                isExpress={false}
              />
            ) : (
              "..."
            )
          }
        />
      )}

      <ButtonTooltipWrapper content={buttonState.errorDescription} isHandlerDisabled={buttonState.disabled}>
        <Button variant="primary-action" type="submit" disabled={buttonState.disabled}>
          {buttonState.text}
        </Button>
      </ButtonTooltipWrapper>
    </form>
  );
}
