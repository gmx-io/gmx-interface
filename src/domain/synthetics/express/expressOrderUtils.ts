import { AbstractSigner, Provider, Signer, recoverAddress } from "ethers";
import isEqual from "lodash/isEqual";
import { encodeFunctionData, isAddressEqual, isHex, size, type Address } from "viem";

import { getContract } from "config/contracts";
import { GMX_SIMULATION_ORIGIN } from "config/dataStore";
import { isSourceChain } from "config/multichain";
import type { BridgeOutParams } from "domain/multichain/types";
import {
  ExpressParamsEstimationMethod,
  ExpressTransactionBuilder,
  ExpressTransactionEstimatorParams,
  ExpressTxnParams,
  GlobalExpressParams,
  RawRelayParamsPayload,
  RelayParamsPayload,
} from "domain/synthetics/express";
import type { Subaccount } from "domain/synthetics/subaccount";
import { getIsEmptySubaccountApproval, getSubaccountValidations } from "domain/synthetics/subaccount/utils";
import { TokenData, TokensData } from "domain/tokens";
import { getRelayTokenPermits } from "domain/tokens/permitUtils";
import { extendError } from "lib/errors";
import { EXPRESS_EXTERNAL_CALLS_MISMATCH_ERROR } from "lib/errors/customErrors";
import { metrics } from "lib/metrics";
import { getByKey } from "lib/objects";
import { createProviderRpc } from "lib/rpc/createProviderRpc";
import { ISigner } from "lib/transactions/iSigner";
import { WalletSigner } from "lib/wallets";
import { getSignatureKind } from "lib/wallets/signatureDiagnostics";
import { hashSignedTypedData, signTypedData, SignTypedDataParams } from "lib/wallets/signing";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { canUseExternalOrderSwapSigner } from "lib/wallets/walletType";
import { withFallback } from "lib/withFallback";
import { getAbi } from "sdk/abis/getAbi";
import { AnyChainId, ContractsChainId, SettlementChainId, SourceChainId } from "sdk/configs/chains";
import { ContractName } from "sdk/configs/contracts";
import { DEFAULT_EXPRESS_ORDER_DEADLINE_DURATION } from "sdk/configs/express";
import { type ExpressTxnData, estimateExpressParams as sdkEstimateExpressParams } from "sdk/utils/express";
import {
  getBatchTypedData,
  buildBatchOrderCalldata,
  getBridgeOutTypedData,
  getReferralCodeTypedData,
} from "sdk/utils/express";
import { getEmptyBridgeFeeParams } from "sdk/utils/multichain/api";
import type { OrderChangeConfig } from "sdk/utils/orderChanges/types";
import { getOrderChangeRouterContractName } from "sdk/utils/orderChanges/utils";
import {
  BatchOrderTxnParams,
  getBatchExternalCalls,
  getBatchExternalSwapGasLimit,
  getBatchRequiredActions,
  getBatchTotalExecutionFee,
  getBatchTotalPayCollateralAmount,
  getExpressBatchOrderParams,
  getIsBatchPayoutOnlyToAccount,
  getIsEmptyBatch,
} from "sdk/utils/orderTransactions";
import type { IRpc, StateOverrideEntry } from "sdk/utils/rpc";
import { hashSubaccountApproval } from "sdk/utils/subaccount";
import { nowInSeconds } from "sdk/utils/time";

import { estimateBatchGasLimit, GasLimitsConfig } from "../fees";
import { routeOrderChangeBatch } from "../orderChanges/orderChangeBatch";

export const GAS_SIMULATION_TIMEOUT_MS = 3_000;

