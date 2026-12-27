import { plural, t, Trans } from "@lingui/macro";
import mapValues from "lodash/mapValues";
import { useCallback, useMemo } from "react";
import { zeroAddress } from "viem";

import { PendingTransaction, usePendingTxns } from "context/PendingTxnsContext/PendingTxnsContext";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useSubaccountContext } from "context/SubaccountContext/SubaccountContextProvider";
import {
  getPendingOrderKey,
  PendingOrderData,
  PendingPositionUpdate,
  useSyntheticsEvents,
} from "context/SyntheticsEvents";
import {
  selectGasPrice,
  selectOrdersInfoData,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectOrderChangeApplyFee,
  selectOrderChangeConfig,
} from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useTokenPermitsContext } from "context/TokenPermitsContext/TokenPermitsContextProvider";
import {
  TokenBalanceUpdate,
  useTokensBalancesUpdates,
} from "context/TokensBalancesContext/TokensBalancesContextProvider";
import {
  getIsOrderChangeRequestConfirmed,
  getOrderChangeRequestToastOptions,
} from "domain/synthetics/orderChanges/orderChangeRequestToasts";
import { getPositionKey } from "domain/synthetics/positions/utils";
import { getRemainingSubaccountActions, Subaccount } from "domain/synthetics/subaccount";
import { TokenBalanceType } from "domain/tokens";
import { getTokenPermitIssueType, useTokenPermitTxnHandlers } from "domain/tokens/useTokenPermitTxnHandlers";
import { sendAddressablePixelEventForOrder } from "lib/addressablePixel";
import { useChainId } from "lib/chains";
import { parseError } from "lib/errors";
import {
  getIsOutdatedSubaccountApprovalError,
  getIsPossibleExternalSwapError,
  getIsRelayUnavailableError,
  getIsSwapPriceImpactTooLargeError,
} from "lib/errors/customErrors";
import { helperToast } from "lib/helperToast";
import {
  OrderMetricId,
  sendOrderSimulatedMetric,
  sendOrderTxnSubmittedMetric,
  sendTxnErrorMetric,
  sendTxnSentMetric,
} from "lib/metrics";
import { getByKey } from "lib/objects";
import { TradingActionName } from "lib/tradingErrorTracker";
import { TxnEvent, TxnEventName } from "lib/transactions";
import { useBlockNumber } from "lib/useBlockNumber";
import { isIncreaseOrderType, isMarketOrderType, isSwapOrderType, isTriggerDecreaseOrderType } from "sdk/utils/orders";
import { OrderInfo, OrdersInfoData } from "sdk/utils/orders/types";
import {
  BatchOrderTxnParams,
  CancelOrderTxnParams,
  CreateOrderTxnParams,
  DecreasePositionOrderParams,
  getBatchExecutionFeeEstimates,
  getBatchRequiredActions,
  getBatchTotalPayCollateralAmount,
  getExpressBatchOrderParams,
  getIsTwapOrderPayload,
  IncreasePositionOrderParams,
  SwapOrderParams,
  UpdateOrderTxnParams,
} from "sdk/utils/orderTransactions";

import { getInsufficientBalanceToastBanner, getTxnErrorToast } from "components/Errors/errorToasts";

import { getIsDecreaseBatch } from "./getIsDecreaseBatch";
import { getIsSizeIncreaseBatch } from "./getIsSizeIncreaseBatch";
import { BatchOrderTxnCtx, estimateWalletBatchOrderTxnCost } from "./sendBatchOrderTxn";
import { getCanWalletPayClassic } from "../express/feeBalance";
import { getPossiblyInsufficientPayTokens } from "../express/insufficientPayTokens";
import { ExpressTxnParams } from "../express/types";

export type CallbackUiCtx = {
  metricId?: OrderMetricId;
  requestId?: string;
  slippageInputId?: string;
  additionalErrorContent?: React.ReactNode;
  isFundingFeeSettlement?: boolean;
  onInternalSwapFallback?: () => void;
  onExternalSwapFallback?: () => void;
  actionName?: TradingActionName;
  collateralSymbol?: string;
  requestedReceiveTokenAddress?: string;
  canFallBackToClassic?: boolean;
  // the second transaction of a Classic split: the order notification of the first one stays open
  keepOtherToasts?: boolean;
  twapExitCleanup?: PendingOrderData["twapExitCleanup"];
};

