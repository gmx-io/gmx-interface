import { size } from "viem";

import type { ContractsChainId } from "configs/chains";
import { EXPRESS_EXTRA_EXECUTION_FEE_BUFFER_BPS } from "configs/express";
import { BASIS_POINTS_DIVISOR_BIGINT, DEFAULT_ALLOWED_SWAP_SLIPPAGE_BPS } from "configs/factors";
import { NATIVE_TOKEN_ADDRESS } from "configs/tokens";
import { bigMath } from "utils/bigmath";
import { type ErrorLike, extendError, isIgnoredEstimateGasError } from "utils/errors";
import {
  approximateL1GasBuffer,
  estimateRelayerGasLimit,
  getExpressOrderSpikeBufferGasPrice,
} from "utils/fees/executionFee";
import { applyGasLimitBuffer } from "utils/gas/applyBuffer";
import type { IMetrics } from "utils/metrics";
import { noopMetrics } from "utils/metrics";
import { applyFactor } from "utils/numbers";
import type { IRpc, StateOverrideEntry } from "utils/rpc";
import { nowInSeconds } from "utils/time";
import { convertToTokenAmount } from "utils/tokens";
import type { SignedTokenPermit, TokenData, TokensAllowanceData } from "utils/tokens/types";

import {
  ExpressEstimationError,
  ExpressEstimationInsufficientGasPaymentTokenBalanceError,
  getIsValidExpressParams,
} from "./expressParamsUtils";
import type { BuiltGlobalExpressParams } from "./globalExpressParams";
import { getExpressContractAddress, getRawRelayerParams, getRelayerFeeParams } from "./relayParamsUtils";
import type {
  ExpressParamsEstimationMethod,
  ExpressTransactionEstimatorParams,
  ExpressTxnParams,
  GasPaymentValidations,
  Subaccount,
  SubaccountValidations,
} from "../types";

const GAS_PAYMENT_FACTOR_BPS = 13_000n;

function getApprovedAmount(
  allowances: TokensAllowanceData | undefined,
  tokenAddress: string,
  permits: SignedTokenPermit[]
) {
  const allowance = allowances?.[tokenAddress];
  if (allowance === undefined) return 0n;

  return permits.reduce(
    (amount, permit) =>
      permit.token === tokenAddress && Number(permit.deadline) > nowInSeconds()
        ? bigMath.max(amount, BigInt(permit.value))
        : amount,
    allowance
  );
}

export function getNeedTokenApprove(
  tokenAllowanceData: TokensAllowanceData | undefined,
  tokenAddress: string | undefined,
  amountToSpend: bigint | undefined,
  permits: SignedTokenPermit[]
): boolean {
  if (tokenAddress === NATIVE_TOKEN_ADDRESS || amountToSpend === undefined || amountToSpend <= 0n) {
    return false;
  }

  return !tokenAddress || amountToSpend > getApprovedAmount(tokenAllowanceData, tokenAddress, permits);
}

export function getGasPaymentValidations({
  gasPaymentToken,
  gasPaymentTokenAmount,
  gasPaymentTokenAsCollateralAmount,
  gasPaymentAllowanceData,
  tokenPermits,
  isGmxAccount,
}: {
  gasPaymentToken: TokenData;
  gasPaymentTokenAmount: bigint;
  gasPaymentTokenAsCollateralAmount: bigint;
  gasPaymentAllowanceData: TokensAllowanceData | undefined;
  tokenPermits: SignedTokenPermit[];
  isGmxAccount: boolean;
}): GasPaymentValidations {
  const gasTokenAmountWithBuffer = bigMath.mulDiv(
    gasPaymentTokenAmount,
    GAS_PAYMENT_FACTOR_BPS,
    BASIS_POINTS_DIVISOR_BIGINT
  );
  const totalGasPaymentTokenAmount = gasPaymentTokenAsCollateralAmount + gasTokenAmountWithBuffer;

  const tokenBalance = isGmxAccount ? gasPaymentToken.gmxAccountBalance : gasPaymentToken.walletBalance;
  const isGasPaymentTokenBalanceLoaded = tokenBalance !== undefined;
  const isOutGasTokenBalance = tokenBalance === undefined || totalGasPaymentTokenAmount > tokenBalance;

  const needGasPaymentTokenApproval = isGmxAccount
    ? false
    : getNeedTokenApprove(gasPaymentAllowanceData, gasPaymentToken.address, totalGasPaymentTokenAmount, tokenPermits);

  return {
    isGasPaymentTokenBalanceLoaded,
    isOutGasTokenBalance,
    needGasPaymentTokenApproval,
    isValid: !isOutGasTokenBalance && !needGasPaymentTokenApproval,
  };
}

