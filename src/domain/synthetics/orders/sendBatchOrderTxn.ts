import { Provider } from "ethers";
import uniqueId from "lodash/uniqueId";
import { withRetry } from "viem";

import { ContractsChainId } from "config/chains";
import { getSwapDebugSettings } from "config/externalSwaps";
import { ExpressTxnParams } from "domain/synthetics/express";
import {
  buildAndSignExpressBatchOrderTxn,
  SIGNATURE_VALIDATION_UNAVAILABLE_ERROR,
  GAS_SIMULATION_TIMEOUT_MS,
} from "domain/synthetics/express/expressOrderUtils";
import { assertExternalOrderSwaps } from "domain/synthetics/externalSwaps/orderSwap";
import { GlvShiftParam } from "domain/synthetics/jit/utils";
import { routeOrderChangeBatch } from "domain/synthetics/orderChanges/orderChangeBatch";
import { isLimitOrderType, isTriggerDecreaseOrderType } from "domain/synthetics/orders";
import {
  markSubaccountApprovalSent,
  waitForSentSubaccountApproval,
} from "domain/synthetics/subaccount/sentSubaccountApproval";
import { TokensData } from "domain/tokens";
import { TokenPermitsCheckError } from "domain/tokens/checkTokenPermits";
import { checkTokenPermitsBeforeSend, getWalletTxnTokenPermits } from "domain/tokens/checkTokenPermitsBeforeSend";
import { type ErrorLike, extendError, parseError, TxErrorType } from "lib/errors";
import { isTransactionCancelledError } from "lib/errors/transactionCancelledError";
import { capGasPriceData, getGasPrice } from "lib/gas/gasPrice";
import { getProvider } from "lib/rpc";
import { sleep } from "lib/sleep";
import { sendExpressTransaction } from "lib/transactions/sendExpressTransaction";
import { assertNoPendingWalletBatch, type WalletCall, type WalletCallsBatch } from "lib/transactions/sendWalletCalls";
import { estimateWalletTransactionGasLimit, sendWalletTransaction } from "lib/transactions/sendWalletTransaction";
import { TxnCallback, TxnEventBuilder } from "lib/transactions/types";
import { BlockTimestampData } from "lib/useBlockTimestampRequest";
import { WalletSigner } from "lib/wallets";
import { isPermanentRelayError } from "sdk/utils/express";
import { OrderChangeBatchRoute, type OrderChangeConfig } from "sdk/utils/orderChanges/types";
import {
  BatchOrderTxnParams,
  getBatchOrderMulticallPayload,
  getBatchOrderWalletRouterAddress,
  getBatchRequiredActions,
  getBatchTotalPayCollateralAmount,
  getIsInvalidBatchReceiver,
  getIsTwapOrderPayload,
} from "sdk/utils/orderTransactions";
import { nowInSeconds } from "sdk/utils/time";
import type { SignedTokenPermit } from "sdk/utils/tokens/types";

import { signerAddressError } from "components/Errors/errorToasts";

import { encodeJitBatchOrderMetadata, getNeedsJitOrder, isJitShiftError } from "./jitOrderUtils";
import { getOrdersTriggerPriceOverrides, getSimulationPrices, simulateExecution } from "./simulation";
import { callRelayTransaction } from "../express/callRelayTransaction";

export type BatchSimulationParams = {
  tokensData: TokensData;
  blockTimestampData: BlockTimestampData | undefined;
  jitShiftParamsList?: GlvShiftParam[];
  nativeReserveLiquidity?: bigint;
};

export type BatchOrderTxnCtx = {
  batchId: string;
  expressParams: ExpressTxnParams | undefined;
  batchParams: BatchOrderTxnParams;
  signer: WalletSigner;
  stalePermits?: SignedTokenPermit[];
  /** Permits sent inside a wallet transaction; relayed permits stay in `expressParams` */
  walletTokenPermits?: SignedTokenPermit[];
};

const DEFAULT_RUN_SIMULATION = () => Promise.resolve(undefined);

