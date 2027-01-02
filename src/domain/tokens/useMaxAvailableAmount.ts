import { t } from "@lingui/macro";

import { getSourceChainDecimalsMapped } from "config/multichain";
import {
  getInsufficientFeeAction,
  getNetworkFeeSource,
  getNetworkFeeSourceLabel,
  getSourceChainNetworkFeeSource,
  type NetworkFeeSource,
} from "domain/synthetics/fees/networkFeeSource";
import { TokenData, convertToTokenAmount, convertToUsd } from "domain/synthetics/tokens";
import { useChainId } from "lib/chains";
import { adjustForDecimals, formatAmountFree, formatBalanceAmount } from "lib/numbers";
import { ContractsChainId, SourceChainId } from "sdk/configs/chains";
import { getResidualGasReserveUsd } from "sdk/configs/fees";
import { bigMath } from "sdk/utils/bigmath";

import { getLowGasPaymentTokenBalanceWarning } from "components/Errors/LowGasPaymentTokenBalanceWarning";

export type MaxActionSelection = "max" | "keepGas";

export type MaxActionsState = {
  selected: MaxActionSelection | undefined;
  isLoading: boolean;
  isFeeUnavailable: boolean;
  isInsufficientForFee: boolean;
  showKeepGas: boolean;
  maxTooltip: string | undefined;
  keepGasTooltip: string | undefined;
};

export const DEFAULT_MAX_ACTIONS_STATE: MaxActionsState = {
  selected: undefined,
  isLoading: false,
  isFeeUnavailable: false,
  isInsufficientForFee: false,
  showKeepGas: false,
  maxTooltip: undefined,
  keepGasTooltip: undefined,
};

export function applyMinimalBuffer(value: bigint): bigint {
  return bigMath.mulDiv(value, 13n, 10n);
}

export function applyValidMinimalBuffer(value: bigint): bigint {
  return bigMath.mulDiv(value, 14n, 10n);
}

export type MaxAvailableTokenAmountDetails = {
  maxAvailableAmount: bigint;
  keepGasAmount: bigint | undefined;
  feeHoldbackAmount: bigint;
  reserveAmount: bigint | undefined;
  isFeeLoading: boolean;
  isFeeUnavailable: boolean;
  isInsufficientForFee: boolean;
};

const EMPTY_DETAILS: MaxAvailableTokenAmountDetails = {
  maxAvailableAmount: 0n,
  keepGasAmount: undefined,
  feeHoldbackAmount: 0n,
  reserveAmount: undefined,
  isFeeLoading: false,
  isFeeUnavailable: false,
  isInsufficientForFee: false,
};

function getEffectiveFeeTokenAmount(feeTokenAmount: bigint | undefined, fallbackFeeTokenAmount: bigint | undefined) {
  return feeTokenAmount !== undefined && feeTokenAmount > 0n
    ? feeTokenAmount
    : fallbackFeeTokenAmount ?? feeTokenAmount;
}

