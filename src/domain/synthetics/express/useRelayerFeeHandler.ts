import isEqual from "lodash/isEqual";
import { useEffect, useMemo } from "react";

import { useShowDebugValues } from "context/SyntheticsStateContext/hooks/settingsHooks";
import {
  selectGmxAccountExpressGlobalParams,
  selectIsExpressTransactionAvailable,
  selectSettlementChainExpressGlobalParams,
  selectUnavailableGasPaymentTokens,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectRawSubaccountForMultichainAction,
  selectRawSubaccountForSettlementChainAction,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { TokenData } from "domain/tokens";
import { applyMinimalBuffer } from "domain/tokens/useMaxAvailableAmount";
import { useChainId } from "lib/chains";
import { FAST_EXPRESS_PARAMS_TIMEOUT_ERROR } from "lib/errors/customErrors";
import { throttleLog } from "lib/logging";
import { metrics } from "lib/metrics";
import { roundBigIntToDecimals } from "lib/numbers";
import { useJsonRpcProvider } from "lib/rpc";
import { sleep } from "lib/sleep";
import { usePrevious } from "lib/usePrevious";
import { useThrottledAsync } from "lib/useThrottledAsync";
import useWallet from "lib/wallets/useWallet";
import {
  BatchOrderTxnParams,
  type ExternalCallsPayload,
  getBatchExternalCalls,
  getBatchExternalSwapGasLimit,
  getBatchIsNativePayment,
  getBatchRequiredActions,
  getBatchTotalExecutionFee,
  getBatchTotalPayCollateralAmount,
  getIsEmptyBatch,
} from "sdk/utils/orderTransactions";

import { ExpressTxnParams, type GasPaymentParams } from ".";
import { estimateBatchExpressParams } from "./expressOrderUtils";
import { getGasPaymentTokenAmountForMax } from "./feeBalance";
import type { GasPaymentTokenFallback } from "./gasPaymentTokenFallback";
import { getBackgroundEstimateOptions } from "./insufficientPayTokens";
import { type PayTokenFeeToken, useGasPaymentTokenFallback } from "./useGasPaymentTokenFallback";
import { useGasPaymentTokenUnavailableToast } from "./useGasPaymentTokenUnavailableToast";
import { useSwitchGasPaymentTokenIfRequiredFromExpressParams } from "./useSwitchGasPaymentTokenIfRequired";

export type ExpressOrdersParamsResult = {
  expressParams: ExpressTxnParams | undefined;
  fastExpressParams: ExpressTxnParams | undefined;
  asyncExpressParams: ExpressTxnParams | undefined;
  expressParamsPromise: Promise<ExpressTxnParams | undefined> | undefined;
  isLoading: boolean;
  isMultichainSubmitDisabled: boolean;
  gasPaymentToken: TokenData | undefined;
};

function getIsExpressParamsForBatch({
  expressParams,
  batchExternalCalls,
  isGmxAccount,
}: {
  expressParams: ExpressTxnParams | undefined;
  batchExternalCalls: ExternalCallsPayload | undefined;
  isGmxAccount: boolean;
}) {
  return (
    expressParams !== undefined &&
    batchExternalCalls !== undefined &&
    expressParams.isGmxAccount === isGmxAccount &&
    isEqual(expressParams.relayParamsPayload.externalCalls, batchExternalCalls)
  );
}

export function getMatchingExpressParamsPromise({
  fastExpressPromise,
  asyncExpressPromise,
  isAsyncEnabled,
  isGmxAccount,
  batchExternalCalls,
  reservedGasPaymentTokenAmount,
}: {
  reservedGasPaymentTokenAmount?: bigint;
  fastExpressPromise: Promise<ExpressTxnParams | undefined> | undefined;
  asyncExpressPromise: Promise<ExpressTxnParams | undefined> | undefined;
  isAsyncEnabled: boolean;
  isGmxAccount: boolean;
  batchExternalCalls: ExternalCallsPayload | undefined;
}): Promise<ExpressTxnParams | undefined> {
  const sourcePromises = isAsyncEnabled ? [fastExpressPromise, asyncExpressPromise] : [fastExpressPromise];
  const matchingSourcePromises = sourcePromises.flatMap((promise) =>
    promise
      ? [
          promise.then((result) =>
            matchesFeeReserve(result, reservedGasPaymentTokenAmount) &&
            getIsExpressParamsForBatch({ expressParams: result, batchExternalCalls, isGmxAccount })
              ? result
              : Promise.reject(result)
          ),
        ]
      : []
  );

  return Promise.any(matchingSourcePromises).catch(() => undefined);
}

export type ExpressParamsRequest = {
  reservedGasPaymentTokenAmount?: bigint;
  requestedAt: number;
  chainId: number;
  account: string;
  batchParams: BatchOrderTxnParams;
};

// estimates outlive the form that asked for them; callers that must not use one made for another order read this
const expressParamsRequests = new WeakMap<ExpressTxnParams, ExpressParamsRequest>();

export function getExpressParamsRequest(expressParams: ExpressTxnParams): ExpressParamsRequest | undefined {
  return expressParamsRequests.get(expressParams);
}

function matchesFeeReserve(params: ExpressTxnParams | undefined, reserved: bigint | undefined) {
  return params !== undefined && getExpressParamsRequest(params)?.reservedGasPaymentTokenAmount === reserved;
}

function getExpressParamsRequestFromParams(p: {
  reservedGasPaymentTokenAmount?: bigint;
  chainId: number;
  signer: { address: string };
  orderParams: BatchOrderTxnParams;
}): ExpressParamsRequest {
  return {
    requestedAt: Date.now(),
    chainId: p.chainId,
    account: p.signer.address,
    batchParams: p.orderParams,
    reservedGasPaymentTokenAmount: p.reservedGasPaymentTokenAmount,
  };
}

function recordExpressParamsRequest(expressParams: ExpressTxnParams | undefined, request: ExpressParamsRequest) {
  if (expressParams) {
    expressParamsRequests.set(expressParams, request);
  }

  return expressParams;
}

export function getNextStepGasPaymentReserve({
  feeTokenAddress,
  nextStepGasPaymentParams,
  maxPayTokenAddress,
}: {
  feeTokenAddress: string | undefined;
  nextStepGasPaymentParams?: GasPaymentParams;
  maxPayTokenAddress?: string;
}) {
  if (nextStepGasPaymentParams && nextStepGasPaymentParams.gasPaymentTokenAddress === feeTokenAddress) {
    return applyMinimalBuffer(getGasPaymentTokenAmountForMax(nextStepGasPaymentParams));
  }
  return maxPayTokenAddress !== undefined && maxPayTokenAddress === feeTokenAddress ? 0n : undefined;
}

export function useExpressOrdersParams({
  maxPayTokenAddress,
  nextStepGasPaymentParams,
  orderParams,
  label,
  isGmxAccount,
  canSwitchGasPaymentToken,
  gasPaymentTokenFallback,
  payTokenFeeToken,
}: {
  orderParams: BatchOrderTxnParams | undefined;
  maxPayTokenAddress?: string;
  nextStepGasPaymentParams?: GasPaymentParams;
  totalExecutionFee?: bigint;
  label?: string;
  isGmxAccount: boolean;
  canSwitchGasPaymentToken: boolean;
  gasPaymentTokenFallback?: GasPaymentTokenFallback;
  payTokenFeeToken?: PayTokenFeeToken;
}): ExpressOrdersParamsResult {
  const { chainId } = useChainId();

  const showDebugValues = useShowDebugValues();
  const settlementChainGlobalExpressParams = useSelector(selectSettlementChainExpressGlobalParams);
  const gmxAccountGlobalExpressParams = useSelector(selectGmxAccountExpressGlobalParams);
  const payAmounts = useMemo(() => (orderParams ? getBatchTotalPayCollateralAmount(orderParams) : {}), [orderParams]);
  const isExpressAvailable = useSelector(selectIsExpressTransactionAvailable);
  const isExpressWanted = isExpressAvailable && orderParams && !getBatchIsNativePayment(orderParams);
  const canNotify = canSwitchGasPaymentToken && Boolean(isExpressWanted) && !getIsEmptyBatch(orderParams);
  const { globalExpressParams, recordExpressParams } = useGasPaymentTokenFallback({
    baseGlobalExpressParams: isGmxAccount ? gmxAccountGlobalExpressParams : settlementChainGlobalExpressParams,
    fallback: gasPaymentTokenFallback,
    isGmxAccount,
    payTokenFeeToken,
    payAmounts,
    canNotify,
  });
  const unavailableGasPaymentTokens = useSelector(selectUnavailableGasPaymentTokens);
  const feeTokenAddress = globalExpressParams?.gasPaymentTokenAddress;
  // no listed token can pay: wallet orders go out as Classic, GMX Account orders are blocked on submit
  const isAvailable =
    isExpressWanted && (feeTokenAddress === undefined || unavailableGasPaymentTokens[feeTokenAddress] === undefined);
  useGasPaymentTokenUnavailableToast({ isGmxAccount, feeTokenAddress, enabled: canNotify });
  const subaccount = useSelector(
    isGmxAccount ? selectRawSubaccountForMultichainAction : selectRawSubaccountForSettlementChainAction
  );
  const { signer } = useWallet();
  const { provider } = useJsonRpcProvider(chainId, { isExpress: isExpressAvailable });

  const requiredActions = orderParams ? getBatchRequiredActions(orderParams) : undefined;
  const executionFee =
    orderParams && globalExpressParams
      ? getBatchTotalExecutionFee({ batchParams: orderParams, chainId, tokensData: globalExpressParams.tokensData })
      : undefined;
  const executionFeeKey = executionFee
    ? roundBigIntToDecimals(executionFee.feeTokenAmount, executionFee.feeToken.decimals, 6)
    : undefined;
  const externalSwapGasLimit = orderParams ? getBatchExternalSwapGasLimit(orderParams) : undefined;
  const batchExternalCalls = useMemo(
    () => (orderParams ? getBatchExternalCalls(orderParams) : undefined),
    [orderParams]
  );
  const prevBatchExternalCalls = usePrevious(batchExternalCalls);

  const reservedGasPaymentTokenAmount = getNextStepGasPaymentReserve({
    feeTokenAddress,
    nextStepGasPaymentParams,
    maxPayTokenAddress,
  });
  const estimationKey = `${reservedGasPaymentTokenAmount}:${executionFeeKey}:${requiredActions}:${externalSwapGasLimit}:${globalExpressParams?.gasPaymentTokenAddress}:${isGmxAccount}:${subaccount?.signedApproval.signature}`;
  const prevEstimationKey = usePrevious(estimationKey);

  const forceRecalculate = estimationKey !== prevEstimationKey;
  const forceFastRecalculate = forceRecalculate || !isEqual(batchExternalCalls, prevBatchExternalCalls);

  const estimateParams =
    isAvailable && globalExpressParams && signer && orderParams && provider
      ? {
          chainId,
          signer,
          provider,
          orderParams,
          globalExpressParams,
          isGmxAccount,
          subaccount,
          reservedGasPaymentTokenAmount,
        }
      : undefined;
  const {
    data: fastExpressParams,
    promise: fastExpressPromise,
    error: fastExpressError,
    isLoading: isFastExpressEstimating,
  } = useThrottledAsync(
    async ({ params: p }) => {
      const request = getExpressParamsRequestFromParams(p);

      try {
        const nextApproximateParams = await Promise.race([
          estimateBatchExpressParams({
            chainId: p.chainId,
            batchParams: p.orderParams,
            reservedGasPaymentTokenAmount: p.reservedGasPaymentTokenAmount,
            signer: p.signer,
            provider: p.provider,
            globalExpressParams: p.globalExpressParams,
            requireValidations: false,
            estimationMethod: "approximate",
            isGmxAccount: p.isGmxAccount,
            subaccount: p.subaccount,
          }),
          sleep(5000).then(() => {
            throw new Error(FAST_EXPRESS_PARAMS_TIMEOUT_ERROR);
          }),
        ]);

        return recordExpressParamsRequest(nextApproximateParams, request);
      } catch (error) {
        // Only log non-timeout errors to reduce log volume
        if (error instanceof Error && error.message !== FAST_EXPRESS_PARAMS_TIMEOUT_ERROR) {
          metrics.pushError(error, `fastExpressParams.error.${label}`);
        }
        throw error;
      }
    },
    {
      params: estimateParams,
      forceRecalculate: forceFastRecalculate,
      throttleMs: 200,
      leading: true,
      trailing: false,
      withLoading: true,
    }
  );

  const backgroundEstimateOptions = getBackgroundEstimateOptions(
    fastExpressParams && !getIsEmptyBatch(orderParams) ? estimateParams : undefined,
    payAmounts
  );
  const isAsyncEnabled = backgroundEstimateOptions.params !== undefined;
  const { data: asyncExpressParams, promise: asyncExpressPromise } = useThrottledAsync(
    async ({ params: p }) => {
      const request = getExpressParamsRequestFromParams(p);
      const expressParams = estimateBatchExpressParams({
        chainId: p.chainId,
        batchParams: p.orderParams,
        reservedGasPaymentTokenAmount: p.reservedGasPaymentTokenAmount,
        signer: p.signer,
        provider: p.provider,
        globalExpressParams: p.globalExpressParams,
        requireValidations: false,
        estimationMethod: "estimateGas",
        isGmxAccount: p.isGmxAccount,
        subaccount: p.subaccount,
      });

      return expressParams.then((result) => recordExpressParamsRequest(result, request));
    },
    {
      ...backgroundEstimateOptions,
      forceRecalculate,
      throttleMs: 5000,
      leading: true,
      trailing: false,
      withLoading: true,
    }
  );

  const gasPaymentToken = globalExpressParams?.gasPaymentToken;
  const hasGlobalExpressParams = globalExpressParams !== undefined;

  const result = useMemo(() => {
    if (!isAvailable) {
      return {
        expressParams: undefined,
        expressEstimateMethod: undefined,
        fastExpressParams: undefined,
        asyncExpressParams: undefined,
        isLoading: false,
        isMultichainSubmitDisabled: false,
        expressParamsPromise: undefined,
        gasPaymentToken,
      };
    }

    const hasOrderParams = !getIsEmptyBatch(orderParams);

    if (!hasGlobalExpressParams) {
      return {
        expressParams: undefined,
        expressEstimateMethod: undefined,
        fastExpressParams: undefined,
        asyncExpressParams: undefined,
        isLoading: hasOrderParams,
        isMultichainSubmitDisabled: isGmxAccount && hasOrderParams,
        expressParamsPromise: undefined,
        gasPaymentToken,
      };
    }

    const isFastEstimateForBatch =
      forceFastRecalculate || isFastExpressEstimating
        ? fastExpressParams?.isGmxAccount === isGmxAccount
        : getIsExpressParamsForBatch({ expressParams: fastExpressParams, batchExternalCalls, isGmxAccount });
    const matchingFastExpressParams =
      isFastEstimateForBatch && matchesFeeReserve(fastExpressParams, reservedGasPaymentTokenAmount)
        ? fastExpressParams
        : undefined;
    const matchingAsyncExpressParams =
      asyncExpressParams?.isGmxAccount === isGmxAccount &&
      matchesFeeReserve(asyncExpressParams, reservedGasPaymentTokenAmount)
        ? asyncExpressParams
        : undefined;
    const expressParams = isAsyncEnabled
      ? matchingAsyncExpressParams ?? matchingFastExpressParams
      : matchingFastExpressParams;
    const isLoading = hasOrderParams && !matchingFastExpressParams && !fastExpressError;
    const isMultichainSubmitDisabled = isGmxAccount && hasOrderParams && !expressParams;

    const expressParamsPromise = getMatchingExpressParamsPromise({
      reservedGasPaymentTokenAmount,
      fastExpressPromise,
      asyncExpressPromise,
      isAsyncEnabled,
      isGmxAccount,
      batchExternalCalls,
    });

    return {
      expressParams,
      expressEstimateMethod: expressParams?.estimationMethod,
      fastExpressParams: matchingFastExpressParams,
      asyncExpressParams: matchingAsyncExpressParams,
      isLoading,
      isMultichainSubmitDisabled,
      expressParamsPromise,
      gasPaymentToken,
    };
  }, [
    isAvailable,
    hasGlobalExpressParams,
    isAsyncEnabled,
    asyncExpressParams,
    fastExpressParams,
    fastExpressPromise,
    asyncExpressPromise,
    orderParams,
    batchExternalCalls,
    fastExpressError,
    isGmxAccount,
    gasPaymentToken,
    forceFastRecalculate,
    reservedGasPaymentTokenAmount,
    isFastExpressEstimating,
  ]);

  useEffect(() => recordExpressParams(result.expressParams), [recordExpressParams, result.expressParams]);

  useSwitchGasPaymentTokenIfRequiredFromExpressParams({
    // an estimate left from the previous fee token would switch away from the current one
    expressParams:
      result.expressParams?.gasPaymentParams.gasPaymentTokenAddress === feeTokenAddress
        ? result.expressParams
        : undefined,
    payAmounts,
    isGmxAccount,
    canSwitchGasPaymentToken,
  });

  if (showDebugValues && label && result.expressParams) {
    throttleLog(`${label} express params`, {
      expressParams: result.expressParams,
      batchParams: orderParams,
    });
  }

  return result;
}