export async function estimateBatchExpressParams({
  reservedGasPaymentTokenAmount,
  signer,
  provider,
  chainId,
  batchParams,
  isGmxAccount,
  globalExpressParams,
  requireValidations,
  estimationMethod = "approximate",
  subaccount,
  orderChangeConfig,
}: {
  chainId: ContractsChainId;
  isGmxAccount: boolean;
  signer: WalletSigner;
  provider: Provider;
  batchParams: BatchOrderTxnParams;
  reservedGasPaymentTokenAmount?: bigint;
  globalExpressParams: GlobalExpressParams | undefined;
  estimationMethod: ExpressParamsEstimationMethod;
  requireValidations: boolean;
  subaccount: Subaccount | undefined;
  // the relay router that takes the batch, so the gas estimate simulates the same call that is sent
  orderChangeConfig: OrderChangeConfig | undefined;
}): Promise<ExpressTxnParams | undefined> {
  if (!globalExpressParams) {
    return undefined;
  }

  const routedBatchParams = routeOrderChangeBatch({
    batchParams,
    config: orderChangeConfig,
    canCreateOrders: true,
  }).batchParams;

  const batchSubaccount = getExpressBatchSubaccount(routedBatchParams, subaccount);

  const transactionParams = getBatchExpressEstimatorParams({
    signer,
    batchParams: routedBatchParams,
    gasLimits: globalExpressParams.gasLimits,
    gasPaymentToken: globalExpressParams.gasPaymentToken,
    chainId,
    tokensData: globalExpressParams.tokensData,
    isGmxAccount,
    estimationMethod,
  });

  if (!transactionParams) {
    return undefined;
  }

  const spentTokenAddresses = [
    globalExpressParams.gasPaymentTokenAddress,
    ...Object.keys(getBatchTotalPayCollateralAmount(batchParams)),
  ];

  const expressParams = await estimateExpressParams({
    chainId,
    rpc: createProviderRpc(provider),
    transactionParams: { ...transactionParams, reservedGasPaymentTokenAmount },
    globalExpressParams: {
      ...globalExpressParams,
      tokenPermits: getRelayTokenPermits({
        chainId,
        isGmxAccount,
        tokenPermits: globalExpressParams.tokenPermits,
        spentTokenAddresses,
      }),
    },
    estimationMethod,
    requireValidations,
    isGmxAccount,
    subaccount: batchSubaccount,
  });

  return expressParams;
}

// the 1CT order change router keeps its own approval nonces: an approval not yet applied on chain can't go
// through it, so that batch is signed by the main wallet. An applied one is sent as an empty approval
export function getExpressBatchSubaccount(batchParams: BatchOrderTxnParams, subaccount: Subaccount | undefined) {
  return batchParams.isDelayedOrderChange && subaccount && !getIsEmptySubaccountApproval(subaccount.signedApproval)
    ? undefined
    : subaccount;
}

/**
 * The approximate relay gas limit can be below the real relay cost, and the relay rejects an underpaid fee
 * with InsufficientRelayFee, so the approximate fee is only a fallback. The timeout keeps a stalled RPC from
 * holding a cancel while the order can still execute
 */
export async function estimateWithApproximateFallback(
  estimate: (estimationMethod: ExpressParamsEstimationMethod) => Promise<ExpressTxnParams | undefined>
): Promise<ExpressTxnParams | undefined> {
  const simulated = await withFallback(estimate("estimateGas"), undefined, GAS_SIMULATION_TIMEOUT_MS);

  return simulated ?? estimate("approximate");
}

