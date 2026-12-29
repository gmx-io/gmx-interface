import { useCallback, useMemo } from "react";

import {
  EXPRESS_TRADING_ALLOWED_ACTIONS_WARN_HIDDEN_KEY,
  EXPRESS_TRADING_EXPIRED_SUBACCOUNT_WARN_HIDDEN_KEY,
  EXPRESS_TRADING_LEGACY_SUBACCOUNT_WARN_HIDDEN_KEY,
  EXPRESS_TRADING_NATIVE_TOKEN_WARN_HIDDEN_KEY,
  EXPRESS_TRADING_NONCE_EXPIRED_WARN_HIDDEN_KEY,
  EXPRESS_TRADING_WRAP_OR_UNWRAP_WARN_HIDDEN_KEY,
} from "config/localStorage";
import { selectIsExpressTransactionAvailable } from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccount,
  selectChainId,
  selectIsLegacySubaccountActive,
  selectRawSubaccount,
  selectSrcChainId,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectExternalSwapBlockReason,
  selectExternalSwapDesirability,
  selectIsExternalSwapDisabledByExpressSchema,
  selectIsOneClickActiveByUser,
  selectRawExternalSwapDesirability,
  selectTradeboxTradeFlags,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { ExpressTxnParams } from "domain/synthetics/express";
import { getOrderRelayRouterAddress } from "domain/synthetics/express/expressOrderUtils";
import { getIsWalletClassicFallback } from "domain/synthetics/express/validateMultichainExpressSubmit";
import {
  getIsSubaccountActionsExceeded,
  getIsSubaccountApprovalInvalid,
  getIsSubaccountExpired,
  getIsSubaccountNonceExpired,
  getMaxSubaccountActions,
  getSubaccountExpiresAt,
} from "domain/synthetics/subaccount";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";