export function getMaxAvailableTokenAmount({
  chainId,
  fromTokenAddress,
  fromTokenBalance,
  additionalTokenBalance = 0n,
  feeToken,
  feeTokenAmount,
  fallbackFeeTokenAmount,
  reserveFeeTokenAmount,
  fallbackReserveFeeTokenAmount,
  reserveToken,
  isFeeEstimationFailed = false,
  isFeeUpperBound = false,
}: {
  chainId: ContractsChainId;
  fromTokenAddress: string | undefined;
  fromTokenBalance: bigint | undefined;
  /** Reusable wrapped collateral cannot fund native fees. */
  additionalTokenBalance?: bigint;
  feeToken: TokenData | undefined;
  feeTokenAmount: bigint | undefined;
  fallbackFeeTokenAmount: bigint | undefined;
  reserveFeeTokenAmount?: bigint;
  fallbackReserveFeeTokenAmount?: bigint;
  reserveToken: TokenData | undefined;
  isFeeEstimationFailed?: boolean;
  isFeeUpperBound?: boolean;
}): MaxAvailableTokenAmountDetails {
  if (fromTokenBalance === undefined) {
    return EMPTY_DETAILS;
  }

  const sameSourceFee = feeToken !== undefined && feeToken.address === fromTokenAddress;
  const effectiveFee = getEffectiveFeeTokenAmount(feeTokenAmount, fallbackFeeTokenAmount);

  if (sameSourceFee && effectiveFee === undefined) {
    return isFeeEstimationFailed
      ? { ...EMPTY_DETAILS, isFeeUnavailable: true }
      : { ...EMPTY_DETAILS, isFeeLoading: true };
  }

  const feeHoldbackAmount = sameSourceFee
    ? isFeeUpperBound
      ? effectiveFee!
      : applyValidMinimalBuffer(effectiveFee!)
    : 0n;
  const isInsufficientForFee =
    sameSourceFee &&
    (fromTokenBalance < feeHoldbackAmount || (fromTokenBalance === feeHoldbackAmount && additionalTokenBalance === 0n));
  const maxAvailableAmount = isInsufficientForFee ? 0n : fromTokenBalance - feeHoldbackAmount + additionalTokenBalance;

  const reserveFee = getEffectiveFeeTokenAmount(
    reserveFeeTokenAmount ?? feeTokenAmount,
    fallbackReserveFeeTokenAmount ?? fallbackFeeTokenAmount
  );
  const feeUsd =
    feeToken !== undefined && reserveFee !== undefined
      ? convertToUsd(reserveFee, feeToken.decimals, feeToken.prices.maxPrice)!
      : 0n;
  const reserveUsd = getResidualGasReserveUsd(chainId, feeUsd);

  const reserveEligible = reserveToken !== undefined && reserveToken.address === fromTokenAddress;
  const reserveAmount = reserveEligible
    ? convertToTokenAmount(reserveUsd, reserveToken.decimals, reserveToken.prices.minPrice)!
    : undefined;

  const keepGasAmount =
    reserveAmount !== undefined && maxAvailableAmount - reserveAmount > 0n
      ? maxAvailableAmount - reserveAmount
      : undefined;

  return {
    maxAvailableAmount,
    keepGasAmount,
    feeHoldbackAmount,
    reserveAmount,
    isFeeLoading: false,
    isFeeUnavailable: false,
    isInsufficientForFee,
  };
}

function getIsFilledWith({
  fromTokenAmount,
  fromTokenBalance,
  fillAmount,
}: {
  fromTokenAmount: bigint;
  fromTokenBalance: bigint;
  fillAmount: bigint;
}): boolean {
  const heldBackAmount = fromTokenBalance - fillAmount;
  const heldBackSlackAmount = heldBackAmount - bigMath.mulDiv(heldBackAmount, 13n, 14n);

  return bigMath.abs(fromTokenAmount - fillAmount) <= heldBackSlackAmount;
}

export function getMaxActionSelection({
  fromTokenAmount,
  fromTokenBalance,
  maxAvailableAmount,
  keepGasAmount,
}: {
  fromTokenAmount: bigint;
  fromTokenBalance: bigint;
  maxAvailableAmount: bigint;
  keepGasAmount: bigint | undefined;
}): MaxActionSelection | undefined {
  if (fromTokenAmount <= 0n) {
    return undefined;
  }

  if (
    maxAvailableAmount > 0n &&
    getIsFilledWith({ fromTokenAmount, fromTokenBalance, fillAmount: maxAvailableAmount })
  ) {
    return "max";
  }

  if (
    keepGasAmount !== undefined &&
    getIsFilledWith({ fromTokenAmount, fromTokenBalance, fillAmount: keepGasAmount })
  ) {
    return "keepGas";
  }

  return undefined;
}

export function shouldShowGasPaymentTokenWarning({
  fromTokenAmount,
  fromTokenBalance,
  maxAvailableAmount,
  keepGasAmount,
  reserveAmount,
  selected,
}: {
  fromTokenAmount: bigint;
  fromTokenBalance: bigint;
  maxAvailableAmount: bigint;
  keepGasAmount: bigint | undefined;
  reserveAmount: bigint | undefined;
  selected: MaxActionSelection | undefined;
}): boolean {
  return (
    reserveAmount !== undefined &&
    selected === undefined &&
    maxAvailableAmount > 0n &&
    fromTokenAmount > 0n &&
    fromTokenAmount <= fromTokenBalance &&
    fromTokenAmount > (keepGasAmount ?? 0n)
  );
}

