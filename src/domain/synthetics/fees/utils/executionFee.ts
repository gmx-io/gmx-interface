import {
  ContractsChainId,
  getExecutionFeeConfig,
  getExecutionFeePriorityFeeAllowance,
  getGasPricePremium,
  getMaxPriorityFeePerGas as getMaxPriorityFeePerGasConfig,
} from "config/chains";
import { BASIS_POINTS_DIVISOR_BIGINT } from "config/factors";
import { getExpressOrderSpikeBuffer } from "sdk/configs/express";
import { bigMath } from "sdk/utils/bigmath";
import type { BuiltGlobalExpressParams } from "sdk/utils/express";
import { estimateBatchMinGasPaymentTokenAmount, getExpressOrderSpikeBufferGasPrice } from "sdk/utils/fees/executionFee";
import type { ExecutionFee } from "sdk/utils/fees/types";
import { roundWithDecimals } from "sdk/utils/numbers/utils";
import type { ExecutionFeeEstimate } from "sdk/utils/orderTransactions";
import { convertToTokenAmount } from "sdk/utils/tokens";

export function estimateExecutionGasPrice(p: {
  rawGasPrice: bigint | undefined;
  maxPriorityFeePerGas: bigint | undefined;
  bufferBps: bigint | number | undefined;
  premium: bigint | undefined;
}) {
  let { rawGasPrice = 0n, maxPriorityFeePerGas = 0n, bufferBps = 0n, premium = 0n } = p;

  let gasPrice = rawGasPrice + maxPriorityFeePerGas;

  const buffer = bigMath.mulDiv(gasPrice, BigInt(bufferBps ?? 0), BASIS_POINTS_DIVISOR_BIGINT);

  return gasPrice + premium + buffer;
}

export function getExecutionFeeBufferBps(chainId: number, settledBufferBps: number | undefined) {
  return BigInt(settledBufferBps ?? getExecutionFeeConfig(chainId as ContractsChainId)?.defaultBufferBps ?? 0);
}

export function getExecutionFeeGasPricePremium(chainId: number, isExpress: boolean) {
  const premium = getGasPricePremium(chainId as ContractsChainId) || 0n;

  return isExpress ? premium : premium + getExecutionFeePriorityFeeAllowance(chainId as ContractsChainId);
}

export function getExpressGasPrice(chainId: number, gasPrice: bigint) {
  return bigMath.max(0n, gasPrice - getExecutionFeePriorityFeeAllowance(chainId as ContractsChainId));
}

export function getPriorityFeeAllowanceAmount(chainId: number, executionFee: ExecutionFee) {
  return bigMath.min(
    executionFee.feeTokenAmount,
    getExecutionFeePriorityFeeAllowance(chainId as ContractsChainId) * executionFee.gasLimit
  );
}

export function getExpressExecutionFeeAmount(chainId: number, executionFee: ExecutionFee) {
  return executionFee.feeTokenAmount - getPriorityFeeAllowanceAmount(chainId, executionFee);
}

export function estimateExpressOrderFeeForMax({
  gasPrice: walletGasPrice,
  createOrdersCount = 1,
  executionFee,
  bufferBps,
  ...params
}: Pick<
  BuiltGlobalExpressParams,
  "chainId" | "gasLimits" | "gasPrice" | "tokensData" | "l1Reference" | "gasPaymentToken" | "bufferBps"
> & {
  executionFee: ExecutionFee;
  createOrdersCount?: number;
  relayFeeToken: BuiltGlobalExpressParams["relayerFeeToken"];
  isGmxAccount: boolean;
}) {
  const gasPrice = getExpressGasPrice(params.chainId, walletGasPrice);
  const { gasPaymentToken, relayFeeToken, gasLimits } = params;
  const needsSwap = gasPaymentToken.address !== relayFeeToken.address;
  const extra =
    needsSwap && !gasLimits.maxRelayFeeSwapUsd
      ? 0n
      : getExpressOrderSpikeBufferGasPrice({ chainId: params.chainId, gasPrice, bufferBps });
  const estimate = (extraGasPrice: bigint) =>
    estimateBatchMinGasPaymentTokenAmount({
      ...params,
      gasPrice: gasPrice + extraGasPrice,
      createOrdersCount,
      updateOrdersCount: 0,
      cancelOrdersCount: 0,
      executionFeeAmount:
        (getExpressExecutionFeeAmount(params.chainId, executionFee) + extraGasPrice * executionFee.gasLimit) *
        BigInt(createOrdersCount),
    });
  const amountWithoutSpikeBuffer = estimate(0n);
  const amount = extra === 0n ? amountWithoutSpikeBuffer : estimate(extra);
  if (extra === 0n || !needsSwap || gasLimits.maxRelayFeeSwapUsd === undefined) {
    return { amount, amountWithoutSpikeBuffer };
  }
  const swapLimit = convertToTokenAmount(
    gasLimits.maxRelayFeeSwapUsd,
    gasPaymentToken.decimals,
    gasPaymentToken.prices.maxPrice
  );
  return { amount: swapLimit === undefined ? amount : bigMath.min(amount, swapLimit), amountWithoutSpikeBuffer };
}