export async function sendBatchOrderTxn({
  chainId,
  signer,
  isGmxAccount,
  provider,
  batchParams,
  expressParams,
  simulationParams,
  callback,
  tokenPermits,
  walletCallsBatch,
  batchFlow,
  validateSubmission,
  maxGasPrice,
}: {
  chainId: ContractsChainId;
  signer: WalletSigner;
  isGmxAccount: boolean;
  provider: Provider;
  batchParams: BatchOrderTxnParams;
  expressParams: ExpressTxnParams | undefined;
  simulationParams: BatchSimulationParams | undefined;
  callback: TxnCallback<BatchOrderTxnCtx> | undefined;
  /** Stored permits a wallet-sent batch may carry; only the ones for tokens it spends go in */
  tokenPermits?: SignedTokenPermit[];
  walletCallsBatch?: WalletCallsBatch;
  batchFlow?: string;
  validateSubmission?: (internalWalletChainId?: number) => void;
  /** A wallet send's gas price stays at most this: its execution fees were estimated with it */
  maxGasPrice?: bigint;
}) {
  const encodedBatchParams = encodeJitBatchOrderMetadata(batchParams, simulationParams);
  const eventBuilder = new TxnEventBuilder<BatchOrderTxnCtx>({
    batchId: uniqueId("order-batch-"),
    expressParams,
    batchParams: encodedBatchParams,
    signer,
  });
  // several orders can wait for one approval; the time of the click keeps identical ones distinct for the relay
  const userNonce = BigInt(nowInSeconds());
  let unmarkSubaccountApprovalSent: (() => void) | undefined;
  let relayAttempts = 0;

  try {
    assertExternalOrderSwaps({
      chainId,
      batch: encodedBatchParams,
      isGmxAccount,
      relayFee: expressParams?.relayParamsPayload.fee,
    });

    if (isGmxAccount && !expressParams) {
      throw new Error("Multichain orders are only supported with express params");
    }

    if (isGmxAccount && !provider) {
      throw new Error("provider is required for multichain txns");
    }

    if (expressParams && walletCallsBatch) {
      throw new Error("A relayed order can't share a wallet batch with approvals");
    }

    // a wallet transaction checks this itself; turning Express on after a timed-out batch must not skip it
    if (expressParams && batchFlow !== undefined) {
      await assertNoPendingWalletBatch({ chainId, account: signer.address, flow: batchFlow });
    }

    if (expressParams && expressParams.relayParamsPayload.tokenPermits.length > 0) {
      const checked = await checkExpressTokenPermits({ chainId, expressParams, batchParams: encodedBatchParams });
      expressParams = checked.expressParams;
      eventBuilder.ctx = { ...eventBuilder.ctx, expressParams, stalePermits: checked.stalePermits };
    }

    let walletTokenPermits: SignedTokenPermit[] = [];

    if (!expressParams && !isGmxAccount && tokenPermits?.length) {
      const checked = await getWalletTxnTokenPermits({
        chainId,
        tokenPermits,
        requiredAmounts: getBatchTotalPayCollateralAmount(encodedBatchParams),
      });
      walletTokenPermits = checked.validPermits;
      eventBuilder.ctx = { ...eventBuilder.ctx, walletTokenPermits, stalePermits: checked.stalePermits };
    }

    validateSubmission?.();
    callback?.(eventBuilder.Submitted());

    if (expressParams?.subaccount) {
      const subaccount = await waitForSentSubaccountApproval({
        chainId,
        signer,
        provider,
        subaccount: expressParams.subaccount,
        requiredActions: getBatchRequiredActions(encodedBatchParams),
      });
      expressParams = { ...expressParams, subaccount };
      eventBuilder.ctx = { ...eventBuilder.ctx, expressParams };
      unmarkSubaccountApprovalSent = markSubaccountApprovalSent(subaccount.signedApproval);
    }

    let runSimulation: () => Promise<void> = DEFAULT_RUN_SIMULATION;

    if (simulationParams) {
      runSimulation = () => {
        return makeBatchOrderSimulation({
          chainId,
          signer,
          batchParams: encodedBatchParams,
          blockTimestampData: simulationParams.blockTimestampData,
          tokensData: simulationParams.tokensData,
          expressParams,
          walletTokenPermits,
          preCalls: walletCallsBatch?.calls,
          provider,
          isGmxAccount,
          jitShiftParamsList: simulationParams.jitShiftParamsList,
          nativeReserveLiquidity: simulationParams.nativeReserveLiquidity,
        });
      };
    }

    if (getSwapDebugSettings()?.failExternalSwaps && getBatchHasExternalSwap(expressParams, encodedBatchParams)) {
      runSimulation = () =>
        Promise.reject(
          extendError(new Error("Debug fail external swaps: execution reverted"), {
            errorContext: "simulation",
          })
        );
    }

    if (expressParams) {
      await runSimulation().then(() => callback?.(eventBuilder.Simulated()));
      const txnData = await buildAndSignExpressBatchOrderTxn({
        chainId,
        signer,
        batchParams: encodedBatchParams,
        spikeBufferGasPrice: expressParams.spikeBufferGasPrice,
        relayParamsPayload: expressParams.relayParamsPayload,
        relayerFeeTokenAddress: expressParams.gasPaymentParams.relayerFeeTokenAddress,
        relayerFeeAmount: expressParams.gasPaymentParams.relayerFeeAmount,
        subaccount: expressParams.subaccount,
        isGmxAccount,
        userNonce,
        validateBeforeSign: validateSubmission,
      });

      validateSubmission?.();
      callback?.(eventBuilder.Sending());

      const verifySigner = txnData.verifyExternalOrderSwapSigner;
      const res = withRetry(
        async () => {
          if (verifySigner && !(await verifySigner())) throw new Error(SIGNATURE_VALIDATION_UNAVAILABLE_ERROR);
          validateSubmission?.();
          relayAttempts += 1;
          return sendExpressTransaction({ chainId, txnData });
        },
        {
          retryCount: 3,
          delay: 300,
          shouldRetry: ({ error }) =>
            !isTransactionCancelledError(error) &&
            !isPermanentRelayError(error) &&
            !(verifySigner && error instanceof Error && error.message === SIGNATURE_VALIDATION_UNAVAILABLE_ERROR),
        }
      )
        .then(async (res) => {
          callback?.(
            eventBuilder.Sent({
              type: "relay",
              relayTaskId: res.taskId,
            })
          );

          return res;
        })
        .catch((error) => {
          // extendError assigns data unconditionally; without this the relay's traceId is wiped
          throw extendError(error, {
            errorContext: "sending",
            data: error?.data,
          });
        });

      return await res;
    }

    const { callData, value } = getBatchOrderMulticallPayload({
      chainId,
      params: encodedBatchParams,
      tokenPermits: walletTokenPermits,
    });

    const gasPriceData =
      maxGasPrice === undefined
        ? undefined
        : capGasPriceData(
            await getGasPrice(getProvider(undefined, chainId), chainId).catch(() => ({ gasPrice: maxGasPrice })),
            maxGasPrice
          );

    return sendWalletTransaction({
      chainId,
      signer,
      gasPriceData,
      to: getBatchOrderWalletRouterAddress(chainId, encodedBatchParams),
      callData,
      value,
      runSimulation,
      walletCallsBatch,
      batchFlow,
      validateBeforeSend: validateSubmission,
      callback: (event) => {
        callback?.(eventBuilder.extend(event));
      },
    });
  } catch (error) {
    // after an attempt without a clear answer the order can still land
    if (relayAttempts === 0 || (relayAttempts === 1 && isPermanentRelayError(error))) {
      unmarkSubaccountApprovalSent?.();
    }

    callback?.(eventBuilder.Error(error));

    throw error;
  }
}

