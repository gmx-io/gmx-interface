import { zeroAddress } from "viem";

import { isSettlementChain } from "config/multichain";
import type { TokensData } from "domain/tokens";
import { getByKey } from "lib/objects";
import { bigMath } from "sdk/utils/bigmath";
import { getIsValidExpressParams, type GasPaymentParams } from "sdk/utils/express";
import type { Order } from "sdk/utils/orders/types";

import type { ExpressTxnParams } from "./types";

export type FeeBalanceExpressParams = {
  isGmxAccount: boolean;
  expressParams: ExpressTxnParams | undefined;
};

export type FeeBalanceEstimate = {
  expressParams: ExpressTxnParams | undefined;
  isSettled: boolean;
};

export type FeeBalanceDecision = {
  shouldEstimateOtherBalance: boolean;
  payer: "own" | "other" | undefined;
};

export type FeeBalancePayability = "can" | "cannot" | "unknown";

export function getGasPaymentTokenAmountWithoutSpikeBuffer(
  params: Pick<GasPaymentParams, "gasPaymentTokenAmount" | "feesWithoutSpikeBuffer">
) {
  return params.feesWithoutSpikeBuffer?.gasPaymentTokenAmount ?? params.gasPaymentTokenAmount;
}

export function getGasPaymentTokenAmountForMax(params: GasPaymentParams) {
  return params.gasPaymentTokenAmountForMax ?? params.gasPaymentTokenAmount;
}

export function getTotalRelayerFeeTokenAmountWithoutSpikeBuffer(gasPaymentParams: GasPaymentParams): bigint {
  return (
    gasPaymentParams.feesWithoutSpikeBuffer?.totalRelayerFeeTokenAmount ?? gasPaymentParams.totalRelayerFeeTokenAmount
  );
}

export function getIsGmxAccountOrder(order: Pick<Order, "srcChainId">): boolean {
  return order.srcChainId !== 0n;
}

export function getIsGmxAccountPosition(positionLastSrcChainId: bigint | undefined): boolean {
  return positionLastSrcChainId !== undefined && positionLastSrcChainId !== 0n;
}

export function getIsPositionActionGmxAccount({
  srcChainId,
  isExpressEnabled,
  positionLastSrcChainId,
}: {
  srcChainId: number | undefined;
  isExpressEnabled: boolean;
  positionLastSrcChainId: bigint | undefined;
}): boolean {
  if (srcChainId !== undefined) {
    return true;
  }

  return isExpressEnabled && getIsGmxAccountPosition(positionLastSrcChainId);
}

export function getOrdersActionFeeBalance({
  chainId,
  srcChainId,
  isExpressEnabled,
  orders,
}: {
  chainId: number;
  srcChainId: number | undefined;
  isExpressEnabled: boolean;
  orders: Pick<Order, "srcChainId">[];
}): { isGmxAccount: boolean; canUseOtherBalance: boolean } {
  if (srcChainId !== undefined) {
    return { isGmxAccount: true, canUseOtherBalance: false };
  }

  return {
    isGmxAccount: isExpressEnabled && orders.some(getIsGmxAccountOrder),
    canUseOtherBalance: isExpressEnabled && isSettlementChain(chainId),
  };
}

export function getWalletClassicNativeAmount({
  gasPaymentParams,
  classicExecutionFeeAmount,
  classicTxnCost,
}: Pick<ExpressTxnParams, "gasPaymentParams" | "classicExecutionFeeAmount" | "classicTxnCost">): bigint | undefined {
  if (classicTxnCost === undefined) {
    return bigMath.max(getTotalRelayerFeeTokenAmountWithoutSpikeBuffer(gasPaymentParams), classicExecutionFeeAmount);
  }

  return "isInsufficientFunds" in classicTxnCost ? undefined : classicExecutionFeeAmount + classicTxnCost.gasCost;
}