export function useExpressTradingWarnings({
  isWrapOrUnwrap,
  expressParams,
  payTokenAddress,
  isGmxAccount,
  showExternalSwapWarnings,
  canFallBackToClassic,
}: {
  isWrapOrUnwrap: boolean;
  payTokenAddress: string | undefined;
  expressParams: ExpressTxnParams | undefined;
  isGmxAccount: boolean;
  showExternalSwapWarnings: boolean;
  canFallBackToClassic: boolean | undefined;
}) {
  const account = useSelector(selectAccount);
  const chainId = useSelector(selectChainId);
  const srcChainId = useSelector(selectSrcChainId);
  const tradeFlags = useSelector(selectTradeboxTradeFlags);
  const tokensData = useSelector(selectTokensData);
  const isExpressTransactionAvailable = useSelector(selectIsExpressTransactionAvailable);
  const rawSubaccount = useSelector(selectRawSubaccount);
  const isLegacySubaccountActive = useSelector(selectIsLegacySubaccountActive);
  const isOneClickActiveByUser = useSelector(selectIsOneClickActiveByUser);
  const externalSwapDesirability = useSelector(selectExternalSwapDesirability);
  const rawExternalSwapDesirability = useSelector(selectRawExternalSwapDesirability);
  const externalSwapBlockReason = useSelector(selectExternalSwapBlockReason);
  const isExternalSwapBlockedByGasConflict = useSelector(selectIsExternalSwapDisabledByExpressSchema);

  const isNativePayment = payTokenAddress === NATIVE_TOKEN_ADDRESS;
  const subaccountValidations = expressParams?.subaccountValidations;

  const [nativeTokenWarningHidden] = useLocalStorageSerializeKey(EXPRESS_TRADING_NATIVE_TOKEN_WARN_HIDDEN_KEY, false);
  const [wrapOrUnwrapWarningHidden] = useLocalStorageSerializeKey(
    EXPRESS_TRADING_WRAP_OR_UNWRAP_WARN_HIDDEN_KEY,
    false
  );

  const [expiredSubaccountWarningDismissedKey, setExpiredSubaccountWarningDismissedKey] =
    useLocalStorageSerializeKey<string>(EXPRESS_TRADING_EXPIRED_SUBACCOUNT_WARN_HIDDEN_KEY, "");
  const [allowedActionsWarningDismissedKey, setAllowedActionsWarningDismissedKey] = useLocalStorageSerializeKey<string>(
    EXPRESS_TRADING_ALLOWED_ACTIONS_WARN_HIDDEN_KEY,
    ""
  );
  const [nonceExpiredWarningDismissedKey, setNonceExpiredWarningDismissedKey] = useLocalStorageSerializeKey<string>(
    EXPRESS_TRADING_NONCE_EXPIRED_WARN_HIDDEN_KEY,
    ""
  );
  const [legacySubaccountWarningDismissedKey, setLegacySubaccountWarningDismissedKey] =
    useLocalStorageSerializeKey<string>(EXPRESS_TRADING_LEGACY_SUBACCOUNT_WARN_HIDDEN_KEY, "");
  const legacySubaccountWarningKey = getOneClickWarningDismissalKey([account, chainId]);

  const expiredSubaccountWarningKey = useMemo(
    () =>
      rawSubaccount
        ? getOneClickWarningDismissalKey([
            account,
            chainId,
            isGmxAccount,
            rawSubaccount.address,
            getSubaccountExpiresAt(rawSubaccount),
          ])
        : undefined,
    [account, chainId, isGmxAccount, rawSubaccount]
  );
  const allowedActionsWarningKey = useMemo(
    () =>
      rawSubaccount
        ? getOneClickWarningDismissalKey([
            account,
            chainId,
            isGmxAccount,
            rawSubaccount.address,
            getMaxSubaccountActions(rawSubaccount),
          ])
        : undefined,
    [account, chainId, isGmxAccount, rawSubaccount]
  );
  const nonceExpiredWarningKey = useMemo(
    () =>
      rawSubaccount
        ? getOneClickWarningDismissalKey([
            account,
            chainId,
            isGmxAccount,
            rawSubaccount.address,
            rawSubaccount.signedApproval.nonce,
          ])
        : undefined,
    [account, chainId, isGmxAccount, rawSubaccount]
  );

  const isSubaccountApprovalInvalid = Boolean(
    isExpressTransactionAvailable &&
      rawSubaccount &&
      (subaccountValidations?.isApprovalInvalid ??
        getIsSubaccountApprovalInvalid({
          chainId,
          signedApproval: rawSubaccount.signedApproval,
          subaccountRouterAddress: getOrderRelayRouterAddress(chainId, true, isGmxAccount),
          onchainData: rawSubaccount.onchainData,
          signerChainId: srcChainId ?? chainId,
        }))
  );

  const isSubaccountApprovalForAnotherNetwork =
    isSubaccountApprovalInvalid &&
    rawSubaccount !== undefined &&
    rawSubaccount.signedApproval.signatureChainId !== rawSubaccount.signerChainId;

  const isSubaccountNonceExpired = Boolean(
    isExpressTransactionAvailable &&
      rawSubaccount &&
      (subaccountValidations?.isNonceExpired ?? getIsSubaccountNonceExpired(rawSubaccount))
  );
  // an earlier approval from this browser can take the nonce of saved limits, so the text about another browser is wrong
  const isLimitsUpdateOutdated = isSubaccountNonceExpired && Boolean(rawSubaccount?.signedApproval.isLimitsUpdate);

  const conditions = {
    shouldShowWrapOrUnwrapWarning: isExpressTransactionAvailable && isWrapOrUnwrap && !wrapOrUnwrapWarningHidden,
    shouldShowNativeTokenWarning:
      !tradeFlags?.isTrigger && isExpressTransactionAvailable && isNativePayment && !nativeTokenWarningHidden,
    shouldShowLegacySubaccountWarning:
      isExpressTransactionAvailable &&
      isLegacySubaccountActive &&
      legacySubaccountWarningDismissedKey !== legacySubaccountWarningKey,
    shouldShowExpiredSubaccountWarning:
      isExpressTransactionAvailable &&
      rawSubaccount &&
      (subaccountValidations?.isExpired ?? getIsSubaccountExpired(rawSubaccount)) &&
      expiredSubaccountWarningDismissedKey !== expiredSubaccountWarningKey,
    shouldShowNonceExpiredWarning:
      isSubaccountNonceExpired && !isLimitsUpdateOutdated && nonceExpiredWarningDismissedKey !== nonceExpiredWarningKey,
    shouldShowAllowedActionsWarning:
      isExpressTransactionAvailable &&
      rawSubaccount &&
      (subaccountValidations?.isActionsExceeded ?? getIsSubaccountActionsExceeded(rawSubaccount, 1)) &&
      allowedActionsWarningDismissedKey !== allowedActionsWarningKey,
    shouldShowOutOfGasPaymentBalanceWarning:
      !isGmxAccount && getIsWalletClassicFallback({ expressParams, tokensData, canFallBackToClassic }),
    shouldShowSubaccountApprovalInvalidWarning:
      (isSubaccountApprovalInvalid && !isSubaccountApprovalForAnotherNetwork) || isLimitsUpdateOutdated,
    shouldShowSubaccountApprovalForAnotherNetworkWarning: isSubaccountApprovalForAnotherNetwork,
    shouldShowExternalSwapSubaccountBlockedWarning:
      showExternalSwapWarnings && externalSwapDesirability === "required" && isOneClickActiveByUser,
    shouldShowExternalSwapGasConflictRequiredWarning:
      showExternalSwapWarnings &&
      externalSwapDesirability === "required" &&
      !isOneClickActiveByUser &&
      isExternalSwapBlockedByGasConflict,
    shouldShowExternalSwapGasConflictOptionalWarning:
      showExternalSwapWarnings &&
      externalSwapDesirability === "optional" &&
      !isOneClickActiveByUser &&
      isExternalSwapBlockedByGasConflict,
    shouldShowExternalSwapPausedByFailureWarning:
      showExternalSwapWarnings && externalSwapBlockReason === "temporarilyDisabledByFailure",
    shouldShowExternalSwapNoRouteWarning:
      showExternalSwapWarnings &&
      rawExternalSwapDesirability === "required" &&
      externalSwapBlockReason === "noRouteFound",
    shouldShowExternalSwapTwapNotSupportedWarning:
      showExternalSwapWarnings &&
      rawExternalSwapDesirability === "required" &&
      externalSwapBlockReason === "orderTypeNotSupported" &&
      Boolean(tradeFlags?.isTwap && tradeFlags?.isSwap),
  };

  const shouldShowWarning = Object.values(conditions).some(Boolean);

  const dismissExpiredSubaccountWarning = useCallback(() => {
    if (expiredSubaccountWarningKey) {
      setExpiredSubaccountWarningDismissedKey(expiredSubaccountWarningKey);
    }
  }, [expiredSubaccountWarningKey, setExpiredSubaccountWarningDismissedKey]);

  const dismissAllowedActionsWarning = useCallback(() => {
    if (allowedActionsWarningKey) {
      setAllowedActionsWarningDismissedKey(allowedActionsWarningKey);
    }
  }, [allowedActionsWarningKey, setAllowedActionsWarningDismissedKey]);

  const dismissLegacySubaccountWarning = useCallback(() => {
    setLegacySubaccountWarningDismissedKey(legacySubaccountWarningKey);
  }, [legacySubaccountWarningKey, setLegacySubaccountWarningDismissedKey]);

  const dismissNonceExpiredWarning = useCallback(() => {
    if (nonceExpiredWarningKey) {
      setNonceExpiredWarningDismissedKey(nonceExpiredWarningKey);
    }
  }, [nonceExpiredWarningKey, setNonceExpiredWarningDismissedKey]);

  return {
    ...conditions,
    shouldShowWarning,
    dismissExpiredSubaccountWarning,
    dismissAllowedActionsWarning,
    dismissNonceExpiredWarning,
    dismissLegacySubaccountWarning,
  };
}

function getOneClickWarningDismissalKey(parts: (string | number | bigint | boolean | undefined)[]): string {
  return parts.map((part) => (part === undefined ? "" : part.toString())).join(":");
}