export type WalletTxnCostEstimate = { gasCost: bigint; isApproximate?: boolean } | { isInsufficientFunds: true };

type WalletTxnGasLimitEstimate = { gasLimit: bigint | undefined; isInsufficientFunds: boolean };

const FAILED_WALLET_TXN_GAS_LIMIT_ESTIMATE: WalletTxnGasLimitEstimate = {
  gasLimit: undefined,
  isInsufficientFunds: false,
};

async function estimateWalletBatchOrderGasLimit({
  chainId,
  account,
  params,
  tokenPermits,
}: {
  chainId: ContractsChainId;
  account: string;
  params: BatchOrderTxnParams;
  tokenPermits: SignedTokenPermit[] | undefined;
}): Promise<WalletTxnGasLimitEstimate> {
  const walletTokenPermits = tokenPermits?.length
    ? await getWalletTxnTokenPermits({
        chainId,
        tokenPermits,
        requiredAmounts: getBatchTotalPayCollateralAmount(params),
      }).then(
        ({ validPermits }) => validPermits,
        (error) => {
          if (error instanceof TokenPermitsCheckError) {
            throw error;
          }

          return undefined;
        }
      )
    : [];

  if (walletTokenPermits === undefined) {
    return FAILED_WALLET_TXN_GAS_LIMIT_ESTIMATE;
  }

  const { callData, value } = getBatchOrderMulticallPayload({
    chainId,
    params,
    tokenPermits: walletTokenPermits,
  });

  return estimateWalletTransactionGasLimit({
    chainId,
    from: account,
    to: getBatchOrderWalletRouterAddress(chainId, params),
    callData,
    value,
  }).then(
    (gasLimit) => ({ gasLimit, isInsufficientFunds: false }),
    (error) => ({
      gasLimit: undefined,
      isInsufficientFunds: parseError(error as ErrorLike)?.txErrorType === TxErrorType.NotEnoughFunds,
    })
  );
}