export function getMaxActionTooltip({
  action,
  feeHoldbackAmount,
  reserveAmount,
  symbol,
  decimals,
  isStable,
  sourceLabel: source,
}: {
  action: MaxActionSelection;
  feeHoldbackAmount: bigint;
  reserveAmount: bigint | undefined;
  symbol: string;
  decimals: number;
  isStable: boolean | undefined;
  sourceLabel: string;
}): string | undefined {
  const holdback = formatBalanceAmount(feeHoldbackAmount, decimals, undefined, { isStable });
  const hasHoldback = feeHoldbackAmount > 0n;
  const hasReserve = reserveAmount !== undefined;

  if (action === "max") {
    if (hasHoldback && hasReserve) {
      return t`Reserves ~${holdback} ${symbol} for this transaction's fee. Leaves no ${symbol} in your ${source} for future Express fees.`;
    }
    if (hasHoldback) {
      return t`Reserves ~${holdback} ${symbol} for this transaction's fee`;
    }
    if (hasReserve) {
      return t`Leaves no ${symbol} in your ${source} for future Express fees`;
    }
    return undefined;
  }

  if (!hasReserve) {
    return undefined;
  }

  const reserve = formatBalanceAmount(reserveAmount, decimals, undefined, { isStable });

  if (hasHoldback) {
    return t`Keeps ${reserve} ${symbol} in your ${source} for future Express fees and ~${holdback} ${symbol} for this transaction's fee`;
  }

  return t`Keeps ${reserve} ${symbol} in your ${source} for future Express fees`;
}

export function getInsufficientFeeTooltip({
  symbol,
  feeHoldbackAmount,
  decimals,
  isStable,
  feeSource,
}: {
  symbol: string;
  feeHoldbackAmount: bigint;
  decimals: number;
  isStable: boolean | undefined;
  feeSource: NetworkFeeSource;
}): string {
  const holdback = formatBalanceAmount(feeHoldbackAmount, decimals, undefined, { isStable });
  const source = getNetworkFeeSourceLabel(feeSource);

  return `${t`Not enough ${symbol} in your ${source} to cover this transaction's fee (~${holdback} ${symbol}).`} ${getInsufficientFeeAction({ tokenSymbol: symbol, feeSource })}`;
}

export function getMaxActionsTooltips({
  isLoading,
  isFeeUnavailable,
  isInsufficientForFee,
  showKeepGas,
  feeHoldbackAmount,
  reserveAmount,
  symbol,
  decimals,
  isStable,
  feeSource,
}: {
  isLoading: boolean;
  isFeeUnavailable: boolean;
  isInsufficientForFee: boolean;
  showKeepGas: boolean;
  feeHoldbackAmount: bigint;
  reserveAmount: bigint | undefined;
  symbol: string;
  decimals: number;
  isStable: boolean | undefined;
  feeSource: NetworkFeeSource;
}): Pick<MaxActionsState, "maxTooltip" | "keepGasTooltip"> {
  const actionTooltipParams = {
    feeHoldbackAmount,
    reserveAmount,
    symbol,
    decimals,
    isStable,
    sourceLabel: getNetworkFeeSourceLabel(feeSource),
  };

  let maxTooltip: string | undefined;
  if (isLoading) {
    maxTooltip = t`Loading fees...`;
  } else if (isFeeUnavailable) {
    maxTooltip = t`Network fee unavailable`;
  } else if (isInsufficientForFee) {
    maxTooltip = getInsufficientFeeTooltip({ symbol, feeHoldbackAmount, decimals, isStable, feeSource });
  } else {
    maxTooltip = getMaxActionTooltip({ action: "max", ...actionTooltipParams });
  }

  let keepGasTooltip: string | undefined;
  if (showKeepGas) {
    keepGasTooltip = isLoading
      ? t`Loading fees...`
      : getMaxActionTooltip({ action: "keepGas", ...actionTooltipParams });
  }

  return { maxTooltip, keepGasTooltip };
}

