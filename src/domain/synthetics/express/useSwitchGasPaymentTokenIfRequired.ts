import { t } from "@lingui/macro";
import { useEffect } from "react";
import { zeroAddress } from "viem";

import { selectUnavailableGasPaymentTokenAddresses } from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectGasPaymentTokenAllowance,
  selectSetGasPaymentTokenReplacement,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectGasPaymentTokenAddress,
  selectGmxAccountGasPaymentTokenAddress,
  selectSetGasPaymentTokenAddress,
  selectSetGmxAccountGasPaymentTokenAddress,
} from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { WalletTxnCostEstimate } from "domain/synthetics/orders/sendBatchOrderTxn";
import { getNeedTokenApprove, type TokensAllowanceData } from "domain/synthetics/tokens";
import { convertToTokenAmount, convertToUsd, TokenData, TokensData } from "domain/tokens";
import { applyMinimalBuffer } from "domain/tokens/useMaxAvailableAmount";
import { useChainId } from "lib/chains";
import { helperToast } from "lib/helperToast";
import { EMPTY_ARRAY, EMPTY_OBJECT, getByKey } from "lib/objects";
import { getGasPaymentTokens } from "sdk/configs/express";
import { getIsConfirmedOutOfGasPaymentTokenBalance } from "sdk/utils/express";

import { type FeeBalancePayability, getFeeBalancePayability } from "./feeBalance";
import { ExpressTxnParams, GasPaymentValidations } from "./types";

// one toast for every gas payment token notice: a newer notice replaces the shown one instead of stacking next to it
export const GAS_PAYMENT_TOKEN_NOTICE_TOAST_ID = "gas-payment-token-notice";

const notifyGasPaymentTokenSwitched = ({
  fromSymbol,
  toSymbol,
  isGmxAccount,
}: {
  fromSymbol: string;
  toSymbol: string;
  isGmxAccount: boolean;
}) => {
  const content = isGmxAccount
    ? t`Not enough ${fromSymbol} in your GMX Account for fees. Gas payment token switched to ${toSymbol}`
    : t`Not enough ${fromSymbol} in your wallet for fees. Gas payment token switched to ${toSymbol}`;

  helperToast.infoOrUpdate(content, GAS_PAYMENT_TOKEN_NOTICE_TOAST_ID);
};

export function findNextGasPaymentToken({
  chainId,
  tokensData,
  gasPaymentToken,
  gasPaymentTokenAmount,
  payAmounts,
  isGmxAccount,
  excludeTokenAddresses,
  tokensAllowanceData,
}: {
  chainId: number;
  tokensData: TokensData | undefined;
  gasPaymentToken: TokenData;
  gasPaymentTokenAmount: bigint;
  payAmounts: Record<string, bigint>;
  isGmxAccount: boolean;
  excludeTokenAddresses?: string[];
  tokensAllowanceData?: TokensAllowanceData;
}): string | undefined {
  const usdValue = convertToUsd(gasPaymentTokenAmount, gasPaymentToken.decimals, gasPaymentToken.prices.minPrice);
  if (usdValue === undefined) return undefined;

  return getGasPaymentTokens(chainId).find((tokenAddress) => {
    if (excludeTokenAddresses?.includes(tokenAddress)) return false;

    const tokenData = getByKey(tokensData, tokenAddress);
    if (!tokenData || tokenData.address === gasPaymentToken.address) return false;

    const requiredGasAmount = convertToTokenAmount(usdValue, tokenData.decimals, tokenData.prices.minPrice);
    if (requiredGasAmount === undefined) return false;

    const balance = isGmxAccount ? tokenData.gmxAccountBalance : tokenData.walletBalance;
    if (balance === undefined) return false;

    const candidatePayOverlap = payAmounts[tokenAddress] ?? 0n;
    const requiredAmount = candidatePayOverlap + applyMinimalBuffer(requiredGasAmount);
    if (balance <= requiredAmount) return false;

    return !tokensAllowanceData || !getNeedTokenApprove(tokensAllowanceData, tokenAddress, requiredAmount, EMPTY_ARRAY);
  });
}

/**
 * Like `getFeeBalancePayability`, but the balance can still pay when another of its gas payment tokens covers
 * the fee (the fee form switches to it) or when the saved token only lacks an approval.
 * Without an estimate (the saved wallet token can't pay fees right now), any usable wallet gas token counts as paying,
 * and otherwise the order goes as a Classic transaction that pays its execution fee and submission gas in the native token
 */