/**
 * The gas a wallet (Classic) send of the batch costs on top of its value (the execution fees), estimated the way
 * `sendWalletTransaction` does. The node refuses the gas estimate when the balance can't cover value plus gas, so that
 * refusal is an answer, not a missing estimate
 */
export async function estimateWalletBatchOrderTxnCost({
  chainId,
  account,
  batchParams,
  tokenPermits,
  approximateGasLimit,
  orderChangeConfig,
}: {
  chainId: ContractsChainId;
  account: string;
  batchParams: BatchOrderTxnParams;
  tokenPermits?: SignedTokenPermit[];
  approximateGasLimit?: bigint;
  orderChangeConfig: OrderChangeConfig | undefined;
}): Promise<WalletTxnCostEstimate | undefined> {
  // the same transactions `useEvmOrderTxnSender` sends: ExchangeRouter rejects delayed changes while they are delayed.
  // The batch of a sent Express order is already routed for the relay, so it is routed again for the wallet
  const routing = routeOrderChangeBatch({
    batchParams: { ...batchParams, isDelayedOrderChange: false },
    config: orderChangeConfig,
    canCreateOrders: false,
  });

  if (routing.route === OrderChangeBatchRoute.Unsupported) {
    return undefined;
  }

  const txnParamsList = routing.delayedChangesBatchParams
    ? [routing.batchParams, routing.delayedChangesBatchParams]
    : [routing.batchParams];

  const gasPricePromise = getGasPrice(getProvider(undefined, chainId), chainId).catch(() => undefined);
  const gasLimitResults = await Promise.all(
    txnParamsList.map((txnParams) => {
      const gasLimitPromise = estimateWalletBatchOrderGasLimit({
        chainId,
        account,
        params: encodeJitBatchOrderMetadata(txnParams, undefined),
        tokenPermits,
      });

      return approximateGasLimit === undefined
        ? gasLimitPromise
        : Promise.race([
            gasLimitPromise,
            sleep(GAS_SIMULATION_TIMEOUT_MS).then(() => FAILED_WALLET_TXN_GAS_LIMIT_ESTIMATE),
          ]);
    })
  );

  if (gasLimitResults.some((result) => result.isInsufficientFunds)) {
    return { isInsufficientFunds: true };
  }

  const gasPriceData = await gasPricePromise;
  const gasLimits = gasLimitResults.map((result) => result.gasLimit);
  const isEstimated = gasLimits.every((gasLimit): gasLimit is bigint => gasLimit !== undefined);
  // the approximate gas limit covers the whole batch
  const gasLimit = isEstimated
    ? gasLimits.reduce((total, txnGasLimit) => total + txnGasLimit, 0n)
    : approximateGasLimit;

  if (gasLimit === undefined || gasPriceData === undefined) {
    return undefined;
  }

  const gasCost = gasLimit * ("gasPrice" in gasPriceData ? gasPriceData.gasPrice : gasPriceData.maxFeePerGas);

  return isEstimated ? { gasCost } : { gasCost, isApproximate: true };
}