export function getBatchExpressEstimatorParams({
  signer,
  batchParams,
  gasLimits,
  gasPaymentToken,
  chainId,
  tokensData,
  isGmxAccount,
  estimationMethod,
}: {
  signer: WalletSigner;
  batchParams: BatchOrderTxnParams;
  gasLimits: GasLimitsConfig;
  gasPaymentToken: TokenData;
  isGmxAccount: boolean;
  chainId: ContractsChainId;
  tokensData: TokensData;
  estimationMethod?: ExpressParamsEstimationMethod;
}): ExpressTransactionEstimatorParams | undefined {
  const payAmounts = getBatchTotalPayCollateralAmount(batchParams);
  const gasPaymentTokenAsCollateralAmount = getByKey(payAmounts, gasPaymentToken.address) ?? 0n;
  const allowEmptyBatch = estimationMethod === "approximate";
  const executionFeeAmount = getBatchTotalExecutionFee({
    batchParams: getExpressBatchOrderParams(chainId, batchParams),
    chainId,
    tokensData,
    allowEmptyBatch,
  });
  const classicExecutionFee = getBatchTotalExecutionFee({ batchParams, chainId, tokensData, allowEmptyBatch });
  const transactionExternalCalls = getBatchExternalCalls(batchParams);
  const subaccountActions = getBatchRequiredActions(batchParams);
  const transactionPayloadGasLimit = estimateBatchGasLimit({
    gasLimits,
    createOrdersCount: batchParams.createOrderParams.length,
    updateOrdersCount: batchParams.updateOrderParams.length,
    cancelOrdersCount: batchParams.cancelOrderParams.length,
    externalCallsGasLimit: getBatchExternalSwapGasLimit(batchParams),
    isGmxAccount,
  });

  if (!executionFeeAmount || !classicExecutionFee) {
    return undefined;
  }

  const expressTransactionBuilder: ExpressTransactionBuilder = async ({
    relayParams,
    gasPaymentParams,
    subaccount,
  }) => {
    return {
      txnData: await buildAndSignExpressBatchOrderTxn({
        chainId,
        batchParams,
        spikeBufferGasPrice: undefined,
        relayParamsPayload: relayParams,
        relayerFeeTokenAddress: gasPaymentParams.relayerFeeTokenAddress,
        relayerFeeAmount: gasPaymentParams.relayerFeeAmount,
        subaccount,
        signer,
        emptySignature: true,
        isGmxAccount,
      }),
    };
  };

  return {
    account: signer.address,
    gasPaymentTokenAsCollateralAmount,
    executionFeeAmount: executionFeeAmount.feeTokenAmount,
    classicExecutionFeeAmount: classicExecutionFee.feeTokenAmount,
    executionGasLimit: executionFeeAmount.gasLimit,
    hasCreateOrders: batchParams.createOrderParams.length > 0,
    transactionPayloadGasLimit,
    transactionExternalCalls,
    subaccountActions,
    isValid: !getIsEmptyBatch(batchParams),
    expressTransactionBuilder,
  };
}

export { ExpressEstimationError, ExpressEstimationInsufficientGasPaymentTokenBalanceError } from "sdk/utils/express";

export async function estimateExpressParams({
  chainId,
  isGmxAccount,
  transactionParams,
  globalExpressParams,
  estimationMethod = "approximate",
  requireValidations = true,
  subaccount,
  throwOnInvalid = false,
  rpc,
  stateOverride,
  overrideGasLimit,
}: {
  chainId: ContractsChainId;
  isGmxAccount: boolean;
  globalExpressParams: GlobalExpressParams;
  transactionParams: ExpressTransactionEstimatorParams;
  overrideGasLimit?: bigint;
  estimationMethod: ExpressParamsEstimationMethod;
  requireValidations: boolean;
  subaccount: Subaccount | undefined;
  throwOnInvalid?: boolean;
  rpc?: IRpc;
  stateOverride?: StateOverrideEntry[];
}): Promise<ExpressTxnParams | undefined> {
  const expressParams = await sdkEstimateExpressParams({
    chainId,
    isGmxAccount,
    transactionParams,
    globalExpressParams,
    estimationMethod,
    requireValidations,
    subaccount,
    throwOnInvalid,
    overrideGasLimit,
    rpc,
    simulationOrigin: GMX_SIMULATION_ORIGIN,
    stateOverride,
    gasPaymentAllowanceData: globalExpressParams.gasPaymentAllowanceData,
    getSubaccountValidations,
    metrics,
  });

  return expressParams && { ...expressParams, classicExecutionFeeAmount: transactionParams.classicExecutionFeeAmount };
}

export {
  getGasPaymentValidations,
  getIsConfirmedOutOfGasPaymentTokenBalance,
  getIsValidExpressParams,
} from "sdk/utils/express";