export function getFeeBalancePayabilityWithAnyGasToken({
  chainId,
  isGmxAccount,
  expressParams,
  tokensData,
  payAmounts,
  unavailableTokenAddresses,
  classicExecutionFeeAmount,
  classicTxnCost,
}: {
  chainId: number;
  isGmxAccount: boolean;
  expressParams: ExpressTxnParams | undefined;
  tokensData: TokensData | undefined;
  payAmounts: Record<string, bigint>;
  unavailableTokenAddresses: string[];
  classicExecutionFeeAmount: bigint | undefined;
  /** the gas to submit the Classic transaction, paid on top of its execution fee */
  classicTxnCost: WalletTxnCostEstimate | undefined;
}): FeeBalancePayability {
  if (!expressParams && !isGmxAccount) {
    const walletBalances = getGasPaymentTokens(chainId)
      .filter((tokenAddress) => !unavailableTokenAddresses.includes(tokenAddress))
      .map((tokenAddress) => getByKey(tokensData, tokenAddress)?.walletBalance);

    if (walletBalances.some((balance) => balance === undefined)) return "unknown";
    if (walletBalances.some((balance) => (balance ?? 0n) > 0n)) return "can";

    const nativeBalance = getByKey(tokensData, zeroAddress)?.walletBalance;
    if (nativeBalance === undefined || classicExecutionFeeAmount === undefined) return "unknown";
    if (nativeBalance < classicExecutionFeeAmount) return "cannot";
    if (classicTxnCost === undefined) return "unknown";
    if ("isInsufficientFunds" in classicTxnCost) return "cannot";

    return nativeBalance >= classicExecutionFeeAmount + classicTxnCost.gasCost ? "can" : "cannot";
  }

  if (!expressParams || !getIsConfirmedOutOfGasPaymentTokenBalance(expressParams.gasPaymentValidations)) {
    return expressParams?.gasPaymentValidations.isGasPaymentTokenBalanceLoaded
      ? "can"
      : getFeeBalancePayability({ isGmxAccount, expressParams, tokensData });
  }

  const anotherGasPaymentToken = findNextGasPaymentToken({
    chainId,
    tokensData,
    gasPaymentToken: expressParams.gasPaymentParams.gasPaymentToken,
    gasPaymentTokenAmount: expressParams.gasPaymentParams.gasPaymentTokenAmount,
    payAmounts,
    isGmxAccount,
    excludeTokenAddresses: unavailableTokenAddresses,
  });

  return anotherGasPaymentToken ? "can" : getFeeBalancePayability({ isGmxAccount, expressParams, tokensData });
}

export function findGasPaymentTokenWithPositiveBalance({
  chainId,
  tokensData,
  isGmxAccount,
  excludeTokenAddresses,
}: {
  chainId: number;
  tokensData: TokensData | undefined;
  isGmxAccount: boolean;
  excludeTokenAddresses?: string[];
}): string | undefined {
  return getGasPaymentTokens(chainId).find((tokenAddress) => {
    if (excludeTokenAddresses?.includes(tokenAddress)) return false;

    const tokenData = getByKey(tokensData, tokenAddress);
    if (!tokenData) return false;

    const balance = isGmxAccount ? tokenData.gmxAccountBalance : tokenData.walletBalance;
    return (balance ?? 0n) > 0n;
  });
}

// Prefers an already approved token; an unapproved one only when the fee is paid with the saved token,
// otherwise the fallback to a non-saved token would override it again
export function getGasPaymentTokenToSwitchTo({
  savedGasPaymentTokenAddress,
  tokensAllowanceData,
  ...params
}: Parameters<typeof findNextGasPaymentToken>[0] & {
  savedGasPaymentTokenAddress: string | undefined;
}): string | undefined {
  if (params.isGmxAccount) {
    return findNextGasPaymentToken(params);
  }

  const isSavedGasPaymentToken = params.gasPaymentToken.address === savedGasPaymentTokenAddress;
  const excludeTokenAddresses =
    savedGasPaymentTokenAddress !== undefined
      ? [...(params.excludeTokenAddresses ?? []), savedGasPaymentTokenAddress]
      : params.excludeTokenAddresses;

  return (
    findNextGasPaymentToken({
      ...params,
      excludeTokenAddresses,
      tokensAllowanceData: tokensAllowanceData ?? EMPTY_OBJECT,
    }) ?? (isSavedGasPaymentToken ? findNextGasPaymentToken({ ...params, excludeTokenAddresses }) : undefined)
  );
}