export function useOrderTxnCallbacks() {
  const { setPendingTxns } = usePendingTxns();
  const {
    setPendingOrder,
    setPendingTpSlOrderBatches,
    setPendingPosition,
    setPendingOrderUpdate,
    updatePendingExpressTxn,
    setPendingExpressTxn,
    setPendingFundingFeeSettlement,
    orderStatuses,
  } = useSyntheticsEvents();
  const { chainId, srcChainId } = useChainId();
  const { showDebugValues, setIsSettingsVisible } = useSettings();
  const ordersInfoData = useSelector(selectOrdersInfoData);
  const gasPrice = useSelector(selectGasPrice);
  const orderChangeApplyFee = useSelector(selectOrderChangeApplyFee);
  const orderChangeConfig = useSelector(selectOrderChangeConfig);
  const { addOptimisticTokensBalancesUpdates, optimisticTokensBalancesUpdates, websocketTokenBalancesUpdates } =
    useTokensBalancesUpdates();
  const { removeTokenPermits, forgetSentTokenPermits, getTokenPermitsExecutedHandler, handleTokenPermitsError } =
    useTokenPermitTxnHandlers();
  const { classicTokenPermits } = useTokenPermitsContext();
  const { invalidateSubaccountApproval } = useSubaccountContext();
  const tokensData = useSelector(selectTokensData);
  const blockNumber = useBlockNumber(chainId);

  const batchTxnCallback = useCallback(
    (ctx: CallbackUiCtx, e: TxnEvent<BatchOrderTxnCtx>) => {
      if (showDebugValues) {
        // eslint-disable-next-line no-console
        console.log("TXN EVENT", e, ctx);
      }

      const { expressParams, batchParams, batchId } = e.data;
      const isSubaccount = Boolean(expressParams?.subaccount);
      const canSuggestNativeToken = expressParams !== undefined && ctx.canFallBackToClassic !== false;
      const shouldSuggestNativeToken = canSuggestNativeToken && !getCanWalletPayClassic({ expressParams, tokensData });
      const getShouldSuggestNativeToken = async () => {
        if (!canSuggestNativeToken || shouldSuggestNativeToken || expressParams.isGmxAccount) {
          return shouldSuggestNativeToken;
        }

        const classicTxnCost = await estimateWalletBatchOrderTxnCost({
          chainId,
          account: e.data.signer.address,
          batchParams,
          tokenPermits: classicTokenPermits,
          approximateGasLimit: expressParams.gasLimit,
          orderChangeConfig,
        }).catch(() => undefined);

        return !getCanWalletPayClassic({ expressParams: { ...expressParams, classicTxnCost }, tokensData });
      };
      const sentTokenPermits = expressParams?.relayParamsPayload.tokenPermits ?? e.data.walletTokenPermits ?? [];

      const actionsCount = getBatchRequiredActions(batchParams);
      const isDelayedOrderChange = Boolean(batchParams.isDelayedOrderChange);

      let mainActionType: "create" | "update" | "cancel";
      if (batchParams.createOrderParams.length > 0) {
        mainActionType = "create";
      } else if (batchParams.updateOrderParams.length > 0) {
        mainActionType = "update";
      } else if (batchParams.cancelOrderParams.length > 0) {
        mainActionType = "cancel";
      } else {
        return;
      }

      let pendingOrderUpdate: PendingOrderData | undefined = undefined;

      const handleTxnSubmitted = async (transactionHash?: string) => {
        const createdAt = Date.now();

        const pendingOrders = getBatchPendingOrders(e.data.batchParams, ordersInfoData, createdAt).map((order) =>
          order.txnType === "create"
            ? {
                ...order,
                transactionHash,
                twapExitCleanup: ctx.twapExitCleanup,
                ...(ctx.requestedReceiveTokenAddress !== undefined
                  ? { requestedReceiveTokenAddress: ctx.requestedReceiveTokenAddress }
                  : {}),
              }
            : order
        );

        const optimisticBatchPayAmounts = getOptimisticBatchPayAmounts(e.data);

        addOptimisticTokensBalancesUpdates(
          mapValues(
            optimisticBatchPayAmounts,
            (amount): TokenBalanceUpdate => ({
              diff: -amount,
              isPending: true,
              balanceType: expressParams?.isGmxAccount ? TokenBalanceType.GmxAccount : TokenBalanceType.Wallet,
            })
          )
        );

        // a delayed edit keeps the active values until it takes effect
        if (mainActionType === "update" && batchParams.updateOrderParams[0] && !isDelayedOrderChange) {
          const updateOrderParams = batchParams.updateOrderParams[0];
          const order = getByKey(ordersInfoData, updateOrderParams.params.orderKey);
          pendingOrderUpdate = order ? getPendingUpdateOrder(updateOrderParams, order, createdAt) : undefined;
        }

        const pendingPositions = e.data.batchParams.createOrderParams
          .filter(
            (cp): cp is CreateOrderTxnParams<IncreasePositionOrderParams | DecreasePositionOrderParams> =>
              isMarketOrderType(cp.orderPayload.orderType) && !isSwapOrderType(cp.orderPayload.orderType)
          )
          .map((cp) =>
            getPendingPositionFromParams({
              createOrderParams: cp,
              blockNumber: blockNumber ?? 0n,
              timestamp: createdAt,
            })
          );

        if (mainActionType === "create") {
          if (ctx.isFundingFeeSettlement) {
            setPendingFundingFeeSettlement({
              orders: pendingOrders,
              positions: pendingPositions,
            });
          } else {
            if (pendingOrders.length > 0) {
              setPendingOrder(pendingOrders);
            }

            if (pendingPositions.length > 0) {
              setPendingPosition(pendingPositions[0]);
            }
          }
        } else if (!(isDelayedOrderChange && getIsOrderChangeRequestConfirmed(transactionHash))) {
          if (pendingOrderUpdate) {
            setPendingOrderUpdate(pendingOrderUpdate);
          }

          const operationMessage = getOperationMessage(
            mainActionType,
            "submitted",
            actionsCount,
            expressParams?.subaccount,
            setIsSettingsVisible,
            isDelayedOrderChange
          );

          const changedOrderKey =
            batchParams.updateOrderParams[0]?.params.orderKey ?? batchParams.cancelOrderParams[0]?.orderKey;

          helperToast.success(operationMessage, {
            keepOtherToasts: ctx.keepOtherToasts,
            ...(isDelayedOrderChange && changedOrderKey ? getOrderChangeRequestToastOptions(changedOrderKey) : {}),
          });
        }

        const successMessage = getOperationMessage(
          mainActionType,
          "success",
          actionsCount,
          undefined,
          setIsSettingsVisible,
          isDelayedOrderChange
        );

        const errorMessage = getOperationMessage(
          mainActionType,
          "failed",
          actionsCount,
          undefined,
          setIsSettingsVisible,
          isDelayedOrderChange
        );

        if (expressParams) {
          setPendingExpressTxn({
            key: getExpressParamsKey(expressParams),
            subaccountApproval: expressParams.subaccount?.signedApproval,
            tokenPermits: expressParams.relayParamsPayload.tokenPermits,
            payAmounts: optimisticBatchPayAmounts,
            pendingOrdersKeys: pendingOrders.map(getPendingOrderKey),
            pendingPositionsKeys: pendingPositions.map((p) => p.positionKey),
            estimatedExecutionFee: expressParams.executionFeeAmount,
            estimatedExecutionGasLimit: expressParams.executionGasLimit,
            estimatedOrders: getBatchExecutionFeeEstimates(
              getExpressBatchOrderParams(chainId, e.data.batchParams, expressParams.spikeBufferGasPrice)
            ),
            spikeBufferGasPrice: expressParams.spikeBufferGasPrice,
            spikeBufferLimit: expressParams.spikeBufferLimit,
            metricId: ctx.metricId,
            createdAt,
            taskId: undefined,
            isViewed: false,
            successMessage,
            errorMessage,
            isGmxAccount: expressParams.isGmxAccount,
            gasPaymentTokenAddress: expressParams.gasPaymentParams.gasPaymentTokenAddress,
            getShouldSuggestNativeToken,
          });
        }
      };

      switch (e.event) {
        case TxnEventName.Submitted: {
          if (e.data.stalePermits?.length) {
            removeTokenPermits(e.data.stalePermits);
          }

          const orders = batchParams.createOrderParams
            .filter(
              (cp) => isTriggerDecreaseOrderType(cp.orderPayload.orderType) && !getIsTwapOrderPayload(cp.orderPayload)
            )
            .map((cp) => getPendingCreateOrder(cp));

          if (orders.length > 0) {
            setPendingTpSlOrderBatches((batches) => [
              ...batches,
              {
                id: batchId,
                chainId,
                orders,
                existingOrderKeys: [...Object.keys(ordersInfoData ?? {}), ...Object.keys(orderStatuses)],
              },
            ]);
          }

          if (isSubaccount) {
            handleTxnSubmitted();
          }
          return;
        }

        case TxnEventName.Simulated: {
          if (ctx.metricId) {
            sendOrderSimulatedMetric(ctx.metricId);
          }
          return;
        }

        case TxnEventName.Sending: {
          if (ctx.metricId) {
            sendOrderTxnSubmittedMetric(ctx.metricId);
          }

          if (expressParams && !isSubaccount) {
            handleTxnSubmitted();
          }

          return;
        }

        case TxnEventName.Sent: {
          const sentData = e.data;
          setPendingTpSlOrderBatches((batches) =>
            batches.map((batch) =>
              batch.id === batchId
                ? {
                    ...batch,
                    ...(sentData.type === "wallet"
                      ? { transactionHash: sentData.transactionHash }
                      : { relayTaskId: sentData.relayTaskId }),
                  }
                : batch
            )
          );

          if (ctx.metricId) {
            sendTxnSentMetric(ctx.metricId);

            if (mainActionType === "create" && batchParams.createOrderParams.length > 0) {
              const firstOrder = batchParams.createOrderParams[0];
              const orderType = firstOrder.orderPayload.orderType;
              sendAddressablePixelEventForOrder({
                metricId: ctx.metricId,
                orderType,
                chainId,
                srcChainId,
              });
            }
          }

          if (!expressParams) {
            handleTxnSubmitted(sentData.type === "wallet" ? sentData.transactionHash : undefined);
          }

          if (e.data.type === "relay") {
            updatePendingExpressTxn({
              key: expressParams ? getExpressParamsKey(expressParams) : undefined,
              taskId: e.data.relayTaskId,
            });
          } else if (e.data.type === "wallet") {
            const { createOrderParams, updateOrderParams } = e.data.batchParams;
            const estimatedOrders = getBatchExecutionFeeEstimates(e.data.batchParams);
            const editGasLimit = updateOrderParams[0]?.params.executionGasLimit;
            // a delayed edit also pays the apply fee, which the contract leaves out of the execution fee it checks
            const applyGasLimit =
              batchParams.isDelayedOrderChange &&
              orderChangeApplyFee !== undefined &&
              gasPrice !== undefined &&
              gasPrice > 0n
                ? orderChangeApplyFee / gasPrice
                : 0n;
            const editGasEstimate =
              createOrderParams.length === 0 &&
              gasPrice !== undefined &&
              editGasLimit !== undefined &&
              editGasLimit > 0n &&
              updateOrderParams.every(({ params }) => params.executionGasLimit === editGasLimit)
                ? { gasPrice, gasLimit: editGasLimit + applyGasLimit }
                : undefined;

            const pendingTxn: PendingTransaction = {
              hash: e.data.transactionHash,
              chainId,
              onError: () => setPendingTpSlOrderBatches((batches) => batches.filter((batch) => batch.id !== batchId)),
              onNotFound: () =>
                setPendingTpSlOrderBatches((batches) =>
                  batches.map((batch) => (batch.id === batchId ? { ...batch, isNotFound: true } : batch))
                ),
              onReplaced: batchParams.createOrderParams.some((cp) =>
                isTriggerDecreaseOrderType(cp.orderPayload.orderType)
              )
                ? (transactionHash) =>
                    setPendingTpSlOrderBatches((batches) =>
                      batches.map((batch) => (batch.id === batchId ? { ...batch, transactionHash } : batch))
                    )
                : undefined,
              message: getOperationMessage(
                mainActionType,
                "success",
                actionsCount,
                undefined,
                setIsSettingsVisible,
                isDelayedOrderChange
              ),
              metricId: ctx.metricId,
              actionName: ctx.actionName,
              keepOtherToasts: ctx.keepOtherToasts,
              editGasEstimate,
              data: estimatedOrders.length
                ? {
                    estimatedExecutionFee: estimatedOrders.reduce((sum, order) => sum + order.executionFee, 0n),
                    estimatedExecutionGasLimit: estimatedOrders.reduce((sum, order) => sum + order.gasLimit, 0n),
                    estimatedOrders,
                  }
                : undefined,
            };

            if (sentTokenPermits.length > 0) {
              forgetSentTokenPermits(sentTokenPermits);
              pendingTxn.onSuccess = getTokenPermitsExecutedHandler(sentTokenPermits);
            }

            setPendingTxns((txns) => [...txns, pendingTxn]);
          }

          return;
        }

        case TxnEventName.Error: {
          setPendingTpSlOrderBatches((batches) => batches.filter((batch) => batch.id !== batchId));
          const { error } = e.data;
          const errorData = parseError(error);

          if (ctx.metricId) {
            sendTxnErrorMetric(ctx.metricId, error, errorData?.errorContext ?? "unknown");
          }

          const operationMessage = getOperationMessage(
            mainActionType,
            "failed",
            actionsCount,
            expressParams?.subaccount,
            setIsSettingsVisible,
            isDelayedOrderChange
          );

          const sentSubaccountApproval = expressParams?.subaccount?.signedApproval;
          const isOutdatedSubaccountApproval =
            sentSubaccountApproval !== undefined && getIsOutdatedSubaccountApprovalError(error);

          const permitIssueType = getTokenPermitIssueType(error, sentTokenPermits);

          // a failed permit also reverts as ExternalCallFailed, which isn't the swap's fault
          const fallbackToInternalSwap =
            !isOutdatedSubaccountApproval &&
            permitIssueType === undefined &&
            hasExternalSwap(expressParams, batchParams) &&
            getIsPossibleExternalSwapError(error)
              ? ctx.onInternalSwapFallback
              : undefined;

          const fallbackToExternalSwap =
            !isOutdatedSubaccountApproval &&
            !hasExternalSwap(expressParams, batchParams) &&
            getIsSwapPriceImpactTooLargeError(error)
              ? ctx.onExternalSwapFallback
              : undefined;

          const payAmounts = getOptimisticBatchPayAmounts(e.data);

          const expressTxn = expressParams
            ? {
                gasPaymentTokenAddress: expressParams.gasPaymentParams.gasPaymentTokenAddress,
                isGmxAccount: expressParams.isGmxAccount,
                shouldSuggestNativeToken,
                payTokenAddresses: Object.keys(payAmounts),
                possiblyInsufficientTokenAddresses: getPossiblyInsufficientPayTokens({
                  payAmounts,
                  tokensData,
                  optimisticUpdates: optimisticTokensBalancesUpdates,
                  websocketUpdates: websocketTokenBalancesUpdates,
                  balanceType: expressParams.isGmxAccount ? TokenBalanceType.GmxAccount : TokenBalanceType.Wallet,
                }),
              }
            : undefined;

          const showErrorToast = (shouldSuggestNativeTokenWithGas: boolean) => {
            const toastParams = getTxnErrorToast(chainId, errorData, {
              defaultMessage: operationMessage,
              slippageInputId: ctx.slippageInputId,
              isSizeIncrease: getIsSizeIncreaseBatch(batchParams),
              isDecrease: getIsDecreaseBatch(batchParams),
              additionalContent: ctx.additionalErrorContent,
              isInternalSwapFallback: Boolean(fallbackToInternalSwap),
              isExternalSwapFallback: Boolean(fallbackToExternalSwap),
              permitIssueType,
              isOutdatedSubaccountApproval,
              isRelayUnavailable: getIsRelayUnavailableError(error),
              setIsSettingsVisible,
              expressTxn: expressTxn && { ...expressTxn, shouldSuggestNativeToken: shouldSuggestNativeTokenWithGas },
            });

            helperToast.error(toastParams.errorContent, {
              autoClose: toastParams.autoCloseToast,
              keepOtherToasts: ctx.keepOtherToasts,
              tradingErrorInfo: ctx.actionName
                ? {
                    actionName: ctx.actionName,
                    collateral: ctx.collateralSymbol,
                    errorData: errorData,
                    requestId: ctx.requestId,
                  }
                : undefined,
            });
          };

          if (getInsufficientBalanceToastBanner({ chainId, errorData, expressTxn })?.kind === "fee") {
            void getShouldSuggestNativeToken().then(showErrorToast);
          } else {
            showErrorToast(shouldSuggestNativeToken);
          }

          if (fallbackToInternalSwap) {
            fallbackToInternalSwap();
          }

          if (fallbackToExternalSwap) {
            fallbackToExternalSwap();
          }

          handleTokenPermitsError(error, sentTokenPermits);

          if (isOutdatedSubaccountApproval) {
            invalidateSubaccountApproval(sentSubaccountApproval);
          }

          if (expressParams) {
            updatePendingExpressTxn({
              key: getExpressParamsKey(expressParams),
              sendFailed: true,
            });
          }

          if (pendingOrderUpdate) {
            setPendingOrderUpdate(pendingOrderUpdate, "remove");
          }

          return;
        }
      }
    },
    [
      addOptimisticTokensBalancesUpdates,
      optimisticTokensBalancesUpdates,
      websocketTokenBalancesUpdates,
      blockNumber,
      chainId,
      classicTokenPermits,
      srcChainId,
      invalidateSubaccountApproval,
      gasPrice,
      orderChangeApplyFee,
      orderChangeConfig,
      ordersInfoData,
      orderStatuses,
      setPendingTpSlOrderBatches,
      removeTokenPermits,
      forgetSentTokenPermits,
      getTokenPermitsExecutedHandler,
      handleTokenPermitsError,
      setIsSettingsVisible,
      setPendingExpressTxn,
      setPendingFundingFeeSettlement,
      setPendingOrder,
      setPendingOrderUpdate,
      setPendingPosition,
      setPendingTxns,
      showDebugValues,
      tokensData,
      updatePendingExpressTxn,
    ]
  );

  return useMemo(
    () => ({
      orderTxnCallback: batchTxnCallback,
      makeOrderTxnCallback: (ctx: CallbackUiCtx) => (e: TxnEvent<BatchOrderTxnCtx>) => batchTxnCallback(ctx, e),
    }),
    [batchTxnCallback]
  );
}