export function getMaxPriorityFeePerGas(chainId: number, onChainMaxPriorityFeePerGas: bigint | undefined | null) {
  const executionFeeConfig = getExecutionFeeConfig(chainId as ContractsChainId);

  if (!executionFeeConfig?.shouldUseMaxPriorityFeePerGas) {
    return undefined;
  }

  return bigMath.max(
    onChainMaxPriorityFeePerGas ?? 0n,
    getMaxPriorityFeePerGasConfig(chainId as ContractsChainId) || 0n
  );
}

export type EditGasEstimate = { gasPrice: bigint; gasLimit: bigint };

export function getMinimumExecutionFeeBufferBps(p: {
  minExecutionFee: bigint;
  executionFee: bigint;
  estimatedExecutionFee: bigint | undefined;
  estimatedExecutionGasLimit: bigint | undefined;
  estimatedOrders?: ExecutionFeeEstimate[];
  editGasEstimate?: EditGasEstimate;
  spike?: { chainId: ContractsChainId; signedExtra: bigint; bufferBps: number };
  currentBufferBps: bigint;
  premium: bigint;
}) {
  const { minExecutionFee, executionFee, editGasEstimate, currentBufferBps, premium, spike } = p;
  const orderGasLimit = editGasEstimate?.gasLimit ?? getReportedOrderGasLimit(p);

  if (orderGasLimit === undefined || orderGasLimit === 0n) {
    return undefined;
  }

  const gasPrice = (editGasEstimate?.gasPrice ?? executionFee / orderGasLimit) - (spike?.signedExtra ?? 0n);
  const estimatedGasPriceWithBuffer = gasPrice - premium;

  const baseGasPrice =
    (estimatedGasPriceWithBuffer * BASIS_POINTS_DIVISOR_BIGINT) / (BASIS_POINTS_DIVISOR_BIGINT + currentBufferBps);

  if (baseGasPrice <= 0n) {
    return undefined;
  }

  const withSafetyMargin = (target: bigint) =>
    ((target - premium) * BASIS_POINTS_DIVISOR_BIGINT) / baseGasPrice - BASIS_POINTS_DIVISOR_BIGINT + 500n;
  if (!spike) return withSafetyMargin(minExecutionFee / orderGasLimit);

  const config = getExpressOrderSpikeBuffer(spike.chainId);
  if (
    !config ||
    spike.signedExtra !==
      getExpressOrderSpikeBufferGasPrice({ chainId: spike.chainId, bufferBps: spike.bufferBps, gasPrice })
  ) {
    return undefined;
  }

  const required = bigMath.divRoundUp(minExecutionFee, orderGasLimit);
  const cappedPrice = required - config.maxGasPrice;
  if (spike.signedExtra === config.maxGasPrice) {
    const expressBps = currentBufferBps - BigInt(spike.bufferBps);
    const retryBps = roundWithDecimals(withSafetyMargin(cappedPrice) - expressBps, { decimals: 2, displayDecimals: 0 });
    const retryPrice = estimateExecutionGasPrice({
      rawGasPrice: baseGasPrice,
      maxPriorityFeePerGas: 0n,
      bufferBps: retryBps + expressBps,
      premium,
    });
    const extra = getExpressOrderSpikeBufferGasPrice({
      chainId: spike.chainId,
      gasPrice: retryPrice,
      bufferBps: Number(retryBps),
    });
    if (retryPrice + extra >= required) return retryBps + expressBps;
  }

  const uncappedPrice = bigMath.mulDiv(
    required,
    BASIS_POINTS_DIVISOR_BIGINT,
    BASIS_POINTS_DIVISOR_BIGINT + config.bps,
    true
  );
  return withSafetyMargin(bigMath.max(cappedPrice, uncappedPrice));
}

// The contract reports a single order's fee: use that order's gas limit, or its share of the batch estimate
function getReportedOrderGasLimit(p: {
  executionFee: bigint;
  estimatedExecutionFee: bigint | undefined;
  estimatedExecutionGasLimit: bigint | undefined;
  estimatedOrders?: ExecutionFeeEstimate[];
}) {
  const { executionFee, estimatedExecutionFee, estimatedExecutionGasLimit, estimatedOrders } = p;

  const reportedOrder = estimatedOrders?.find((order) => order.executionFee === executionFee && order.gasLimit > 0n);

  if (reportedOrder) {
    return reportedOrder.gasLimit;
  }

  if (
    estimatedExecutionFee === undefined ||
    estimatedExecutionFee === 0n ||
    estimatedExecutionGasLimit === undefined ||
    estimatedExecutionGasLimit === 0n
  ) {
    return undefined;
  }

  return bigMath.mulDiv(estimatedExecutionGasLimit, executionFee, estimatedExecutionFee);
}