export async function buildAndSignExpressBatchOrderTxn({
  chainId,
  batchParams,
  spikeBufferGasPrice,
  relayParamsPayload,
  relayerFeeTokenAddress,
  relayerFeeAmount,
  subaccount,
  signer,
  isGmxAccount,
  emptySignature = false,
  userNonce = BigInt(nowInSeconds()),
  validateBeforeSign,
}: {
  signer: WalletSigner;
  chainId: ContractsChainId;
  batchParams: BatchOrderTxnParams;
  spikeBufferGasPrice: bigint | undefined;
  relayerFeeTokenAddress: string;
  relayerFeeAmount: bigint;
  relayParamsPayload: RawRelayParamsPayload;
  isGmxAccount: boolean;
  subaccount: Subaccount | undefined;
  emptySignature?: boolean;
  userNonce?: bigint;
  validateBeforeSign?: (internalWalletChainId?: number) => void;
}): Promise<ExpressTxnData & { verifyExternalOrderSwapSigner?: () => Promise<boolean> }> {
  if (!isEqual(relayParamsPayload.externalCalls, getBatchExternalCalls(batchParams))) {
    throw new Error(EXPRESS_EXTERNAL_CALLS_MISMATCH_ERROR);
  }

  const hasExternalOrderSwap = batchParams.createOrderParams.some((order) => order.params?.externalSwapQuote);
  const messageSigner = subaccount ? subaccount!.signer : signer;
  const crossChainId = isGmxAccount ? await getMultichainInfoFromSigner(signer, chainId) : undefined;
  const effectiveSrcChainId = isGmxAccount ? crossChainId ?? chainId : undefined;
  const relayRouterAddress = batchParams.isDelayedOrderChange
    ? getContract(
        chainId,
        getOrderChangeRouterContractName({
          isRelay: true,
          isSubaccount: subaccount !== undefined,
          isMultichain: isGmxAccount,
        })
      )
    : getOrderRelayRouterAddress(chainId, subaccount !== undefined, isGmxAccount);
  const expressBatchParams = getExpressBatchOrderParams(chainId, batchParams, spikeBufferGasPrice);

  const relayPayload: RelayParamsPayload = {
    ...(relayParamsPayload as RelayParamsPayload),
    deadline: BigInt(nowInSeconds() + DEFAULT_EXPRESS_ORDER_DEADLINE_DURATION),
    userNonce,
  };

  let signature: string;
  if (emptySignature) {
    signature = "0x";
  } else {
    const typedData = getBatchTypedData({
      chainId,
      signingChainId: crossChainId ?? chainId,
      batchParams: expressBatchParams,
      relayParams: relayPayload,
      account: signer.address,
      subaccountApprovalHash: subaccount?.signedApproval
        ? hashSubaccountApproval(chainId, subaccount.signedApproval)
        : undefined,
      relayRouterAddress,
    });

    const signatureParams: SignTypedDataParams = {
      signer: messageSigner,
      types: typedData.types,
      typedData: typedData.message,
      domain: typedData.domain,
      shouldUseSignerMethod: subaccount !== undefined,
      verificationChainId: chainId,
      canSkipEmbeddedWalletConfirmation: getIsBatchPayoutOnlyToAccount(expressBatchParams, signer.address),
      relayParams: relayPayload,
      requireEoaSignature: hasExternalOrderSwap,
      validateBeforeSign,
      validateOnSwitchedChain: validateBeforeSign,
    };

    signature = await signTypedData(signatureParams);
    if (hasExternalOrderSwap) {
      if (
        subaccount ||
        !isHex(signature) ||
        size(signature) !== 65 ||
        !isAddressEqual(
          recoverAddress(hashSignedTypedData(signatureParams), signature) as Address,
          signer.address as Address
        )
      ) {
        throw new Error("External order swaps require a wallet signature verified by the relay router");
      }
    }

    validateSignature({
      signatureParams,
      signature,
      expectedAccount: messageSigner.address,
      errorSource: "expressOrders.batch.signatureValidation",
      silent: true,
    });
  }

  const result = buildBatchOrderCalldata({
    chainId,
    batchParams: expressBatchParams,
    relayParamsPayload: relayPayload,
    signature,
    account: signer.address,
    srcChainId: effectiveSrcChainId as any,
    subaccountApproval: subaccount?.signedApproval,
    isGmxAccount,
    deadline: relayPayload.deadline,
  });

  return {
    callData: result.callData,
    to: result.to,
    feeToken: relayerFeeTokenAddress,
    feeAmount: relayerFeeAmount,
    verifyExternalOrderSwapSigner:
      hasExternalOrderSwap && !emptySignature
        ? () => canUseExternalOrderSwapSigner(signer.address, chainId, effectiveSrcChainId)
        : undefined,
  };
}