function getBatchPendingOrders(
  txnParams: BatchOrderTxnParams,
  ordersInfoData: OrdersInfoData | undefined,
  createdAt: number
): PendingOrderData[] {
  const createPendingOrders = txnParams.createOrderParams
    .filter((cp) => !getIsTwapOrderPayload(cp.orderPayload))
    .map((cp) => getPendingCreateOrder(cp, false, createdAt));

  const twapPendingOrders = getPendingCreateTwapOrders(txnParams.createOrderParams, createdAt);

  const updatePendingOrders = txnParams.updateOrderParams
    .map((updateOrderParams) => {
      const order = getByKey(ordersInfoData, updateOrderParams.params.orderKey);
      if (!order) {
        return undefined;
      }

      return getPendingUpdateOrder(updateOrderParams, order, createdAt);
    })
    .filter((o) => o !== undefined);

  const cancelPendingOrders = txnParams.cancelOrderParams
    .map((cancelOrderParams) => {
      const order = getByKey(ordersInfoData, cancelOrderParams.orderKey);
      if (!order) {
        return undefined;
      }

      return getPendingCancelOrder(cancelOrderParams, order, createdAt);
    })
    .filter((o) => o !== undefined);

  return [
    ...twapPendingOrders,
    ...createPendingOrders,
    ...updatePendingOrders,
    ...cancelPendingOrders,
  ] as PendingOrderData[];
}
function getPendingCancelOrder(params: CancelOrderTxnParams, order: OrderInfo, createdAt: number): PendingOrderData {
  return {
    txnType: "cancel",
    account: order.account,
    marketAddress: order.marketAddress,
    initialCollateralTokenAddress: order.initialCollateralTokenAddress,
    initialCollateralDeltaAmount: order.initialCollateralDeltaAmount,
    swapPath: order.swapPath,
    triggerPrice: "triggerPrice" in order ? order.triggerPrice : 0n,
    acceptablePrice: "acceptablePrice" in order ? order.acceptablePrice : 0n,
    autoCancel: "autoCancel" in order ? order.autoCancel : false,
    sizeDeltaUsd: order.sizeDeltaUsd,
    isLong: order.isLong,
    orderType: order.orderType,
    decreasePositionSwapType: order.decreasePositionSwapType,
    shouldUnwrapNativeToken: false,
    externalSwapQuote: undefined,
    orderKey: params.orderKey,
    minOutputAmount: 0n,
    isTwap: order.isTwap,
    createdAt,
  };
}