export function getCanWalletPayClassic({
  expressParams,
  tokensData,
}: {
  expressParams: Pick<ExpressTxnParams, "gasPaymentParams" | "classicExecutionFeeAmount" | "classicTxnCost">;
  tokensData: TokensData | undefined;
}): boolean {
  const nativeTokenBalance = getByKey(tokensData, zeroAddress)?.walletBalance;
  const nativeAmount = getWalletClassicNativeAmount(expressParams);

  return nativeTokenBalance !== undefined && nativeAmount !== undefined && nativeTokenBalance >= nativeAmount;
}

export function getFeeBalancePayability({
  isGmxAccount,
  expressParams,
  tokensData,
}: {
  isGmxAccount: boolean;
  expressParams: ExpressTxnParams | undefined;
  tokensData: TokensData | undefined;
}): FeeBalancePayability {
  if (expressParams && getIsValidExpressParams(expressParams)) {
    return "can";
  }

  if (expressParams && !expressParams.gasPaymentValidations.isGasPaymentTokenBalanceLoaded) {
    return "unknown";
  }

  if (isGmxAccount) {
    return "cannot";
  }

  const nativeTokenBalance = getByKey(tokensData, zeroAddress)?.walletBalance;

  if (nativeTokenBalance === undefined) {
    return "unknown";
  }

  const canPayClassic = expressParams ? getCanWalletPayClassic({ expressParams, tokensData }) : nativeTokenBalance > 0n;

  return canPayClassic ? "can" : "cannot";
}

export function getFeeBalanceDecision({
  isGmxAccount,
  canUseOtherBalance,
  own,
  other,
  tokensData,
}: {
  isGmxAccount: boolean;
  canUseOtherBalance: boolean;
  own: FeeBalanceEstimate;
  other: FeeBalanceEstimate | undefined;
  tokensData: TokensData | undefined;
}): FeeBalanceDecision {
  if (!own.isSettled) {
    return { shouldEstimateOtherBalance: false, payer: undefined };
  }

  if (!canUseOtherBalance) {
    return { shouldEstimateOtherBalance: false, payer: "own" };
  }

  const ownPayability = getFeeBalancePayability({ isGmxAccount, expressParams: own.expressParams, tokensData });

  if (ownPayability !== "cannot") {
    return { shouldEstimateOtherBalance: false, payer: ownPayability === "can" ? "own" : undefined };
  }

  if (!other?.isSettled) {
    return { shouldEstimateOtherBalance: true, payer: undefined };
  }

  const otherPayability = getFeeBalancePayability({
    isGmxAccount: !isGmxAccount,
    expressParams: other.expressParams,
    tokensData,
  });

  if (otherPayability === "unknown") {
    return { shouldEstimateOtherBalance: true, payer: undefined };
  }

  return { shouldEstimateOtherBalance: true, payer: otherPayability === "can" ? "other" : "own" };
}

export async function estimateWithOtherFeeBalanceFallback({
  isGmxAccount,
  canUseOtherBalance,
  tokensData,
  estimate,
}: {
  isGmxAccount: boolean;
  canUseOtherBalance: boolean;
  tokensData: TokensData | undefined;
  estimate: (isGmxAccount: boolean) => Promise<ExpressTxnParams | undefined>;
}): Promise<FeeBalanceExpressParams> {
  const own = { expressParams: await estimate(isGmxAccount), isSettled: true };
  const ownDecision = getFeeBalanceDecision({ isGmxAccount, canUseOtherBalance, own, other: undefined, tokensData });

  if (!ownDecision.shouldEstimateOtherBalance) {
    return { isGmxAccount, expressParams: own.expressParams };
  }

  const other = { expressParams: await estimate(!isGmxAccount), isSettled: true };
  const decision = getFeeBalanceDecision({ isGmxAccount, canUseOtherBalance, own, other, tokensData });

  return decision.payer === "other"
    ? { isGmxAccount: !isGmxAccount, expressParams: other.expressParams }
    : { isGmxAccount, expressParams: own.expressParams };
}