export function useMaxAvailableAmount({
  fromToken,
  fromTokenBalance,
  additionalTokenBalance = 0n,
  fromTokenAmount = 0n,
  isLoading = false,
  srcChainId,
  feeToken,
  feeTokenAmount,
  fallbackFeeTokenAmount,
  reserveFeeTokenAmount,
  fallbackReserveFeeTokenAmount,
  reserveToken,
  isFeeEstimationFailed = false,
  isFeeUpperBound = false,
  isGmxAccount = false,
}: {
  fromToken: TokenData | undefined;
  fromTokenBalance: bigint | undefined;
  additionalTokenBalance?: bigint;
  fromTokenAmount: bigint | undefined;
  isLoading?: boolean;
  srcChainId?: SourceChainId;
  feeToken?: TokenData;
  feeTokenAmount?: bigint;
  fallbackFeeTokenAmount?: bigint;
  reserveFeeTokenAmount?: bigint;
  fallbackReserveFeeTokenAmount?: bigint;
  reserveToken?: TokenData;
  isFeeEstimationFailed?: boolean;
  isFeeUpperBound?: boolean;
  isGmxAccount?: boolean;
}): {
  formattedBalance: string;
  formattedMaxAvailableAmount: string;
  formattedKeepGasAmount: string | undefined;
  maxAvailableAmount: bigint;
  reserveAmount: bigint | undefined;
  feeHoldbackAmount: bigint;
  maxActions: MaxActionsState;
  gasPaymentTokenWarningContent: string | undefined;
} {
  const { chainId } = useChainId();

  const details = getMaxAvailableTokenAmount({
    chainId,
    fromTokenAddress: fromToken?.address,
    fromTokenBalance,
    additionalTokenBalance,
    feeToken,
    feeTokenAmount,
    fallbackFeeTokenAmount,
    reserveFeeTokenAmount,
    fallbackReserveFeeTokenAmount,
    reserveToken,
    isFeeEstimationFailed,
    isFeeUpperBound,
  });

  if (fromToken === undefined || fromTokenBalance === undefined) {
    return {
      formattedBalance: "",
      formattedMaxAvailableAmount: "",
      formattedKeepGasAmount: undefined,
      maxAvailableAmount: 0n,
      reserveAmount: undefined,
      feeHoldbackAmount: 0n,
      maxActions: DEFAULT_MAX_ACTIONS_STATE,
      gasPaymentTokenWarningContent: undefined,
    };
  }

  const decimals = srcChainId
    ? getSourceChainDecimalsMapped(chainId, srcChainId, fromToken.address) ?? fromToken.decimals
    : fromToken.decimals;

  const formattedBalance = formatBalanceAmount(fromTokenBalance, decimals, undefined, {
    isStable: fromToken.isStable,
  });

  const {
    maxAvailableAmount,
    keepGasAmount,
    feeHoldbackAmount,
    reserveAmount,
    isFeeUnavailable,
    isInsufficientForFee,
  } = details;

  const sameSourceFee = feeToken !== undefined && feeToken.address === fromToken.address;
  const isSourceChain = srcChainId !== undefined && srcChainId !== chainId;
  const feeSource = isSourceChain ? getSourceChainNetworkFeeSource(srcChainId) : getNetworkFeeSource({ isGmxAccount });

  const isActionsLoading = details.isFeeLoading || (isLoading && sameSourceFee);
  const showKeepGas = keepGasAmount !== undefined;
  const toInputDecimals = (amount: bigint) => adjustForDecimals(amount, decimals, fromToken.decimals);
  const selected = getMaxActionSelection({
    fromTokenAmount,
    fromTokenBalance: toInputDecimals(fromTokenBalance + additionalTokenBalance),
    maxAvailableAmount: toInputDecimals(maxAvailableAmount),
    keepGasAmount: keepGasAmount !== undefined ? toInputDecimals(keepGasAmount) : undefined,
  });

  const maxActions: MaxActionsState = {
    selected,
    isLoading: isActionsLoading,
    isFeeUnavailable,
    isInsufficientForFee,
    showKeepGas,
    ...getMaxActionsTooltips({
      isLoading: isActionsLoading,
      isFeeUnavailable,
      isInsufficientForFee,
      showKeepGas,
      feeHoldbackAmount,
      reserveAmount,
      symbol: fromToken.symbol,
      decimals,
      isStable: fromToken.isStable,
      feeSource,
    }),
  };

  const gasPaymentTokenWarningContent =
    !isActionsLoading &&
    shouldShowGasPaymentTokenWarning({
      fromTokenAmount,
      fromTokenBalance,
      maxAvailableAmount,
      keepGasAmount,
      reserveAmount,
      selected,
    })
      ? getLowGasPaymentTokenBalanceWarning({
          chainId: srcChainId ?? chainId,
          isGmxAccount,
          symbol: fromToken.symbol,
        })
      : undefined;

  return {
    formattedBalance,
    formattedMaxAvailableAmount: maxAvailableAmount > 0n ? formatAmountFree(maxAvailableAmount, decimals) : "",
    formattedKeepGasAmount: keepGasAmount !== undefined ? formatAmountFree(keepGasAmount, decimals) : undefined,
    maxAvailableAmount,
    reserveAmount,
    feeHoldbackAmount,
    maxActions,
    gasPaymentTokenWarningContent,
  };
}