function getPendingPositionFromParams({
  createOrderParams: createOrderPayload,
  blockNumber,
  timestamp,
}: {
  createOrderParams: CreateOrderTxnParams<IncreasePositionOrderParams | DecreasePositionOrderParams>;
  blockNumber: bigint;
  timestamp: number;
}): PendingPositionUpdate {
  const collateralAddress = createOrderPayload.params.collateralTokenAddress;

  const collateralDeltaAmount = createOrderPayload.params.collateralDeltaAmount;
  const sizeDeltaUsd = createOrderPayload.params.sizeDeltaUsd;
  const sizeDeltaInTokens = createOrderPayload.params.sizeDeltaInTokens;

  const positionKey = getPositionKey(
    createOrderPayload.orderPayload.addresses.receiver ?? zeroAddress,
    createOrderPayload.orderPayload.addresses.market,
    collateralAddress,
    createOrderPayload.orderPayload.isLong
  );

  return {
    isIncrease: isIncreaseOrderType(createOrderPayload.orderPayload.orderType),
    positionKey,
    collateralDeltaAmount,
    sizeDeltaUsd,
    sizeDeltaInTokens,
    updatedAtBlock: blockNumber,
    updatedAt: timestamp,
  };
}

function getPendingUpdateOrder(
  updateOrderParams: UpdateOrderTxnParams,
  order: OrderInfo,
  createdAt: number
): PendingOrderData {
  return {
    txnType: "update",
    account: order.account,
    marketAddress: order.marketAddress,
    initialCollateralTokenAddress: order.initialCollateralTokenAddress,
    initialCollateralDeltaAmount: order.initialCollateralDeltaAmount,
    swapPath: order.swapPath,
    triggerPrice: "triggerPrice" in order ? order.triggerPrice : 0n,
    acceptablePrice: "acceptablePrice" in order ? order.acceptablePrice : 0n,
    autoCancel: "autoCancel" in order ? order.autoCancel : false,
    sizeDeltaUsd: order.sizeDeltaUsd,
    minOutputAmount: order.minOutputAmount,
    isLong: order.isLong,
    orderType: order.orderType,
    decreasePositionSwapType: order.decreasePositionSwapType,
    shouldUnwrapNativeToken: false,
    externalSwapQuote: undefined,
    orderKey: updateOrderParams.params.orderKey,
    isTwap: order.isTwap,
    createdAt,
  };
}