async function checkExpressTokenPermits({
  chainId,
  expressParams,
  batchParams,
}: {
  chainId: ContractsChainId;
  expressParams: ExpressTxnParams;
  batchParams: BatchOrderTxnParams;
}): Promise<{ expressParams: ExpressTxnParams; stalePermits: SignedTokenPermit[] }> {
  const { gasPaymentTokenAddress, gasPaymentTokenAmount } = expressParams.gasPaymentParams;

  const requiredAmounts = getBatchTotalPayCollateralAmount(batchParams);
  requiredAmounts[gasPaymentTokenAddress] = (requiredAmounts[gasPaymentTokenAddress] ?? 0n) + gasPaymentTokenAmount;

  const { validPermits, stalePermits } = await checkTokenPermitsBeforeSend({
    chainId,
    permits: expressParams.relayParamsPayload.tokenPermits,
    requiredAmounts,
    errorSource: "expressOrders.tokenPermitsCheck",
  });

  if (stalePermits.length === 0) {
    return { expressParams, stalePermits };
  }

  return {
    expressParams: {
      ...expressParams,
      relayParamsPayload: { ...expressParams.relayParamsPayload, tokenPermits: validPermits },
    },
    stalePermits,
  };
}

const makeBatchOrderSimulation = async ({
  chainId,
  signer,
  isGmxAccount,
  provider,
  batchParams,
  blockTimestampData,
  tokensData,
  expressParams,
  walletTokenPermits,
  preCalls,
  jitShiftParamsList,
  nativeReserveLiquidity,
}: {
  chainId: ContractsChainId;
  signer: WalletSigner;
  isGmxAccount: boolean;
  provider: Provider;
  batchParams: BatchOrderTxnParams;
  blockTimestampData: BlockTimestampData | undefined;
  tokensData: TokensData;
  expressParams: ExpressTxnParams | undefined;
  walletTokenPermits: SignedTokenPermit[];
  preCalls: WalletCall[] | undefined;
  jitShiftParamsList?: GlvShiftParam[];
  nativeReserveLiquidity?: bigint;
}): Promise<void> => {
  let simulationMethod: "simulateExecuteLatestOrder" | "simulateExecuteLatestJitOrder" | undefined;

  try {
    if (getIsInvalidBatchReceiver(batchParams, signer.address)) {
      throw extendError(new Error(signerAddressError), {
        errorContext: "simulation",
      });
    }

    if (
      expressParams?.subaccount &&
      expressParams?.subaccountValidations &&
      !expressParams.subaccountValidations.isValid
    ) {
      const { onchainData, signedApproval } = expressParams.subaccount;

      throw extendError(new Error("Invalid subaccount"), {
        data: {
          isExpired: expressParams.subaccountValidations.isExpired,
          isActionsExceeded: expressParams.subaccountValidations.isActionsExceeded,
          isNonceExceeded: expressParams.subaccountValidations.isNonceExpired,
          onchainData: {
            maxAllowedCount: onchainData.maxAllowedCount,
            currentCount: onchainData.currentActionsCount,
            expiresAt: onchainData.expiresAt,
            isActive: onchainData.active,
            nonce: onchainData.approvalNonce,
            multichainNonce: onchainData.multichainApprovalNonce,
            integrationId: onchainData.integrationId,
            revocationCounter: onchainData.revocationCounter,
          },
          signedData: {
            maxAllowedCount: signedApproval.maxAllowedCount,
            expiresAt: signedApproval.expiresAt,
            shouldAdd: signedApproval.shouldAdd,
            nonce: signedApproval.nonce,
            integrationId: signedApproval.integrationId,
            revocationCounter: signedApproval.revocationCounter,
          },
        },
      });
    }

    if (expressParams && expressParams.gasPaymentValidations.isOutGasTokenBalance) {
      throw extendError(new Error("Out of gas token balance"), {
        data: {
          gasPaymentTokenAmount: expressParams.gasPaymentParams.gasPaymentTokenAmount,
          gasPaymentTokenAddress: expressParams.gasPaymentParams.gasPaymentTokenAddress,
        },
      });
    }

    if (expressParams && expressParams.gasPaymentValidations.needGasPaymentTokenApproval) {
      throw extendError(new Error("Need gas payment token approval"), {
        data: {
          gasPaymentTokenAmount: expressParams.gasPaymentParams.gasPaymentTokenAmount,
          gasPaymentTokenAddress: expressParams.gasPaymentParams.gasPaymentTokenAddress,
        },
      });
    }

    const isSimulationAllowed = batchParams.createOrderParams.every(
      (co) =>
        !isLimitOrderType(co.orderPayload.orderType) &&
        !isTriggerDecreaseOrderType(co.orderPayload.orderType) &&
        !getIsTwapOrderPayload(co.orderPayload)
    );

    // Simulate execution makes sense only for order creation transactions
    if (batchParams.createOrderParams.length === 0 || !isSimulationAllowed) {
      return Promise.resolve();
    }

    if (isGmxAccount) {
      if (!expressParams) {
        throw new Error("Multichain orders are only supported with express params");
      }

      const { callData, to } = await buildAndSignExpressBatchOrderTxn({
        signer,
        chainId,
        relayParamsPayload: expressParams.relayParamsPayload,
        batchParams: batchParams,
        spikeBufferGasPrice: expressParams.spikeBufferGasPrice,
        subaccount: expressParams.subaccount,
        emptySignature: true,
        relayerFeeTokenAddress: expressParams.gasPaymentParams.relayerFeeTokenAddress,
        relayerFeeAmount: expressParams.gasPaymentParams.relayerFeeAmount,
        isGmxAccount,
      });

      await callRelayTransaction({
        relayRouterAddress: to,
        provider,
        calldata: callData,
      });
    } else {
      const { encodedMulticall, value } = getBatchOrderMulticallPayload({
        chainId,
        params: batchParams.isDelayedOrderChange
          ? // delayed requests leave their orders unchanged until completion, and ExchangeRouter can't take them
            { createOrderParams: [batchParams.createOrderParams[0]], updateOrderParams: [], cancelOrderParams: [] }
          : {
              ...batchParams,
              createOrderParams: [batchParams.createOrderParams[0]],
            },
      });

      const orderPayload = batchParams.createOrderParams[0].orderPayload;
      const needsJit = getNeedsJitOrder({
        orderPayload,
        jitShiftParamsList,
        nativeReserveLiquidity,
      });

      simulationMethod = needsJit ? "simulateExecuteLatestJitOrder" : "simulateExecuteLatestOrder";

      try {
        await simulateExecution(chainId, {
          account: signer.address,
          prices: getSimulationPrices(
            chainId,
            tokensData,
            getOrdersTriggerPriceOverrides([batchParams.createOrderParams[0]])
          ),
          tokenPermits: expressParams?.relayParamsPayload.tokenPermits ?? walletTokenPermits,
          createMulticallPayload: encodedMulticall,
          value,
          blockTimestampData,
          isExpress: Boolean(expressParams),
          method: simulationMethod,
          jitShiftParamsList: needsJit ? jitShiftParamsList : undefined,
          preCalls,
        });
      } catch (error) {
        if (needsJit && isJitShiftError(error)) {
          throw new Error("Insufficient liquidity");
        }
        throw error;
      }
    }
  } catch (error) {
    throw extendError(error, {
      errorContext: "simulation",
      simulationMethod,
    });
  }
};

function getBatchHasExternalSwap(expressParams: ExpressTxnParams | undefined, batchParams: BatchOrderTxnParams) {
  return Boolean(
    expressParams?.relayParamsPayload.externalCalls.externalCallDataList.length ||
      batchParams.createOrderParams.some((cp) => cp.tokenTransfersParams?.externalCalls?.externalCallDataList.length)
  );
}