export async function getMultichainInfoFromSigner(
  signer: Signer,
  chainId: ContractsChainId
): Promise<SourceChainId | undefined> {
  const srcChainId = await signer.provider!.getNetwork().then((n) => Number(n.chainId) as AnyChainId);

  if (!isSourceChain(srcChainId, chainId)) {
    return undefined;
  }

  const isMultichain = srcChainId !== (chainId as SourceChainId);

  if (!isMultichain) {
    return undefined;
  }

  return srcChainId;
}

export function getOrderRelayRouterAddress(
  chainId: ContractsChainId,
  isSubaccount: boolean,
  isMultichain: boolean
): string {
  let contractName: ContractName;
  if (isMultichain) {
    if (isSubaccount) {
      contractName = "MultichainSubaccountRouter";
    } else {
      contractName = "MultichainOrderRouter";
    }
  } else {
    if (isSubaccount) {
      contractName = "SubaccountGelatoRelayRouter";
    } else {
      contractName = "GelatoRelayRouter";
    }
  }

  return getContract(chainId, contractName);
}

// TODO MLTCH: move to bridge out utils
export async function buildAndSignBridgeOutTxn({
  chainId,
  srcChainId,
  relayParamsPayload,
  params,
  signer,
  account,
  emptySignature = false,
  relayerFeeTokenAddress,
  relayerFeeAmount,
  validateBeforeSign,
}: {
  chainId: SettlementChainId;
  srcChainId: SourceChainId;
  relayParamsPayload: RawRelayParamsPayload;
  params: BridgeOutParams;
  signer: WalletSigner | ISigner | undefined;
  account: string;
  emptySignature?: boolean;
  relayerFeeTokenAddress: string;
  relayerFeeAmount: bigint;
  validateBeforeSign?: () => void;
}): Promise<ExpressTxnData> {
  let signature: string;

  const relayParams: RelayParamsPayload = {
    ...relayParamsPayload,
    deadline: BigInt(nowInSeconds() + DEFAULT_EXPRESS_ORDER_DEADLINE_DURATION),
  };

  if (emptySignature) {
    signature = "0x";
  } else {
    if (!signer) {
      throw new Error("Signer is required");
    }

    signature = await signBridgeOutPayload({
      relayParams,
      params,
      signer,
      chainId,
      srcChainId,
      validateBeforeSign,
    });
  }

  const bridgeOutCallData = encodeFunctionData({
    abi: getAbi(chainId, "MultichainTransferRouter"),
    functionName: "bridgeOut",
    args: [
      {
        ...relayParams,
        signature,
      },
      account,
      BigInt(srcChainId),
      { ...params, bridgeFee: params.bridgeFee ?? getEmptyBridgeFeeParams() },
    ],
  });

  return {
    callData: bridgeOutCallData,
    to: getContract(chainId, "MultichainTransferRouter"),
    feeToken: relayerFeeTokenAddress,
    feeAmount: relayerFeeAmount,
  };
}