function getOptimisticBatchPayAmounts({
  expressParams,
  batchParams,
}: {
  expressParams: ExpressTxnParams | undefined;
  batchParams: BatchOrderTxnParams;
}) {
  const batchPayAmounts = getBatchTotalPayCollateralAmount(batchParams);

  if (expressParams) {
    const { gasPaymentTokenAddress, gasPaymentTokenAmount } = expressParams.gasPaymentParams;
    if (gasPaymentTokenAddress in batchPayAmounts) {
      batchPayAmounts[gasPaymentTokenAddress] += gasPaymentTokenAmount;
    } else {
      batchPayAmounts[gasPaymentTokenAddress] = gasPaymentTokenAmount;
    }
  }

  return batchPayAmounts;
}

function getPendingCreateOrder(
  createOrderPayload: CreateOrderTxnParams<IncreasePositionOrderParams | DecreasePositionOrderParams | SwapOrderParams>,
  isTwap = false,
  createdAt = Date.now()
): PendingOrderData {
  return {
    account: createOrderPayload.orderPayload.addresses.receiver ?? zeroAddress,
    marketAddress: createOrderPayload.orderPayload.addresses.market,
    initialCollateralTokenAddress: createOrderPayload.orderPayload.addresses.initialCollateralToken,
    initialCollateralDeltaAmount: createOrderPayload.orderPayload.numbers.initialCollateralDeltaAmount,
    swapPath: createOrderPayload.orderPayload.addresses.swapPath,
    sizeDeltaUsd: createOrderPayload.orderPayload.numbers.sizeDeltaUsd,
    minOutputAmount: createOrderPayload.orderPayload.numbers.minOutputAmount,
    expectedOutputAmount:
      "expectedOutputAmount" in createOrderPayload.params &&
      createOrderPayload.params.expectedOutputAmount !== undefined
        ? createOrderPayload.params.expectedOutputAmount
        : 0n,
    triggerPrice: createOrderPayload.orderPayload.numbers.triggerPrice,
    acceptablePrice: createOrderPayload.orderPayload.numbers.acceptablePrice,
    autoCancel: createOrderPayload.orderPayload.autoCancel,
    isLong: createOrderPayload.orderPayload.isLong,
    orderType: createOrderPayload.orderPayload.orderType,
    decreasePositionSwapType: createOrderPayload.orderPayload.decreasePositionSwapType,
    shouldUnwrapNativeToken: createOrderPayload.orderPayload.shouldUnwrapNativeToken,
    externalSwapQuote: createOrderPayload.params.externalSwapQuote,
    txnType: "create",
    isTwap,
    createdAt,
  };
}