export function useSwitchGasPaymentTokenIfRequiredFromExpressParams({
  expressParams,
  payAmounts,
  isGmxAccount,
  canSwitchGasPaymentToken,
}: {
  expressParams: Pick<ExpressTxnParams, "gasPaymentValidations" | "gasPaymentParams"> | undefined;
  payAmounts: Record<string, bigint>;
  isGmxAccount: boolean;
  canSwitchGasPaymentToken: boolean;
}) {
  useSwitchGasPaymentTokenIfRequired({
    gasPaymentValidations: expressParams?.gasPaymentValidations,
    gasPaymentToken: expressParams?.gasPaymentParams.gasPaymentToken,
    gasPaymentTokenAmount: expressParams?.gasPaymentParams.gasPaymentTokenAmount,
    payAmounts,
    isGmxAccount,
    canSwitchGasPaymentToken,
  });
}

export function useSwitchGasPaymentTokenIfRequired({
  gasPaymentValidations,
  gasPaymentToken,
  gasPaymentTokenAmount,
  payAmounts,
  isGmxAccount,
  canSwitchGasPaymentToken,
}: {
  gasPaymentValidations: GasPaymentValidations | undefined;
  gasPaymentToken: TokenData | undefined;
  gasPaymentTokenAmount: bigint | undefined;
  payAmounts: Record<string, bigint>;
  isGmxAccount: boolean;
  canSwitchGasPaymentToken: boolean;
}) {
  const { chainId } = useChainId();
  const setGasPaymentTokenAddress = useSelector(selectSetGasPaymentTokenAddress);
  const setGmxAccountGasPaymentTokenAddress = useSelector(selectSetGmxAccountGasPaymentTokenAddress);
  const tokensData = useSelector(selectTokensData);
  const savedGasPaymentTokenAddress = useSelector(selectGasPaymentTokenAddress);
  const savedGmxAccountGasPaymentTokenAddress = useSelector(selectGmxAccountGasPaymentTokenAddress);
  const setGasPaymentTokenReplacement = useSelector(selectSetGasPaymentTokenReplacement);
  const gasPaymentTokenAllowance = useSelector(selectGasPaymentTokenAllowance);
  const tokensAllowanceData = gasPaymentTokenAllowance?.tokensAllowanceData;
  const unavailableTokenAddresses = useSelector(selectUnavailableGasPaymentTokenAddresses);
  const isSavedTokenUnavailable = unavailableTokenAddresses.includes(
    isGmxAccount ? savedGmxAccountGasPaymentTokenAddress : savedGasPaymentTokenAddress
  );

  useEffect(
    function clearGasPaymentTokenReplacement() {
      if (!isSavedTokenUnavailable) {
        setGasPaymentTokenReplacement(isGmxAccount, undefined);
      }
    },
    [isGmxAccount, isSavedTokenUnavailable, setGasPaymentTokenReplacement]
  );

  useEffect(
    function switchGasPaymentToken() {
      if (
        !canSwitchGasPaymentToken ||
        !getIsConfirmedOutOfGasPaymentTokenBalance(gasPaymentValidations) ||
        !gasPaymentToken ||
        gasPaymentTokenAmount === undefined
      )
        return;

      const anotherGasToken = getGasPaymentTokenToSwitchTo({
        chainId,
        tokensData,
        gasPaymentToken,
        gasPaymentTokenAmount,
        payAmounts,
        isGmxAccount,
        savedGasPaymentTokenAddress,
        tokensAllowanceData,
        excludeTokenAddresses: unavailableTokenAddresses,
      });

      if (!anotherGasToken || anotherGasToken === gasPaymentToken.address) return;

      // saving it would replace a saved token that can't pay only for now
      if (isSavedTokenUnavailable) {
        setGasPaymentTokenReplacement(isGmxAccount, anotherGasToken);
        return;
      }

      const newTokenData = getByKey(tokensData, anotherGasToken);
      if (isGmxAccount) {
        setGmxAccountGasPaymentTokenAddress(anotherGasToken);
      } else {
        setGasPaymentTokenAddress(anotherGasToken);
      }
      if (newTokenData) {
        notifyGasPaymentTokenSwitched({
          fromSymbol: gasPaymentToken.symbol,
          toSymbol: newTokenData.symbol,
          isGmxAccount,
        });
      }
    },
    [
      canSwitchGasPaymentToken,
      chainId,
      gasPaymentToken,
      gasPaymentTokenAmount,
      isGmxAccount,
      gasPaymentValidations,
      setGmxAccountGasPaymentTokenAddress,
      payAmounts,
      setGasPaymentTokenAddress,
      tokensData,
      savedGasPaymentTokenAddress,
      tokensAllowanceData,
      unavailableTokenAddresses,
      isSavedTokenUnavailable,
      setGasPaymentTokenReplacement,
    ]
  );
}