export type EstimateExpressParamsInput = {
  chainId: ContractsChainId;
  isGmxAccount: boolean;
  globalExpressParams: BuiltGlobalExpressParams;
  transactionParams: ExpressTransactionEstimatorParams;
  estimationMethod?: ExpressParamsEstimationMethod;
  requireValidations?: boolean;
  subaccount?: Subaccount;
  throwOnInvalid?: boolean;
  overrideGasLimit?: bigint;
  // For estimateGas mode
  rpc?: IRpc;
  simulationOrigin?: string;
  stateOverride?: StateOverrideEntry[];
  // Optional deps
  metrics?: IMetrics;
  gasPaymentAllowanceData?: TokensAllowanceData;
  getSubaccountValidations?: (params: {
    requiredActions: number;
    subaccount: Subaccount;
    subaccountRouterAddress: string;
  }) => SubaccountValidations;
};

export async function estimateExpressParams({
  chainId,
  isGmxAccount,
  transactionParams,
  globalExpressParams,
  estimationMethod = "approximate",
  requireValidations = true,
  subaccount: rawSubaccount,
  throwOnInvalid = false,
  overrideGasLimit,
  rpc,
  simulationOrigin,
  stateOverride,
  metrics = noopMetrics,
  gasPaymentAllowanceData,
  getSubaccountValidations,
}: EstimateExpressParamsInput): Promise<ExpressTxnParams | undefined> {
  if (requireValidations && !transactionParams.isValid) {
    if (throwOnInvalid) {
      throw new ExpressEstimationError("transactionParams is invalid");
    }
    return undefined;
  }

  const {
    findFeeSwapPath,
    gasLimits,
    gasPaymentToken,
    relayerFeeToken,
    l1Reference,
    tokenPermits: rawTokenPermits,
    gasPrice,
    bufferBps,
  } = globalExpressParams;

  const {
    expressTransactionBuilder,
    gasPaymentTokenAsCollateralAmount,
    executionFeeAmount,
    executionGasLimit,
    hasCreateOrders,
    transactionPayloadGasLimit,
    transactionExternalCalls,
    subaccountActions,
    account,
  } = transactionParams;

  const subaccountRouterAddress = rawSubaccount
    ? getExpressContractAddress(chainId, {
        isSubaccount: true,
        isMultichain: isGmxAccount,
        scope: "subaccount",
      })
    : undefined;

  const subaccountValidations =
    rawSubaccount && getSubaccountValidations && subaccountRouterAddress
      ? getSubaccountValidations({
          requiredActions: subaccountActions,
          subaccount: rawSubaccount,
          subaccountRouterAddress,
        })
      : undefined;

  const subaccount = subaccountValidations?.isValid ? rawSubaccount : undefined;

  const tokenPermits = isGmxAccount ? [] : rawTokenPermits;

  // --- Pass 1: base estimate with assumed feeSwapsCount=1, oraclePriceCount=2 ---
  const baseRelayerGasLimit =
    overrideGasLimit ??
    estimateRelayerGasLimit({
      gasLimits,
      tokenPermitsCount: tokenPermits.length,
      feeSwapsCount: 1,
      feeExternalCallsGasLimit: 0n,
      oraclePriceCount: 2,
      l1GasLimit: l1Reference?.gasLimit ?? 0n,
      transactionPayloadGasLimit,
    });

  const baseRelayerFeeAmount = baseRelayerGasLimit * gasPrice;
  const baseTotalRelayerFeeTokenAmount = baseRelayerFeeAmount + executionFeeAmount;

  const baseRelayFeeParams = getRelayerFeeParams({
    chainId,
    account,
    gasPaymentToken,
    relayerFeeToken,
    relayerFeeAmount: baseRelayerFeeAmount,
    totalRelayerFeeTokenAmount: baseTotalRelayerFeeTokenAmount,
    gasPaymentTokenAsCollateralAmount,
    transactionExternalCalls,
    feeExternalSwapQuote: undefined,
    findFeeSwapPath,
  });

  if (!baseRelayFeeParams) {
    if (throwOnInvalid) {
      throw new ExpressEstimationError("baseRelayFeeParams is undefined");
    }
    return undefined;
  }

  const baseRelayParams = getRawRelayerParams({
    chainId,
    gasPaymentTokenAddress: gasPaymentToken.address,
    relayerFeeTokenAddress: relayerFeeToken.address,
    feeParams: baseRelayFeeParams.feeParams,
    externalCalls: baseRelayFeeParams.externalCalls,
    tokenPermits,
  });

  // Build txn to measure calldata size for L1 gas buffer
  const baseTxn = await expressTransactionBuilder({
    relayParams: baseRelayParams,
    gasPaymentParams: baseRelayFeeParams.gasPaymentParams,
    subaccount,
  });

  const l1GasLimit = l1Reference
    ? approximateL1GasBuffer({
        l1Reference,
        sizeOfData: BigInt(size(baseTxn.txnData.callData as `0x${string}`)),
      })
    : 0n;

  // --- Determine gas limit ---
  let gasLimit: bigint;

  if (overrideGasLimit !== undefined) {
    gasLimit = overrideGasLimit;
  } else if (estimationMethod === "estimateGas") {
    if (!rpc || !simulationOrigin) {
      throw new ExpressEstimationError("rpc and simulationOrigin are required for estimateGas mode");
    }

    const baseGasPaymentValidations = getGasPaymentValidations({
      gasPaymentToken,
      gasPaymentTokenAsCollateralAmount,
      gasPaymentTokenAmount: baseRelayFeeParams.gasPaymentParams.gasPaymentTokenAmount,
      gasPaymentAllowanceData,
      isGmxAccount,
      tokenPermits,
    });

    if (
      baseGasPaymentValidations.isOutGasTokenBalance ||
      baseGasPaymentValidations.needGasPaymentTokenApproval ||
      !transactionParams.isValid
    ) {
      if (throwOnInvalid) {
        throw new ExpressEstimationInsufficientGasPaymentTokenBalanceError({
          balance: isGmxAccount ? gasPaymentToken.gmxAccountBalance : gasPaymentToken.walletBalance,
          requiredAmount: baseRelayFeeParams.gasPaymentParams.gasPaymentTokenAmount,
        });
      }
      return undefined;
    }

    try {
      const estimated = await rpc.estimateGas({
        from: simulationOrigin,
        to: baseTxn.txnData.to,
        data: baseTxn.txnData.callData,
        value: 0n,
        stateOverride,
      });
      gasLimit = applyGasLimitBuffer(estimated);
    } catch (error) {
      if (!isIgnoredEstimateGasError(error as ErrorLike)) {
        metrics.pushError(extendError(error as ErrorLike, { data: { estimationMethod } }), "expressOrders.estimateGas");
      }

      if (throwOnInvalid) {
        throw new ExpressEstimationError("gas limit estimation failed");
      }
      return undefined;
    }
  } else {
    // approximate mode
    gasLimit = estimateRelayerGasLimit({
      gasLimits,
      tokenPermitsCount: tokenPermits.length,
      feeSwapsCount: baseRelayFeeParams.feeParams.feeSwapPath.length,
      feeExternalCallsGasLimit: baseRelayFeeParams.feeExternalSwapGasLimit,
      oraclePriceCount: baseRelayParams.oracleParams.tokens.length,
      l1GasLimit,
      transactionPayloadGasLimit,
    });
  }

  // --- Pass 2: final fee calculation with actual gas limit ---
  function getFeeParams(extraGasPrice: bigint, relayBufferBps: number) {
    const price = gasPrice + extraGasPrice;
    const executionFee = executionFeeAmount + extraGasPrice * executionGasLimit;
    const relayFee = applyFactor(gasLimit * price, gasLimits.gelatoRelayFeeMultiplierFactor);
    const relayerFeeAmount = relayFee + bigMath.mulDiv(relayFee, BigInt(relayBufferBps), BASIS_POINTS_DIVISOR_BIGINT);

    return getRelayerFeeParams({
      chainId,
      account,
      gasPaymentToken,
      relayerFeeToken,
      relayerFeeAmount,
      totalRelayerFeeTokenAmount: relayerFeeAmount + executionFee,
      gasPaymentTokenAsCollateralAmount,
      transactionExternalCalls,
      feeExternalSwapQuote: undefined,
      findFeeSwapPath,
    });
  }

  let finalRelayFeeParams = getFeeParams(0n, bufferBps);

  if (!finalRelayFeeParams) {
    if (throwOnInvalid) {
      throw new ExpressEstimationError("finalRelayFeeParams is undefined");
    }
    return undefined;
  }

  let spikeBufferGasPrice = 0n;
  let spikeBufferLimit: ExpressTxnParams["spikeBufferLimit"];
  const extra = hasCreateOrders ? getExpressOrderSpikeBufferGasPrice(globalExpressParams) : 0n;
  if (extra > 0n) {
    const { gasPaymentTokenAmount, totalRelayerFeeTokenAmount } = finalRelayFeeParams.gasPaymentParams;
    const relayBufferBps =
      estimationMethod === "approximate" ? Math.max(bufferBps, EXPRESS_EXTRA_EXECUTION_FEE_BUFFER_BPS) : bufferBps;
    const swapLimit = getFeeSwapLimit(globalExpressParams, Boolean(subaccount));
    const full =
      swapLimit === undefined || swapLimit > gasPaymentTokenAmount ? getFeeParams(extra, relayBufferBps) : undefined;
    if (full) {
      const quote = (limit: bigint | undefined) => {
        if (limit === undefined || full.gasPaymentParams.gasPaymentTokenAmount <= limit) return { params: full, extra };
        if (limit <= gasPaymentTokenAmount) return undefined;
        const minimum =
          relayBufferBps === bufferBps
            ? gasPaymentTokenAmount
            : getFeeParams(0n, relayBufferBps)?.gasPaymentParams.gasPaymentTokenAmount;
        if (minimum === undefined || limit <= minimum + 1n) return undefined;
        const increase = full.gasPaymentParams.gasPaymentTokenAmount - minimum;
        const scaled = bigMath.mulDiv(extra, limit - minimum - 1n, increase);
        const params = scaled > 0n ? getFeeParams(scaled, relayBufferBps) : undefined;
        return params && params.gasPaymentParams.gasPaymentTokenAmount <= limit ? { params, extra: scaled } : undefined;
      };

      const balance = (isGmxAccount ? gasPaymentToken.gmxAccountBalance : gasPaymentToken.walletBalance) ?? 0n;
      const spendable =
        isGmxAccount || gasPaymentToken.address === NATIVE_TOKEN_ADDRESS
          ? balance
          : bigMath.min(balance, getApprovedAmount(gasPaymentAllowanceData, gasPaymentToken.address, tokenPermits));
      const remaining = bigMath.max(0n, spendable - gasPaymentTokenAsCollateralAmount);
      const reservedGasPaymentTokenAmount =
        transactionParams.reservedGasPaymentTokenAmount ??
        (hasCreateOrders && gasPaymentToken.address !== relayerFeeToken.address
          ? bigMath.mulDiv(
              bigMath.mulDiv(gasPaymentTokenAmount, GAS_PAYMENT_FACTOR_BPS, BASIS_POINTS_DIVISOR_BIGINT, true),
              GAS_PAYMENT_FACTOR_BPS,
              BASIS_POINTS_DIVISOR_BIGINT,
              true
            )
          : 0n);
      const paymentLimit = bigMath.min(
        bigMath.mulDiv(remaining + 1n, BASIS_POINTS_DIVISOR_BIGINT, GAS_PAYMENT_FACTOR_BPS, true) - 1n,
        remaining - reservedGasPaymentTokenAmount
      );
      const forMax = quote(swapLimit);
      const maxAmount = forMax?.params.gasPaymentParams.gasPaymentTokenAmount;
      const limited = maxAmount !== undefined && maxAmount > paymentLimit;
      const buffered = limited ? quote(paymentLimit) : forMax;
      if (buffered) {
        finalRelayFeeParams = buffered.params;
        finalRelayFeeParams.gasPaymentParams.feesWithoutSpikeBuffer = {
          gasPaymentTokenAmount,
          totalRelayerFeeTokenAmount,
        };
        spikeBufferGasPrice = buffered.extra;
      }
      if (limited) {
        finalRelayFeeParams.gasPaymentParams.gasPaymentTokenAmountForMax = maxAmount;
        spikeBufferLimit = spendable < balance ? "allowance" : "balance";
      }
    }
    if (spikeBufferGasPrice < extra && !spikeBufferLimit) spikeBufferLimit = "swap";
  }

  const finalRelayParams = getRawRelayerParams({
    chainId,
    gasPaymentTokenAddress: gasPaymentToken.address,
    relayerFeeTokenAddress: relayerFeeToken.address,
    feeParams: finalRelayFeeParams.feeParams,
    externalCalls: finalRelayFeeParams.externalCalls,
    tokenPermits,
  });

  // --- Validations ---
  const gasPaymentValidations = getGasPaymentValidations({
    gasPaymentToken,
    gasPaymentTokenAmount: finalRelayFeeParams.gasPaymentParams.gasPaymentTokenAmount,
    gasPaymentTokenAsCollateralAmount,
    gasPaymentAllowanceData,
    isGmxAccount,
    tokenPermits,
  });

  if (requireValidations && !getIsValidExpressParams({ chainId, gasPaymentValidations })) {
    if (throwOnInvalid) {
      throw new ExpressEstimationInsufficientGasPaymentTokenBalanceError({
        balance: isGmxAccount ? gasPaymentToken.gmxAccountBalance : gasPaymentToken.walletBalance,
        requiredAmount: finalRelayFeeParams.gasPaymentParams.gasPaymentTokenAmount,
      });
    }
    return undefined;
  }

  return {
    chainId,
    subaccount,
    relayParamsPayload: finalRelayParams,
    gasPaymentParams: finalRelayFeeParams.gasPaymentParams,
    spikeBufferGasPrice,
    spikeBufferLimit,
    executionFeeAmount: executionFeeAmount + spikeBufferGasPrice * executionGasLimit,
    executionGasLimit,
    estimationMethod: estimationMethod ?? "approximate",
    gasLimit,
    l1GasLimit,
    gasPrice,
    subaccountValidations,
    gasPaymentValidations,
    isGmxAccount,
  };
}

function getFeeSwapLimit(
  { gasPaymentToken, relayerFeeToken, gasLimits }: BuiltGlobalExpressParams,
  isSubaccount: boolean
) {
  if (gasPaymentToken.address === relayerFeeToken.address) return undefined;

  const { maxRelayFeeSwapUsd, maxRelayFeeSwapUsdForSubaccount } = gasLimits;
  if (maxRelayFeeSwapUsd === undefined) return 0n;
  const limit = isSubaccount
    ? bigMath.min(maxRelayFeeSwapUsd, maxRelayFeeSwapUsdForSubaccount ?? 0n)
    : maxRelayFeeSwapUsd;
  const swapBudget = bigMath.mulDiv(
    limit,
    BASIS_POINTS_DIVISOR_BIGINT - DEFAULT_ALLOWED_SWAP_SLIPPAGE_BPS,
    BASIS_POINTS_DIVISOR_BIGINT
  );
  return convertToTokenAmount(swapBudget, gasPaymentToken.decimals, gasPaymentToken.prices.maxPrice) ?? 0n;
}