function getPendingCreateTwapOrders(
  createOrderPayloads: CreateOrderTxnParams<
    IncreasePositionOrderParams | DecreasePositionOrderParams | SwapOrderParams
  >[],
  createdAt: number
): PendingOrderData[] {
  const ordersByUiFeeReceiver: Record<string, PendingOrderData> = {};

  createOrderPayloads.forEach((cp) => {
    if (!getIsTwapOrderPayload(cp.orderPayload)) {
      return;
    }

    const uiFeeReceiver = cp.orderPayload.addresses.uiFeeReceiver;

    const pendingOrder = getPendingCreateOrder(cp, true, createdAt);

    if (!ordersByUiFeeReceiver[uiFeeReceiver]) {
      ordersByUiFeeReceiver[uiFeeReceiver] = pendingOrder;
    } else {
      const acc = ordersByUiFeeReceiver[uiFeeReceiver];

      acc.sizeDeltaUsd += pendingOrder.sizeDeltaUsd;
      acc.minOutputAmount += pendingOrder.minOutputAmount;
      acc.initialCollateralDeltaAmount += pendingOrder.initialCollateralDeltaAmount;
    }
  });

  return Object.values(ordersByUiFeeReceiver);
}

function getOperationMessage(
  mainActionType: "create" | "update" | "cancel",
  state: "submitted" | "success" | "failed",
  actionsCount: number,
  subaccount: Subaccount | undefined,
  setIsSettingsVisible: (isVisible: boolean) => void,
  isDelayedOrderChange: boolean
) {
  const isLastAction = subaccount && getRemainingSubaccountActions(subaccount) === BigInt(actionsCount);

  const lastActionsMsg = isLastAction ? (
    <Trans>
      Max action count reached.{" "}
      <span onClick={() => setIsSettingsVisible(true)} className="link-underline">
        Click here
      </span>{" "}
      to update
    </Trans>
  ) : undefined;

  const orderText = plural(actionsCount, {
    one: "Order",
    other: "# Orders",
  });

  if (mainActionType === "create") {
    return undefined;
  } else if (isDelayedOrderChange) {
    return getDelayedOrderChangeMessage(mainActionType, state, lastActionsMsg);
  } else if (mainActionType === "update") {
    switch (state) {
      case "submitted": {
        return (
          <div>
            {t`Updating ${orderText}...`}
            {lastActionsMsg && <br />}
            {lastActionsMsg}
          </div>
        );
      }

      case "success": {
        return t`${orderText} updated`;
      }

      case "failed": {
        return t`${orderText} update failed`;
      }

      default: {
        return "";
      }
    }
  } else if (mainActionType === "cancel") {
    switch (state) {
      case "submitted": {
        return (
          <div>
            {t`Cancelling ${orderText}...`}
            {lastActionsMsg && <br />}
            {lastActionsMsg}
          </div>
        );
      }

      case "success": {
        return t`${orderText} cancelled`;
      }

      case "failed": {
        return t`${orderText} cancellation failed`;
      }

      default: {
        return "";
      }
    }
  }
}

// a confirmed request is announced by its event with the time it takes effect, see SyntheticsEventsProvider
function getDelayedOrderChangeMessage(
  mainActionType: "update" | "cancel",
  state: "submitted" | "success" | "failed",
  lastActionsMsg: React.ReactNode
) {
  const isCancel = mainActionType === "cancel";

  switch (state) {
    case "submitted": {
      return (
        <div>
          {isCancel ? t`Requesting cancel...` : t`Requesting edit...`}
          {lastActionsMsg && <br />}
          {lastActionsMsg}
        </div>
      );
    }

    case "failed": {
      return isCancel ? t`Cancel request failed` : t`Edit request failed`;
    }

    default: {
      return undefined;
    }
  }
}

function hasExternalSwap(expressParams: ExpressTxnParams | undefined, batchParams: BatchOrderTxnParams) {
  return (
    expressParams?.relayParamsPayload.externalCalls.externalCallDataList.length ||
    batchParams.createOrderParams.some((cp) => cp.tokenTransfersParams?.externalCalls?.externalCallDataList.length)
  );
}

function getExpressParamsKey(expressParams: ExpressTxnParams) {
  return `${expressParams.gasPaymentParams.gasPaymentTokenAmount}${expressParams.gasLimit}`;
}