async function signBridgeOutPayload({
  signer,
  relayParams,
  params,
  chainId,
  srcChainId,
  validateBeforeSign,
}: {
  signer: WalletSigner | ISigner;
  relayParams: RelayParamsPayload;
  params: BridgeOutParams;
  chainId: SettlementChainId;
  srcChainId: SourceChainId;
  validateBeforeSign?: () => void;
}): Promise<string> {
  const { domain, types, message } = getBridgeOutTypedData({
    chainId,
    srcChainId,
    params,
    relayParams,
    account: signer.address,
  });

  return signTypedData({
    signer,
    domain,
    types,
    typedData: message,
    verificationChainId: chainId,
    relayParams,
    validateBeforeSign,
  });
}

export async function signSetTraderReferralCode({
  signer,
  relayParams,
  referralCode,
  chainId,
  srcChainId,
  shouldUseSignerMethod,
}: {
  signer: AbstractSigner | ISigner;
  relayParams: RelayParamsPayload;
  referralCode: string;
  chainId: ContractsChainId;
  srcChainId: SourceChainId;
  shouldUseSignerMethod?: boolean;
}) {
  const account = await signer.getAddress();
  const { domain, types, message } = getReferralCodeTypedData({
    primaryType: "SetTraderReferralCode",
    chainId,
    srcChainId,
    relayParams,
    referralCode,
    account,
  });

  return signTypedData({
    signer,
    domain,
    types,
    typedData: message,
    shouldUseSignerMethod,
    verificationChainId: chainId,
    relayParams,
  });
}

export async function signRegisterCode({
  signer,
  relayParams,
  referralCode,
  chainId,
  srcChainId,
  shouldUseSignerMethod,
}: {
  signer: AbstractSigner | ISigner;
  relayParams: RelayParamsPayload;
  referralCode: string;
  chainId: ContractsChainId;
  srcChainId: SourceChainId;
  shouldUseSignerMethod?: boolean;
}) {
  const account = await signer.getAddress();
  const { domain, types, message } = getReferralCodeTypedData({
    primaryType: "RegisterCode",
    chainId,
    srcChainId,
    relayParams,
    referralCode,
    account,
  });

  return signTypedData({
    signer,
    domain,
    types,
    typedData: message,
    shouldUseSignerMethod,
    verificationChainId: chainId,
    relayParams,
  });
}

export const SIGNATURE_VALIDATION_FAILED_ERROR = "Signature validation failed";
export const SIGNATURE_VALIDATION_UNAVAILABLE_ERROR = "Signature validation unavailable";

async function validateSignature({
  signatureParams,
  signature,
  expectedAccount,
  silent = false,
  errorSource = "validateSignature",
}: {
  signatureParams: Pick<SignTypedDataParams, "domain" | "types" | "typedData" | "verificationChainId">;
  signature: string;
  expectedAccount: string;
  silent?: boolean;
  errorSource?: string;
}) {
  const { verificationChainId } = signatureParams;
  let signedHash: string | undefined;

  try {
    if (!isHex(signature)) {
      throw new Error("Signature is not a hex string");
    }

    signedHash = hashSignedTypedData(signatureParams);

    const client = getPublicClientWithRpc(verificationChainId);
    const isValid = await client.verifyHash({
      address: expectedAccount,
      hash: signedHash,
      signature,
    });

    if (!isValid) {
      throw new Error(SIGNATURE_VALIDATION_FAILED_ERROR);
    }
  } catch (error) {
    const isRejected = error?.message === SIGNATURE_VALIDATION_FAILED_ERROR;
    // No raw signature in telemetry — it authorizes the order, and viem appends it to the cause.
    const diagnostics = {
      signedHash,
      verificationChainId,
      signingChainId: signatureParams.domain.chainId,
      expectedAccount,
      signatureKind: getSignatureKind(signature),
      signatureBytes: isHex(signature) ? size(signature) : undefined,
    };
    const extended = extendError(isRejected ? error : new Error(SIGNATURE_VALIDATION_UNAVAILABLE_ERROR), {
      errorSource,
      data: isRejected ? diagnostics : { ...diagnostics, cause: error?.message?.split("\n")[0] },
    });

    metrics.pushError(extended, errorSource);

    if (silent) {
      return;
    }

    throw extended;
  }
}
