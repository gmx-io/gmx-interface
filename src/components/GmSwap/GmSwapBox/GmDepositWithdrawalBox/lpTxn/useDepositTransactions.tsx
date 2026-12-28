import { t } from "@lingui/macro";
import { useCallback, useMemo } from "react";
import { zeroAddress } from "viem";

import type { SettlementChainId } from "config/chains";
import { getPaxosTransitConfig } from "config/paxosTransit";
import { usePendingTxns } from "context/PendingTxnsContext/PendingTxnsContext";
import {
  selectPoolsDetailsFirstTokenAddress,
  selectPoolsDetailsFlags,
  selectPoolsDetailsGlvInfo,
  selectPoolsDetailsGlvTokenData,
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsIsFirstBuy,
  selectPoolsDetailsIsMarketTokenDeposit,
  selectPoolsDetailsLongTokenAddress,
  selectPoolsDetailsMarketInfo,
  selectPoolsDetailsMarketTokenAddress,
  selectPoolsDetailsMarketTokenData,
  selectPoolsDetailsPaySource,
  selectPoolsDetailsSecondTokenAddress,
  selectPoolsDetailsSelectedMarketAddressForGlv,
  selectPoolsDetailsSelectedMarketInfoForGlv,
  selectPoolsDetailsShortTokenAddress,
} from "context/PoolsDetailsContext/selectors";
import { selectDepositWithdrawalAmounts } from "context/PoolsDetailsContext/selectors/selectDepositWithdrawalAmounts";
import { selectPoolsDetailsParams } from "context/PoolsDetailsContext/selectors/selectPoolsDetailsParams";
import { useSyntheticsEvents } from "context/SyntheticsEvents";
import {
  selectGmxAccountExpressFeeTokenAddress,
  selectSettlementChainExpressFeeTokenAddress,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectBlockTimestampData,
  selectChainId,
  selectSrcChainId,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import {
  TokensBalancesUpdates,
  useTokensBalancesUpdates,
} from "context/TokensBalancesContext/TokensBalancesContextProvider";
import { GlvBuyTask, GmBuyTask } from "domain/multichain/progress/GmOrGlvBuyProgress";
import { toastCustomOrStargateError } from "domain/multichain/toastCustomOrStargateError";
import { TransferRequests } from "domain/multichain/types";
import {
  CreateDepositParams,
  createDepositTxn,
  CreateGlvDepositParams,
  RawCreateDepositParams,
  RawCreateGlvDepositParams,
} from "domain/synthetics/markets";
import { buildDepositTransferRequests } from "domain/synthetics/markets/buildDepositTransferRequests";
import { createGlvDepositTxn } from "domain/synthetics/markets/createGlvDepositTxn";
import { createMultichainDepositTxn } from "domain/synthetics/markets/createMultichainDepositTxn";
import { createMultichainGlvDepositTxn } from "domain/synthetics/markets/createMultichainGlvDepositTxn";
import { createSourceChainDepositTxn } from "domain/synthetics/markets/createSourceChainDepositTxn";
import { createSourceChainGlvDepositTxn } from "domain/synthetics/markets/createSourceChainGlvDepositTxn";
import { getIsLpDepositMinOutputPositive, getLpDepositSlippageAmount } from "domain/synthetics/markets/lpMinOutput";
import { TechnicalGmFees } from "domain/synthetics/markets/technicalFees/technical-fees-types";
import { getTransitRouteProgressForMarket } from "domain/synthetics/paxosTransit/transitRouteProgress";
import { ERC20Address, TokenBalanceType } from "domain/tokens";
import { useWalletTxnTokenPermits } from "domain/tokens/useTokenPermitTxnHandlers";
import { helperToast } from "lib/helperToast";
import {
  initGLVSwapMetricData,
  initGMSwapMetricData,
  makeTxnErrorMetricsHandler,
  makeTxnSentMetricsHandler,
  sendOrderSubmittedMetric,
  sendTxnValidationErrorMetric,
} from "lib/metrics";
import type { WalletCallsBatch } from "lib/transactions/sendWalletCalls";
import { makeUserAnalyticsOrderFailResultHandler, sendUserAnalyticsOrderConfirmClickEvent } from "lib/userAnalytics";
import useWallet from "lib/wallets/useWallet";
import { convertTokenAddress, getWrappedToken } from "sdk/configs/tokens";
import { getGlvToken, getGmToken } from "sdk/utils/tokens";
import type { DepositAmounts } from "sdk/utils/trade/types";

import type { UseLpTransactionProps } from "./useLpTransactions";
import { useMultichainDepositExpressTxnParams } from "./useMultichainDepositExpressTxnParams";
import { useTrackLpRelayResult } from "./useTrackLpRelayResult";

export const useDepositTransactions = ({
  shouldDisableValidation,
  technicalFees,
  onSent,
}: Pick<UseLpTransactionProps, "shouldDisableValidation" | "technicalFees" | "onSent">): {
  onCreateDeposit: (walletCallsBatch?: WalletCallsBatch) => Promise<void>;
  isLoading: boolean;
  error: Error | undefined;
} => {
  const chainId = useSelector(selectChainId);
  const srcChainId = useSelector(selectSrcChainId);
  const { account, signer } = useWallet();
  const { setPendingDeposit, transitRouteProgress, paxosTransitOrder, attachTransitRouteDeposit } =
    useSyntheticsEvents();
  const { addOptimisticTokensBalancesUpdates } = useTokensBalancesUpdates();
  const trackLpRelayResult = useTrackLpRelayResult();
  const { setPendingTxns } = usePendingTxns();
  const walletTxnTokenPermits = useWalletTxnTokenPermits();
  const blockTimestampData = useSelector(selectBlockTimestampData);
  const { isDeposit } = useSelector(selectPoolsDetailsFlags);

  const glvInfo = useSelector(selectPoolsDetailsGlvInfo);
  const glvToken = useSelector(selectPoolsDetailsGlvTokenData);
  const marketInfo = useSelector(selectPoolsDetailsMarketInfo);
  const marketToken = useSelector(selectPoolsDetailsMarketTokenData);
  const firstTokenAddress = useSelector(selectPoolsDetailsFirstTokenAddress);
  const glvOrMarketAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const secondTokenAddress = useSelector(selectPoolsDetailsSecondTokenAddress);
  const longTokenAddress = useSelector(selectPoolsDetailsLongTokenAddress);
  const shortTokenAddress = useSelector(selectPoolsDetailsShortTokenAddress);
  const paySource = useSelector(selectPoolsDetailsPaySource);
  const selectedMarketForGlv = useSelector(selectPoolsDetailsSelectedMarketAddressForGlv);

  const tokensData = useSelector(selectTokensData);
  const amounts = useSelector(selectDepositWithdrawalAmounts);

  const {
    longTokenAmount = 0n,
    shortTokenAmount = 0n,
    glvTokenAmount = 0n,
    glvTokenUsd = 0n,
    marketTokenAmount = 0n,
    marketTokenUsd = 0n,
  } = amounts ?? {};

  const initialShortTokenAmount = (amounts as DepositAmounts | undefined)?.initialShortTokenAmount ?? shortTokenAmount;

  const selectedMarketInfoForGlv = useSelector(selectPoolsDetailsSelectedMarketInfoForGlv);

  const isFirstBuy = useSelector(selectPoolsDetailsIsFirstBuy);

  const isGlv = glvInfo !== undefined && selectedMarketForGlv !== undefined;

  const transferRequests = useDepositTransferRequests({ technicalFees });

  const rawParams = useSelector(selectPoolsDetailsParams);

  const params = useMemo((): CreateDepositParams | CreateGlvDepositParams | undefined => {
    if (!rawParams || !technicalFees || !isDeposit || !technicalFees.isDeposit) {
      return undefined;
    }

    let executionFee: bigint | undefined;
    if (technicalFees.kind === "sourceChain") {
      executionFee = technicalFees.fees.executionFee;
    } else if (technicalFees.kind === "gmxAccount") {
      executionFee = technicalFees.fees.executionFee.feeTokenAmount;
    } else if (technicalFees.kind === "settlementChain") {
      executionFee = technicalFees.fees.feeTokenAmount;
    }

    if (executionFee === undefined) {
      return undefined;
    }

    return {
      ...(rawParams as RawCreateDepositParams),
      executionFee,
    };
  }, [rawParams, technicalFees, isDeposit]);

  const settlementChainGasPaymentTokenAddress = useSelector(selectSettlementChainExpressFeeTokenAddress);
  const gmxAccountGasPaymentTokenAddress = useSelector(selectGmxAccountExpressFeeTokenAddress);
  const gasPaymentTokenAddress =
    paySource === "gmxAccount" ? gmxAccountGasPaymentTokenAddress : settlementChainGasPaymentTokenAddress;
  const gasPaymentTokenAsCollateralAmount = useMemo((): bigint | undefined => {
    if (longTokenAddress !== gasPaymentTokenAddress && shortTokenAddress !== gasPaymentTokenAddress) {
      return undefined;
    }

    // same-collateral markets split the deposit between the long and the short token
    return (
      (longTokenAddress === gasPaymentTokenAddress ? longTokenAmount : 0n) +
      (shortTokenAddress === gasPaymentTokenAddress ? shortTokenAmount : 0n)
    );
  }, [longTokenAddress, shortTokenAddress, longTokenAmount, shortTokenAmount, gasPaymentTokenAddress]);

  const multichainDepositExpressTxnParams = useMultichainDepositExpressTxnParams({
    transferRequests,
    paySource,
    params,
    isGlv,
    isDeposit,
    gasPaymentTokenAsCollateralAmount,
  });

  const usdgAddress = getPaxosTransitConfig(chainId)?.usdgAddress;
  const transitRouteProgressForMarket = getTransitRouteProgressForMarket(transitRouteProgress, {
    account,
    glvOrMarketAddress,
  });
  const isUsdcToUsdg = transitRouteProgressForMarket?.direction === "usdcToUsdg";
  const isConverted = paxosTransitOrder?.status === "PROCESSED";
  const isDepositSent = transitRouteProgressForMarket?.depositTxnHash !== undefined;
  const isPayingUsdg = firstTokenAddress === usdgAddress;
  const transitBuyProgress =
    isUsdcToUsdg && isConverted && !isDepositSent && isPayingUsdg ? transitRouteProgressForMarket : undefined;
  const isBuyTrackedByTransitToast = transitBuyProgress !== undefined && !transitBuyProgress.isDismissed;

  const recordTransitDeposit = useCallback(
    (txnHash: string | undefined) => {
      if (!transitBuyProgress || !txnHash) return;

      attachTransitRouteDeposit(transitBuyProgress.id, txnHash);
    },
    [attachTransitRouteDeposit, transitBuyProgress]
  );

  const getDepositMetricData = useCallback(() => {
    if (isGlv) {
      return initGLVSwapMetricData({
        chainId,
        srcChainId,
        isExpress: paySource === "gmxAccount",
        isExpress1CT: false,
        isCollateralFromMultichain: paySource === "gmxAccount",
        longTokenAddress,
        shortTokenAddress,
        selectedMarketForGlv,
        isDeposit: true,
        executionFeeTokenAmount: params?.executionFee,
        executionFeeTokenDecimals: getWrappedToken(chainId)!.decimals,
        glvAddress: glvInfo!.glvTokenAddress,
        glvToken,
        longTokenAmount,
        shortTokenAmount,
        marketTokenAmount,
        glvTokenAmount,
        marketName: selectedMarketInfoForGlv?.name,
        glvTokenUsd: glvTokenUsd,
        isFirstBuy,
        rawParams,
      });
    }

    return initGMSwapMetricData({
      chainId,
      srcChainId,
      isExpress: paySource === "gmxAccount",
      isExpress1CT: false,
      isCollateralFromMultichain: paySource === "gmxAccount",
      longTokenAddress,
      shortTokenAddress,
      marketToken,
      isDeposit: true,
      executionFeeTokenAmount: params?.executionFee,
      executionFeeTokenDecimals: getWrappedToken(chainId)!.decimals,
      marketInfo,
      longTokenAmount,
      shortTokenAmount,
      marketTokenAmount,
      marketTokenUsd,
      isFirstBuy,
      rawParams,
    });
  }, [
    srcChainId,
    paySource,
    chainId,
    glvInfo,
    glvToken,
    params?.executionFee,
    glvTokenAmount,
    glvTokenUsd,
    isFirstBuy,
    isGlv,
    longTokenAddress,
    longTokenAmount,
    marketInfo,
    marketToken,
    marketTokenAmount,
    marketTokenUsd,
    rawParams,
    selectedMarketForGlv,
    selectedMarketInfoForGlv?.name,
    shortTokenAddress,
    shortTokenAmount,
  ]);

  const { setMultichainTransferProgress } = useSyntheticsEvents();

  const onCreateGmDeposit = useCallback(
    async function onCreateGmDeposit(walletCallsBatch?: WalletCallsBatch): Promise<void> {
      if (!isDeposit) {
        return Promise.reject();
      }

      const metricData = getDepositMetricData();

      sendOrderSubmittedMetric(metricData.metricId);

      if (
        !signer ||
        !rawParams ||
        !("minMarketTokens" in rawParams) ||
        !getIsLpDepositMinOutputPositive({
          params: rawParams,
          gmLegAmount: marketTokenAmount,
          slippage: getLpDepositSlippageAmount(paySource),
        })
      ) {
        helperToast.error(t`Order submission failed`, {
          tradingErrorInfo: {
            actionName: "GM Deposit",
            requestId: metricData.requestId,
          },
        });
        sendTxnValidationErrorMetric(metricData.metricId);
        return Promise.resolve();
      }

      sendUserAnalyticsOrderConfirmClickEvent(chainId, metricData.metricId);

      let promise: Promise<void>;

      if (paySource === "sourceChain") {
        if (!transferRequests) {
          helperToast.error(t`Error submitting order`, {
            tradingErrorInfo: {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
            },
          });
          sendTxnValidationErrorMetric(metricData.metricId);
          return;
        }

        if (longTokenAddress !== shortTokenAddress && longTokenAmount > 0n && shortTokenAmount > 0n) {
          throw new Error("Pay source sourceChain does not support both long and short token deposits");
        }

        if (longTokenAddress === undefined || shortTokenAddress === undefined) {
          throw new Error("Long or short token address is not set");
        }

        let tokenAddress: ERC20Address;
        let tokenAmount: bigint;
        if (longTokenAddress === shortTokenAddress) {
          tokenAddress = longTokenAddress;
          tokenAmount = longTokenAmount + shortTokenAmount;
        } else if (longTokenAmount > 0n) {
          tokenAddress = longTokenAddress;
          tokenAmount = longTokenAmount;
        } else if (shortTokenAmount > 0n) {
          tokenAddress = shortTokenAddress;
          tokenAmount = shortTokenAmount;
        } else {
          throw new Error("No token amount specified for deposit");
        }

        const fees = technicalFees?.kind === "sourceChain" && technicalFees.isDeposit ? technicalFees.fees : undefined;
        if (!fees) {
          throw new Error("Technical fees are not set");
        }

        promise = createSourceChainDepositTxn({
          chainId: chainId as SettlementChainId,
          srcChainId: srcChainId!,
          signer,
          transferRequests,
          params: rawParams as RawCreateDepositParams,
          tokenAddress,
          tokenAmount,
          fees,
        })
          .then((res) => {
            if (res.transactionHash) {
              setMultichainTransferProgress(
                new GmBuyTask({
                  sourceChainId: srcChainId!,
                  initialTxHash: res.transactionHash,
                  token: getGmToken(chainId, (rawParams as RawCreateDepositParams).addresses.market),
                  amount: marketTokenAmount!,
                  settlementChainId: chainId,
                  estimatedFeeUsd: fees.relayFeeUsd,
                })
              );
            }
          })
          .catch((error) => {
            throw toastCustomOrStargateError(chainId, error, {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
              metricId: metricData.metricId,
            });
          });
      } else if (paySource === "gmxAccount") {
        const expressTxnParams = multichainDepositExpressTxnParams.data;
        if (!transferRequests || !expressTxnParams) {
          helperToast.error(t`Error submitting order`, {
            tradingErrorInfo: {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
            },
          });
          sendTxnValidationErrorMetric(metricData.metricId);
          return;
        }

        promise = createMultichainDepositTxn({
          chainId,
          srcChainId,
          signer,
          transferRequests,
          expressTxnParams,
          params: params as CreateDepositParams,
        })
          .then((result) => {
            if (result?.taskId) {
              const balanceUpdates: TokensBalancesUpdates = {};
              transferRequests.tokens.forEach((token, i) => {
                const amount = transferRequests.amounts[i];

                balanceUpdates[token] = {
                  balanceType: TokenBalanceType.GmxAccount,
                  diff: -amount,
                  isPending: true,
                };
              });
              addOptimisticTokensBalancesUpdates(balanceUpdates);

              const relayResult = trackLpRelayResult({
                chainId,
                txn: result,
                transferRequests,
                isDeposit: true,
                metricId: metricData.metricId,
                requestId: metricData.requestId,
              });

              const depositParams = params as CreateDepositParams;
              setPendingDeposit(
                {
                  account: depositParams.addresses.receiver,
                  marketAddress: depositParams.addresses.market,
                  initialLongTokenAddress: depositParams.addresses.initialLongToken,
                  initialShortTokenAddress: depositParams.addresses.initialShortToken,
                  longTokenSwapPath: depositParams.addresses.longTokenSwapPath,
                  shortTokenSwapPath: depositParams.addresses.shortTokenSwapPath,
                  initialLongTokenAmount: longTokenAmount ?? 0n,
                  initialShortTokenAmount: shortTokenAmount ?? 0n,
                  minMarketTokens: depositParams.minMarketTokens,
                  shouldUnwrapNativeToken: depositParams.shouldUnwrapNativeToken,
                  isGlvDeposit: false,
                },
                relayResult
              );
            }
          })
          .catch((error) => {
            toastCustomOrStargateError(chainId, error, {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
              metricId: metricData.metricId,
            });

            throw error;
          });
      } else if (paySource === "settlementChain") {
        const fees = technicalFees?.kind === "settlementChain" ? technicalFees.fees : undefined;
        if (!fees || !tokensData) {
          helperToast.error(t`Error submitting order`, {
            tradingErrorInfo: {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
            },
          });
          sendTxnValidationErrorMetric(metricData.metricId);
          return;
        }

        promise = createDepositTxn({
          chainId,
          signer,
          blockTimestampData,
          longTokenAmount: longTokenAmount ?? 0n,
          shortTokenAmount: initialShortTokenAmount,
          executionFee: fees.feeTokenAmount,
          executionGasLimit: fees.gasLimit,
          skipSimulation: shouldDisableValidation,
          tokensData,
          metricId: metricData.metricId,
          params: params as CreateDepositParams,
          setPendingTxns,
          setPendingDeposit: isBuyTrackedByTransitToast ? undefined : setPendingDeposit,
          walletTxnTokenPermits,
          walletCallsBatch,
        }).then(({ transactionHash }) => recordTransitDeposit(transactionHash));
      } else {
        throw new Error(`Invalid pay source: ${paySource}`);
      }

      return await promise
        .then(makeTxnSentMetricsHandler(metricData.metricId))
        .then(onSent)
        .catch(makeTxnErrorMetricsHandler(metricData.metricId))
        .catch(makeUserAnalyticsOrderFailResultHandler(chainId, metricData.metricId));
    },
    [
      isDeposit,
      getDepositMetricData,
      walletTxnTokenPermits,
      tokensData,
      signer,
      rawParams,
      transferRequests,
      chainId,
      paySource,
      initialShortTokenAmount,
      longTokenAmount,
      shortTokenAmount,
      technicalFees,
      longTokenAddress,
      shortTokenAddress,
      srcChainId,
      setMultichainTransferProgress,
      marketTokenAmount,
      multichainDepositExpressTxnParams.data,
      params,
      addOptimisticTokensBalancesUpdates,
      trackLpRelayResult,
      setPendingDeposit,
      isBuyTrackedByTransitToast,
      recordTransitDeposit,
      blockTimestampData,
      shouldDisableValidation,
      setPendingTxns,
      onSent,
    ]
  );

  const onCreateGlvDeposit = useCallback(
    async function onCreateGlvDeposit(walletCallsBatch?: WalletCallsBatch): Promise<void> {
      if (!isDeposit) {
        return Promise.reject();
      }

      const metricData = getDepositMetricData();

      sendOrderSubmittedMetric(metricData.metricId);

      if (
        !signer ||
        !rawParams ||
        !("minGlvTokens" in rawParams) ||
        !getIsLpDepositMinOutputPositive({
          params: rawParams,
          gmLegAmount: marketTokenAmount,
          slippage: getLpDepositSlippageAmount(paySource),
        })
      ) {
        helperToast.error(t`Order submission failed`, {
          tradingErrorInfo: {
            actionName: "GM Deposit",
            requestId: metricData.requestId,
          },
        });
        sendTxnValidationErrorMetric(metricData.metricId);
        return Promise.resolve();
      }

      sendUserAnalyticsOrderConfirmClickEvent(chainId, metricData.metricId);

      let promise: Promise<void>;
      if (paySource === "sourceChain") {
        if (!transferRequests || !technicalFees) {
          helperToast.error(t`Error submitting order`, {
            tradingErrorInfo: {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
            },
          });
          sendTxnValidationErrorMetric(metricData.metricId);
          return;
        }

        if (longTokenAddress !== shortTokenAddress && longTokenAmount > 0n && shortTokenAmount > 0n) {
          throw new Error("Pay source sourceChain does not support both long and short token deposits");
        }

        const fees = technicalFees.kind === "sourceChain" && technicalFees.isDeposit ? technicalFees.fees : undefined;
        if (!fees) {
          throw new Error("Technical fees are not set");
        }

        if (!longTokenAddress || !shortTokenAddress) {
          throw new Error("Long or short token address is not set");
        }

        let tokenAddress: string;
        let tokenAmount: bigint;
        if ((rawParams as RawCreateGlvDepositParams).isMarketTokenDeposit) {
          tokenAddress = (rawParams as RawCreateGlvDepositParams).addresses.market;
          tokenAmount = marketTokenAmount;
        } else if (longTokenAddress === shortTokenAddress) {
          tokenAddress = longTokenAddress;
          tokenAmount = longTokenAmount + shortTokenAmount;
        } else if (longTokenAmount > 0n) {
          tokenAddress = longTokenAddress;
          tokenAmount = longTokenAmount;
        } else if (shortTokenAmount > 0n) {
          tokenAddress = shortTokenAddress;
          tokenAmount = shortTokenAmount;
        } else {
          throw new Error("No token amount specified for deposit");
        }

        promise = createSourceChainGlvDepositTxn({
          chainId: chainId as SettlementChainId,
          srcChainId: srcChainId!,
          signer,
          transferRequests,
          params: rawParams as RawCreateGlvDepositParams,
          tokenAddress,
          tokenAmount,
          fees,
        })
          .then((res) => {
            if (res.transactionHash) {
              setMultichainTransferProgress(
                new GlvBuyTask({
                  sourceChainId: srcChainId!,
                  initialTxHash: res.transactionHash,
                  token: getGlvToken(chainId, (rawParams as RawCreateGlvDepositParams).addresses.glv),
                  amount: glvTokenAmount!,
                  settlementChainId: chainId,
                  estimatedFeeUsd: fees.relayFeeUsd,
                })
              );
            }
          })
          .catch((error) => {
            throw toastCustomOrStargateError(chainId, error, {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
              metricId: metricData.metricId,
            });
          });
      } else if (paySource === "gmxAccount") {
        const expressTxnParams = multichainDepositExpressTxnParams.data;

        if (!transferRequests || !expressTxnParams) {
          helperToast.error(t`Error submitting order`, {
            tradingErrorInfo: {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
            },
          });
          sendTxnValidationErrorMetric(metricData.metricId);
          return;
        }

        promise = createMultichainGlvDepositTxn({
          chainId,
          srcChainId,
          signer,
          transferRequests,
          expressTxnParams,
          params: params as CreateGlvDepositParams,
        })
          .then((result) => {
            if (result?.taskId) {
              const balanceUpdates: TokensBalancesUpdates = {};
              transferRequests.tokens.forEach((token, i) => {
                const amount = transferRequests.amounts[i];

                balanceUpdates[token] = {
                  balanceType: TokenBalanceType.GmxAccount,
                  diff: -amount,
                  isPending: true,
                };
              });
              addOptimisticTokensBalancesUpdates(balanceUpdates);

              const relayResult = trackLpRelayResult({
                chainId,
                txn: result,
                transferRequests,
                isDeposit: true,
                metricId: metricData.metricId,
                requestId: metricData.requestId,
              });

              const glvDepositParams = params as CreateGlvDepositParams;
              setPendingDeposit(
                {
                  account: glvDepositParams.addresses.receiver,
                  marketAddress: glvDepositParams.addresses.market,
                  glvAddress: glvDepositParams.addresses.glv,
                  initialLongTokenAddress: glvDepositParams.addresses.initialLongToken,
                  initialShortTokenAddress: glvDepositParams.addresses.initialShortToken,
                  longTokenSwapPath: glvDepositParams.addresses.longTokenSwapPath,
                  shortTokenSwapPath: glvDepositParams.addresses.shortTokenSwapPath,
                  initialLongTokenAmount: longTokenAmount ?? 0n,
                  initialShortTokenAmount: shortTokenAmount ?? 0n,
                  initialMarketTokenAmount: glvDepositParams.isMarketTokenDeposit ? marketTokenAmount ?? 0n : 0n,
                  minMarketTokens: glvDepositParams.minGlvTokens,
                  shouldUnwrapNativeToken: glvDepositParams.shouldUnwrapNativeToken,
                  isGlvDeposit: true,
                  isMarketDeposit: glvDepositParams.isMarketTokenDeposit,
                  marketTokenAmount: glvDepositParams.isMarketTokenDeposit ? marketTokenAmount : undefined,
                },
                relayResult
              );
            }
          })
          .catch((error) => {
            toastCustomOrStargateError(chainId, error, {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
              metricId: metricData.metricId,
            });

            throw error;
          });
      } else if (paySource === "settlementChain") {
        if (!tokensData || !glvToken) {
          helperToast.error(t`Error submitting order`, {
            tradingErrorInfo: {
              actionName: "GM Deposit",
              requestId: metricData.requestId,
            },
          });
          sendTxnValidationErrorMetric(metricData.metricId);
          return;
        }

        const someInputTokenIsNative = firstTokenAddress === zeroAddress || secondTokenAddress === zeroAddress;

        const maybeNativeLongTokenAddress =
          someInputTokenIsNative && getWrappedToken(chainId).address === longTokenAddress
            ? zeroAddress
            : longTokenAddress;

        const maybeNativeShortTokenAddress =
          someInputTokenIsNative && getWrappedToken(chainId).address === shortTokenAddress
            ? zeroAddress
            : shortTokenAddress;

        const fees = technicalFees?.kind === "settlementChain" ? technicalFees.fees : undefined;
        if (!fees) {
          throw new Error("Technical fees are not set");
        }

        promise = createGlvDepositTxn({
          chainId,
          signer,
          params: params as CreateGlvDepositParams,
          longTokenAddress: maybeNativeLongTokenAddress!,
          shortTokenAddress: maybeNativeShortTokenAddress!,
          longTokenAmount: longTokenAmount ?? 0n,
          shortTokenAmount: initialShortTokenAmount,
          marketTokenAmount: marketTokenAmount ?? 0n,
          executionFee: fees.feeTokenAmount,
          executionGasLimit: fees.gasLimit,
          skipSimulation: shouldDisableValidation,
          tokensData,
          glvToken,
          blockTimestampData,
          setPendingTxns,
          setPendingDeposit: isBuyTrackedByTransitToast ? undefined : setPendingDeposit,
          walletTxnTokenPermits,
          walletCallsBatch,
        }).then(({ transactionHash }) => recordTransitDeposit(transactionHash));
      } else {
        throw new Error(`Invalid pay source: ${paySource}`);
      }

      return await promise
        .then(makeTxnSentMetricsHandler(metricData.metricId))
        .then(onSent)
        .catch(makeTxnErrorMetricsHandler(metricData.metricId))
        .catch(makeUserAnalyticsOrderFailResultHandler(chainId, metricData.metricId));
    },
    [
      isDeposit,
      getDepositMetricData,
      walletTxnTokenPermits,
      glvToken,
      tokensData,
      signer,
      rawParams,
      transferRequests,
      chainId,
      paySource,
      initialShortTokenAmount,
      longTokenAmount,
      shortTokenAmount,
      technicalFees,
      longTokenAddress,
      shortTokenAddress,
      srcChainId,
      marketTokenAmount,
      setMultichainTransferProgress,
      glvTokenAmount,
      multichainDepositExpressTxnParams.data,
      params,
      addOptimisticTokensBalancesUpdates,
      trackLpRelayResult,
      setPendingDeposit,
      isBuyTrackedByTransitToast,
      recordTransitDeposit,
      firstTokenAddress,
      secondTokenAddress,
      shouldDisableValidation,
      blockTimestampData,
      setPendingTxns,
      onSent,
    ]
  );

  const onCreateDeposit = isGlv ? onCreateGlvDeposit : onCreateGmDeposit;

  return {
    onCreateDeposit,
    isLoading:
      paySource === "gmxAccount" && !multichainDepositExpressTxnParams.error && !multichainDepositExpressTxnParams.data,
    error: paySource === "gmxAccount" ? multichainDepositExpressTxnParams.error : undefined,
  };
};

function useDepositTransferRequests({
  technicalFees,
}: {
  technicalFees: TechnicalGmFees | undefined;
}): TransferRequests | undefined {
  const chainId = useSelector(selectChainId);
  const { isDeposit } = useSelector(selectPoolsDetailsFlags);
  const glvInfo = useSelector(selectPoolsDetailsGlvInfo);
  const selectedMarketForGlv = useSelector(selectPoolsDetailsSelectedMarketAddressForGlv);
  const marketInfo = useSelector(selectPoolsDetailsMarketInfo);
  const paySource = useSelector(selectPoolsDetailsPaySource);
  const isMarketTokenDeposit = useSelector(selectPoolsDetailsIsMarketTokenDeposit);
  const marketTokenAddress = useSelector(selectPoolsDetailsMarketTokenAddress);
  const longTokenAddress = useSelector(selectPoolsDetailsLongTokenAddress);
  const shortTokenAddress = useSelector(selectPoolsDetailsShortTokenAddress);
  const amounts = useSelector(selectDepositWithdrawalAmounts);

  const { longTokenAmount = 0n, shortTokenAmount = 0n, marketTokenAmount = 0n } = amounts ?? {};

  const isGlv = glvInfo !== undefined && selectedMarketForGlv !== undefined;

  const initialLongTokenAddress = longTokenAddress
    ? convertTokenAddress(chainId, longTokenAddress, "wrapped")
    : undefined;
  const initialShortTokenAddress =
    shortTokenAddress && initialLongTokenAddress
      ? convertTokenAddress(
          chainId,
          marketInfo?.isSameCollaterals ? initialLongTokenAddress : shortTokenAddress,
          "wrapped"
        )
      : undefined;

  return useMemo((): TransferRequests | undefined => {
    return buildDepositTransferRequests({
      isDeposit,
      isGlv,
      chainId,
      paySource,
      isMarketTokenDeposit,
      marketTokenAddress,
      marketTokenAmount,
      longTokenAmount,
      shortTokenAmount,
      initialLongTokenAddress,
      initialShortTokenAddress,
      technicalFees,
    });
  }, [
    isDeposit,
    isGlv,
    chainId,
    paySource,
    initialLongTokenAddress,
    longTokenAmount,
    initialShortTokenAddress,
    shortTokenAmount,
    isMarketTokenDeposit,
    technicalFees,
    marketTokenAddress,
    marketTokenAmount,
  ]);
}
