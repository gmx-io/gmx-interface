import { Trans, msg, t } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { ReactNode, useCallback, useMemo } from "react";
import { zeroAddress } from "viem";

import { AVALANCHE, isSolanaNetwork, SettlementChainId } from "config/chains";
import { getNetworkFeatures } from "config/features";
import { JUMPER_BRIDGE_URL } from "config/links";
import { MULTI_CHAIN_DEPOSIT_TRADE_TOKENS } from "config/multichain";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import {
  useGmxAccountDepositViewTokenAddress,
  useGmxAccountDepositViewTokenInputValue,
  useGmxAccountModalOpen,
} from "context/GmxAccountContext/hooks";
import { usePendingTxns } from "context/PendingTxnsContext/PendingTxnsContext";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  usePositionsConstants,
  useUiFeeFactor,
  useUserReferralInfo,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import { selectTradeboxClosedMarketOrderState } from "context/SyntheticsStateContext/selectors/closedMarketsSelectors";
import {
  selectGmxAccountGasPaymentToken,
  selectIsExpressTransactionAvailable,
  selectSettlementChainGasPaymentToken,
  selectUnavailableGasPaymentTokenAddresses,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectChainId,
  selectGasPaymentTokenAllowance,
  selectMarketsInfoData,
  selectProDiscountFactor,
  selectFeeDiscountFactor,
  selectSrcChainId,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectSavedAcceptablePriceImpactBuffer } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import {
  selectExternalSwapBlockReason,
  selectExternalSwapDesirability,
  selectExternalSwapQuote,
  selectIsExternalSwapDisabledByExpressSchema,
  selectIsOneClickActiveByUser,
  selectIsWaitingForExternalSwapQuote,
  selectTradeboxFindSwapPath,
  selectTradeboxFromToken,
  selectTradeboxSelectSwapToToken,
  selectTradeboxFromTokenAmount,
  selectTradeboxIsFromTokenGmxAccount,
  selectTradeboxMaxAllowedLeverage,
  selectTradeboxPayAmount,
  selectTradeboxExistingPositionForPreview,
  selectTradeboxState,
  selectTradeboxToToken,
  selectTradeboxToTokenAmount,
  selectTradeboxTradeFlags,
  selectTradeboxTradeMode,
  selectTradeboxTriggerPrice,
  selectTradeboxTwapIncreaseSequenceParams,
  selectTradeboxDecreasePositionAmounts,
  selectTradeboxHasExistingPosition,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxTradeTypeError } from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxTradeErrors";
import {
  selectDisabledSwapMarkets,
  selectExternalSwapQuoteParams,
} from "context/SyntheticsStateContext/selectors/tradeSelectors";
import { selectTradeboxDraftError } from "context/SyntheticsStateContext/selectors/transactionsSelectors/tradeBoxOrdersSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useTokenPermitsContext } from "context/TokenPermitsContext/TokenPermitsContextProvider";
import { ExpressTxnParams } from "domain/synthetics/express";
import { getIsFeeInPayToken } from "domain/synthetics/express/gasPaymentTokenFallback";
import { findNextGasPaymentToken } from "domain/synthetics/express/useSwitchGasPaymentTokenIfRequired";
import {
  getExpressTokenPermitBlockReason,
  getGasPaymentTokenToApprove,
  getIsWalletClassicFallback,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { getExternalAggregatorSwapUrl } from "domain/synthetics/externalSwaps/utils";
import { OrderTxnOrigin, type OrderTxnTarget } from "domain/synthetics/orders/orderBatch";
import { getOrderTxnButtonOverride, type OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { substractMaxLeverageSlippage } from "domain/synthetics/positions/utils";
import {
  findMaxLeverageIncrease,
  type MaxLeverageIncreaseParams,
} from "domain/synthetics/trade/utils/maxLeverageSearch";
import {
  getApprovalGasError,
  getCommonError,
  getExpressError,
  getNativeGasError,
  takeValidationResult,
  ValidationBannerErrorName,
  ValidationButtonTooltipName,
  ValidationResult,
} from "domain/synthetics/trade/utils/validation";
import {
  getApproveButtonText,
  getGasPaymentTokenApprovalTooltip,
  getIsGasPaymentTokenApproval,
} from "domain/tokens/gasPaymentTokenApproval";
import { useTokenApproval } from "domain/tokens/useTokenApproval";
import { getIsTpSlCostUnpayable } from "domain/tpsl/utils";
import { useChainId } from "lib/chains";
import { useLocalizedMap } from "lib/i18n";
import { adjustForDecimals, formatAmountFree } from "lib/numbers";
import { EMPTY_ARRAY, EMPTY_OBJECT, getByKey } from "lib/objects";
import { useHasOutdatedUi } from "lib/useHasOutdatedUi";
import { sendUserAnalyticsConnectWalletClickEvent, userAnalytics } from "lib/userAnalytics";
import type { TokenApproveClickEvent, TokenApproveResultEvent } from "lib/userAnalytics/types";
import { useHasAlternateGasFees } from "lib/wallets/useHasAlternateGasFees";
import { getContract } from "sdk/configs/contracts";
import { getToken, getTokenBySymbol, getWrappedToken } from "sdk/configs/tokens";
import { ExecutionFee } from "sdk/utils/fees/types";
import { BatchOrderTxnParams } from "sdk/utils/orderTransactions";
import { getIsUnwrap, getIsWrap } from "sdk/utils/tokens";
import { TokenData } from "sdk/utils/tokens/types";
import { getLimitOrderTypeByTradeMode, TradeMode, TradeType } from "sdk/utils/trade";
import { mustNeverExist } from "sdk/utils/types";

import { ValidationBannerErrorContent } from "components/Errors/gasErrors";
import ExternalLink from "components/ExternalLink/ExternalLink";
import {
  TooltipAction,
  TooltipContent,
  TooltipLink,
  TooltipReadMore,
  TooltipText,
} from "components/Tooltip/TooltipBlocks";

import SpinnerIcon from "img/ic_spinner.svg?react";

import { tradeModeLabels, tradeTypeLabels } from "../tradeboxConstants";
import type { TradeboxWalletState } from "../TradeboxWalletReadiness";
import { getTradeboxOrderError } from "./getTradeboxOrderError";
import type { TradeboxSidecars } from "./useTradeboxSidecars";
import { useTradeboxTransactions } from "./useTradeboxTransactions";

interface TradeboxButtonStateOptions {
  account?: string;
  sender: OrderTxnSender;
  wallet: TradeboxWalletState;
  sidecars: TradeboxSidecars;
  target: OrderTxnTarget;
  isCurrentTarget: () => boolean;
  onChecked: () => void;
  setToTokenInputValue: (value: string, shouldResetPriceImpactWarning: boolean) => void;
  canSwitchGasPaymentToken: boolean;
}

type TradeboxButtonState = {
  text: ReactNode;
  tooltipContent: ReactNode | null;
  bannerErrorContent: ReactNode | null;
  disabled: boolean;
  /** Resolves to true once a trade is sent, false for steps like connect, deposit or approve */
  onSubmit: () => Promise<boolean>;
  slippageInputId: string;
  expressParams?: ExpressTxnParams;
  isExpressLoading: boolean;
  approvalTokenAddress: string | undefined;
  isApproving: boolean;
  isAllowanceLoaded: boolean;
  batchParams?: BatchOrderTxnParams;
  totalExecutionFee?: ExecutionFee;
  expressGasPaymentToken?: TokenData;
  isFeeInPayToken: boolean;
  canFallBackToClassic: boolean;
};

export function useTradeboxButtonState({
  account,
  sender,
  wallet: { shouldShowDepositButton, isWalletInitializing, multipleWalletExtensionsChainError, multichainTokens },
  sidecars,
  target,
  isCurrentTarget,
  onChecked,
  setToTokenInputValue,
  canSwitchGasPaymentToken,
}: TradeboxButtonStateOptions): TradeboxButtonState {
  const { networkId } = useChainId();
  const { tokenApprovals, express, networkFeeEstimate, tpSlWithLimitIncrease } = getNetworkFeatures(networkId);
  const chainId = useSelector(selectChainId);
  const { isClassicEnabled: isClassicTokenPermitsEnabled } = useTokenPermitsContext();
  const isExpressTransactionAvailable = useSelector(selectIsExpressTransactionAvailable);
  const srcChainId = useSelector(selectSrcChainId);

  const tradeFlags = useSelector(selectTradeboxTradeFlags);
  const { isSwap, isIncrease } = tradeFlags;
  const waitingForQuote = useSelector(selectIsWaitingForExternalSwapQuote);
  const isWaitingForExternalSwapQuote = waitingForQuote;
  const sidecarEntries = sidecars.entries;
  const isTpSlEnabled = sidecars.isEnabled && (!tradeFlags.isLimit || tpSlWithLimitIncrease);
  const hasOutdatedUi = useHasOutdatedUi();
  const localizedTradeTypeLabels = useLocalizedMap(tradeTypeLabels);
  const localizedTradeModeLabels = useLocalizedMap(tradeModeLabels);
  const tradeMode = useSelector(selectTradeboxTradeMode);
  const { stage, collateralToken, marketInfo, tradeType } = useSelector(selectTradeboxState);
  const { isLeverageSliderEnabled, setGasPaymentTokenAddress } = useSettings();
  const primaryDraftError = useSelector(selectTradeboxDraftError);
  const [, setGmxAccountDepositViewTokenAddress] = useGmxAccountDepositViewTokenAddress();
  const [, setGmxAccountDepositViewTokenInputValue] = useGmxAccountDepositViewTokenInputValue();
  const [, setGmxAccountModalOpen] = useGmxAccountModalOpen();

  const fromToken = useSelector(selectTradeboxFromToken);
  const toToken = useSelector(selectTradeboxToToken);
  const settlementChainGasPaymentToken = useSelector(selectSettlementChainGasPaymentToken);
  const gmxAccountGasPaymentToken = useSelector(selectGmxAccountGasPaymentToken);
  const tokensData = useSelector(selectTokensData);
  const payAmount = useSelector(selectTradeboxPayAmount);
  const isFromTokenGmxAccount = useSelector(selectTradeboxIsFromTokenGmxAccount);
  const gasPaymentToken = isFromTokenGmxAccount ? gmxAccountGasPaymentToken : settlementChainGasPaymentToken;
  const hasExistingPosition = useSelector(selectTradeboxHasExistingPosition);
  const decreaseAmounts = useSelector(selectTradeboxDecreasePositionAmounts);
  const isBlockedByClosedMarket = useSelector(selectTradeboxClosedMarketOrderState) === "blocked";

  const { setPendingTxns } = usePendingTxns();
  const { openConnectModal } = useConnectModal();

  const {
    onSubmitTrade,
    orderBatch,
    slippageInputId,
    expressParams,
    batchParams,
    isExpressLoading,
    isExternalSwapExpressRequired,
    isMultichainSubmitDisabled,
    totalExecutionFee,
    gasPaymentToken: expressGasPaymentToken,
  } = useTradeboxTransactions({
    sender,
    sidecars,
    isCurrentTarget,
    setPendingTxns,
    canSwitchGasPaymentToken,
  });
  const buttonOverride = useMemo(
    () =>
      getOrderTxnButtonOverride({
        sender,
        origin: OrderTxnOrigin.Tradebox,
        target,
        isCurrentTarget,
        isSubmitting: stage === "processing",
        onChecked,
      }),
    [sender, target, isCurrentTarget, stage, onChecked]
  );
  // The missing Solana provider and a restoring session are not disconnected-wallet prompts.
  const walletUnavailableText = !sender.isWalletReady ? sender.blockingError.buttonErrorMessage : undefined;
  const batchError = useMemo(
    () =>
      sender.getOrderBatchError({ orderBatch, isGmxAccount: isFromTokenGmxAccount, requiresSettledTradeData: true }),
    [sender, orderBatch, isFromTokenGmxAccount]
  );

  const approvalTokens = useMemo(() => {
    if (!tokenApprovals) return EMPTY_ARRAY;

    const list: { tokenAddress: string; amount: bigint | undefined }[] = [];

    if (fromToken && payAmount !== undefined) {
      list.push({ tokenAddress: fromToken.address, amount: payAmount });
    }

    const gasPaymentTokenToApprove = getGasPaymentTokenToApprove(expressParams);
    if (gasPaymentTokenToApprove) {
      list.push(gasPaymentTokenToApprove);
    }

    return list;
  }, [tokenApprovals, fromToken, payAmount, expressParams]);

  const permitBlockReason = getExpressTokenPermitBlockReason(expressParams);

  const {
    tokensToApprove,
    isAllowanceLoaded: isAllowanceLoadedRaw,
    isAllowanceLoading,
    isApproving: approvingToken,
    handleApprove,
    getIsPermitApproval,
    approvalBatch,
  } = useTokenApproval({
    chainId: tokenApprovals ? chainId : undefined,
    spenderAddress: tokenApprovals ? getContract(chainId, "SyntheticsRouter") : undefined,
    tokens: approvalTokens,
    allowPermit: tokenApprovals && (permitBlockReason === undefined || isClassicTokenPermitsEnabled),
    // a relayed order can't share the wallet's confirmation, so only Classic orders batch the approvals
    allowBatch: tokenApprovals && !isExpressTransactionAvailable,
    skip: !tokenApprovals || isFromTokenGmxAccount,
    metric: {
      flow: "trade",
      isExpress: Boolean(expressParams),
      isExpress1CT: Boolean(expressParams?.subaccount),
      gasPaymentTokenAddress: expressParams?.gasPaymentParams?.gasPaymentTokenAddress,
      payTokenAddress: fromToken?.address,
      permitBlockReason,
    },
  });

  const isDataReady = Boolean(fromToken && payAmount !== undefined);
  const isApproving = tokenApprovals && approvingToken;
  const isAllowanceLoaded = !tokenApprovals || (isDataReady && isAllowanceLoadedRaw);
  const isApprovalRequired =
    tokenApprovals &&
    !isFromTokenGmxAccount &&
    isAllowanceLoaded &&
    tokensToApprove.length > 0 &&
    approvalBatch === undefined;
  // until allowances are known an order could be sent without the approval it needs
  const isAllowancePending = tokenApprovals && isDataReady && isAllowanceLoading && !isApproving;

  const pendingApprovalTokenAddress = isApprovalRequired && !isApproving ? tokensToApprove[0] : undefined;
  const isPendingGasPaymentTokenApproval =
    pendingApprovalTokenAddress !== undefined &&
    getIsGasPaymentTokenApproval({
      tokenAddress: pendingApprovalTokenAddress,
      gasPaymentTokenAddress: expressParams?.gasPaymentParams?.gasPaymentTokenAddress,
      payTokenAddress: fromToken?.address,
    });

  const tradeError = useSelector(selectTradeboxTradeTypeError);

  const isMaxLeverageActionOffered =
    tradeError.buttonTooltipName === ValidationButtonTooltipName.maxLeverage ||
    tradeError.buttonTooltipName === ValidationButtonTooltipName.resultingPositionMaxLeverage;

  const { hasAvailableMaxLeverage, detectAndSetAvailableMaxLeverage } = useDetectAndSetAvailableMaxLeverage({
    setToTokenInputValue,
    enabled: isMaxLeverageActionOffered,
  });

  const nativeGasError = useMemo((): ValidationResult => {
    if (!networkFeeEstimate) return EMPTY_OBJECT;
    if (gasPaymentToken && expressParams?.gasPaymentParams?.gasPaymentTokenAmount !== undefined) {
      return {};
    }

    if (payAmount === undefined || payAmount === 0n) {
      return {};
    }

    return getNativeGasError({
      chainId,
      networkFee: totalExecutionFee?.feeTokenAmount,
      nativeBalance: getByKey(tokensData, zeroAddress)?.walletBalance,
    });
  }, [
    networkFeeEstimate,
    chainId,
    expressParams?.gasPaymentParams?.gasPaymentTokenAmount,
    gasPaymentToken,
    payAmount,
    tokensData,
    totalExecutionFee?.feeTokenAmount,
  ]);

  const nativeApprovalGasError = useMemo((): ValidationResult => {
    if (!tokenApprovals || !expressParams) {
      return {};
    }

    return getApprovalGasError({
      tokenToApprove: pendingApprovalTokenAddress,
      nativeToken: getByKey(tokensData, zeroAddress),
      gasPrice: expressParams.gasPrice,
      // every remaining approval has to be a permit, or the user would sign one and still be stopped for gas
      isPermitApproval: tokensToApprove.length > 0 && tokensToApprove.every(getIsPermitApproval),
    });
  }, [tokenApprovals, expressParams, getIsPermitApproval, pendingApprovalTokenAddress, tokensData, tokensToApprove]);

  const hasAlternateGasFees = useHasAlternateGasFees({
    chainId,
    enabled: nativeApprovalGasError.buttonErrorMessage !== undefined,
  });

  const approvalGasError: ValidationResult = hasAlternateGasFees ? EMPTY_OBJECT : nativeApprovalGasError;

  const gasPaymentTokenAllowance = useSelector(selectGasPaymentTokenAllowance);
  const externalSwapDesirability = useSelector(selectExternalSwapDesirability);
  const swapToToken = useSelector(selectTradeboxSelectSwapToToken);
  const unavailableTokenAddresses = useSelector(selectUnavailableGasPaymentTokenAddresses);

  const alternativeGasToken = useMemo((): TokenData | undefined => {
    if (
      approvalGasError.bannerErrorName !== ValidationBannerErrorName.insufficientNativeTokenForApproval ||
      !isPendingGasPaymentTokenApproval ||
      expressParams?.gasPaymentParams === undefined
    ) {
      return undefined;
    }

    const externalSwapConflictToken = isSwap ? swapToToken : collateralToken;
    const excludeTokenAddresses =
      externalSwapDesirability === "required" &&
      externalSwapConflictToken &&
      externalSwapConflictToken.address !== getWrappedToken(chainId).address
        ? [...unavailableTokenAddresses, externalSwapConflictToken.address]
        : unavailableTokenAddresses;

    const address = findNextGasPaymentToken({
      chainId,
      tokensData,
      gasPaymentToken: expressParams.gasPaymentParams.gasPaymentToken,
      gasPaymentTokenAmount: expressParams.gasPaymentParams.gasPaymentTokenAmount,
      payAmounts: fromToken && payAmount !== undefined ? { [fromToken.address]: payAmount } : {},
      isGmxAccount: false,
      excludeTokenAddresses,
      tokensAllowanceData: gasPaymentTokenAllowance?.tokensAllowanceData ?? EMPTY_OBJECT,
    });

    return getByKey(tokensData, address);
  }, [
    approvalGasError.bannerErrorName,
    isPendingGasPaymentTokenApproval,
    expressParams?.gasPaymentParams,
    isSwap,
    swapToToken,
    collateralToken,
    externalSwapDesirability,
    chainId,
    tokensData,
    fromToken,
    payAmount,
    gasPaymentTokenAllowance?.tokensAllowanceData,
    unavailableTokenAddresses,
  ]);

  const handleSwitchGasToken = useCallback(() => {
    if (alternativeGasToken) {
      setGasPaymentTokenAddress(alternativeGasToken.address);
    }
  }, [alternativeGasToken, setGasPaymentTokenAddress]);

  const isOneClickActiveByUser = useSelector(selectIsOneClickActiveByUser);
  const isExternalSwapBlockedByGasConflict = useSelector(selectIsExternalSwapDisabledByExpressSchema);
  const isSubmitBlockedByRequiredExternalSwap =
    externalSwapDesirability === "required" && (isOneClickActiveByUser || isExternalSwapBlockedByGasConflict);

  const externalSwapBlockedError = useMemo((): ValidationResult => {
    if (isSubmitBlockedByRequiredExternalSwap) {
      return { buttonErrorMessage: t`No swap route available` };
    }
    return {};
  }, [isSubmitBlockedByRequiredExternalSwap]);

  const externalSwapBlockReason = useSelector(selectExternalSwapBlockReason);

  // follows the estimate rather than the resolved token, which runs ahead of it while a new estimate loads
  const isFeeInPayToken = getIsFeeInPayToken({
    expressParams,
    gasPaymentTokenAddress: gasPaymentToken?.address,
    payTokenAddress: isSwap || isIncrease ? fromToken?.address : undefined,
    isGmxAccount: isFromTokenGmxAccount,
  });

  const canFallBackToClassic =
    !isFeeInPayToken && (!isExternalSwapExpressRequired || getIsWalletClassicFallback({ expressParams, tokensData }));

  const { _ } = useLingui();
  const { buttonErrorText, tooltipContent, bannerErrorContent } = useMemo((): {
    buttonErrorText: string | undefined;
    tooltipContent: ReactNode | null;
    bannerErrorContent: ReactNode | null;
  } => {
    const commonError = getCommonError({
      chainId: networkId,
      isConnected: Boolean(account),
      hasOutdatedUi,
    });

    const expressError = express
      ? isExternalSwapExpressRequired && !expressParams && !isExpressLoading
        ? { buttonErrorMessage: t`Network fee unavailable` }
        : getExpressError({ expressParams, tokensData, canFallBackToClassic })
      : undefined;

    let draftError = primaryDraftError;
    if (
      !draftError &&
      !orderBatch &&
      marketInfo?.tradeMath === "gmsol" &&
      isIncrease &&
      isTpSlEnabled &&
      (sidecars.hasError || sidecarEntries.length)
    ) {
      draftError =
        !sidecars.hasError && sidecarEntries.some((entry) => entry.txnType === "cancel" || entry.txnType === "update")
          ? t`Edit existing TP/SL orders in the positions list`
          : t`Review your TP/SL orders`;
    }

    const validationResult = takeValidationResult(
      commonError,
      sender.blockingError,
      multipleWalletExtensionsChainError,
      getTradeboxOrderError({ batchError, tradeError, draftError }),
      externalSwapBlockedError,
      expressError,
      nativeGasError,
      approvalGasError
    );

    const setMaxLeverageAction = hasAvailableMaxLeverage ? (
      <TooltipAction onClick={detectAndSetAvailableMaxLeverage}>
        <Trans>Set max leverage</Trans>
      </TooltipAction>
    ) : null;

    let tooltipContent: ReactNode = null;
    if (validationResult.buttonTooltipMessage) {
      tooltipContent = validationResult.buttonTooltipMessage;
    } else if (validationResult.buttonTooltipName) {
      switch (validationResult.buttonTooltipName) {
        case ValidationButtonTooltipName.maxLeverage: {
          tooltipContent = (
            <TooltipContent>
              <TooltipText>
                {isLeverageSliderEnabled ? (
                  <Trans>Decrease leverage to match the max allowed leverage.</Trans>
                ) : (
                  <Trans>Decrease size to match the max allowed leverage.</Trans>
                )}
              </TooltipText>
              {setMaxLeverageAction}
              <TooltipReadMore href="https://docs.gmx.io/docs/trading/order-types/#max-leverage" />
            </TooltipContent>
          );

          break;
        }
        case ValidationButtonTooltipName.resultingPositionMaxLeverage: {
          tooltipContent = (
            <TooltipContent>
              <TooltipText>
                <Trans>
                  The resulting position would exceed the maximum allowed leverage. Increase margin or reduce size.
                </Trans>
              </TooltipText>
              {setMaxLeverageAction}
            </TooltipContent>
          );
          break;
        }
        case ValidationButtonTooltipName.liqPriceGtMarkPrice: {
          tooltipContent = _(msg`Position would be liquidated immediately upon execution. Reduce the size.`);
          break;
        }
        case ValidationButtonTooltipName.noSwapPath: {
          tooltipContent = (
            <NoSwapPathTooltipContent
              collateralToken={collateralToken}
              fromToken={fromToken}
              chainId={chainId}
              toToken={toToken}
            />
          );
          break;
        }

        case ValidationButtonTooltipName.insufficientGmxPoolLiquidity: {
          tooltipContent = <InsufficientGmxPoolLiquidityTooltipContent />;
          break;
        }

        // PositionEditor-only and PositionSeller-only states
        case ValidationButtonTooltipName.minDeposit:
        case ValidationButtonTooltipName.marginDepositAutoCancelLimit:
        case ValidationButtonTooltipName.marginDepositInsufficient:
        case ValidationButtonTooltipName.remainingPositionMaxLeverage:
          break;

        default:
          mustNeverExist(validationResult.buttonTooltipName);
      }
    }

    // "Connect wallet" masks the pool liquidity error, so surface it as a banner;
    // external route block reasons already have their own warning card
    const isPoolLiquidityErrorMaskedByConnect =
      !account &&
      !isWalletInitializing &&
      tradeError.buttonTooltipName === ValidationButtonTooltipName.insufficientGmxPoolLiquidity &&
      externalSwapBlockReason === undefined;

    let bannerErrorContent: ReactNode = null;
    if (validationResult.bannerErrorName && !shouldShowDepositButton) {
      bannerErrorContent = (
        <ValidationBannerErrorContent
          validationBannerErrorName={validationResult.bannerErrorName}
          chainId={chainId}
          srcChainId={srcChainId}
          gasPaymentTokenAddress={expressParams?.gasPaymentParams.gasPaymentTokenAddress}
          approvalTokenAddress={pendingApprovalTokenAddress}
          alternativeGasTokenAddress={alternativeGasToken?.address}
          onSwitchGasToken={handleSwitchGasToken}
        />
      );
    } else if (isPoolLiquidityErrorMaskedByConnect) {
      bannerErrorContent = <InsufficientGmxPoolLiquidityTooltipContent />;
    }

    return {
      buttonErrorText: validationResult.buttonErrorMessage,
      tooltipContent,
      bannerErrorContent,
    };
  }, [
    _,
    chainId,
    networkId,
    sender,
    express,
    batchError,
    primaryDraftError,
    orderBatch,
    marketInfo?.tradeMath,
    isIncrease,
    isTpSlEnabled,
    sidecarEntries,
    sidecars.hasError,
    srcChainId,
    account,
    isWalletInitializing,
    hasOutdatedUi,
    expressParams,
    tokensData,
    isExternalSwapExpressRequired,
    isExpressLoading,
    canFallBackToClassic,
    multipleWalletExtensionsChainError,
    tradeError,
    externalSwapBlockReason,
    externalSwapBlockedError,
    nativeGasError,
    approvalGasError,
    pendingApprovalTokenAddress,
    alternativeGasToken,
    handleSwitchGasToken,
    collateralToken,
    fromToken,
    toToken,
    isLeverageSliderEnabled,
    detectAndSetAvailableMaxLeverage,
    shouldShowDepositButton,
    hasAvailableMaxLeverage,
  ]);

  const payTokenSourceChainMappedBalance = useMemo(() => {
    if (srcChainId === undefined || fromToken === undefined) {
      return undefined;
    }

    const sourceChainToken = multichainTokens.find(
      (token) => token.address === fromToken.address && token.sourceChainId === srcChainId
    );

    if (sourceChainToken?.sourceChainBalance === undefined) {
      return undefined;
    }

    return adjustForDecimals(
      sourceChainToken.sourceChainBalance,
      sourceChainToken.sourceChainDecimals,
      fromToken.decimals
    );
  }, [multichainTokens, fromToken, srcChainId]);

  const onSubmit = useCallback(async (): Promise<boolean> => {
    if (!isCurrentTarget()) return false;
    if (buttonOverride) {
      if (!buttonOverride.disabled) await buttonOverride.onClick?.();
      return false;
    }
    if (!sender.isWalletReady) {
      if (walletUnavailableText) return false;
      sendUserAnalyticsConnectWalletClickEvent("ActionButton");
      openConnectModal?.();
      return false;
    }
    if (!sender.isWalletOwner(account)) return false;
    if (sender.blockingError.buttonErrorMessage || batchError.buttonErrorMessage || stage === "processing")
      return false;

    if (shouldShowDepositButton) {
      if (fromToken) {
        const isSupportedToDeposit = MULTI_CHAIN_DEPOSIT_TRADE_TOKENS[chainId as SettlementChainId].includes(
          fromToken.address
        );

        if (isSupportedToDeposit) {
          setGmxAccountDepositViewTokenAddress(fromToken.address);
          if (payAmount !== undefined) {
            let cappedAmount = payAmount;

            if (payTokenSourceChainMappedBalance !== undefined && payAmount > payTokenSourceChainMappedBalance) {
              cappedAmount = payTokenSourceChainMappedBalance;
            }

            setGmxAccountDepositViewTokenInputValue(formatAmountFree(cappedAmount, fromToken.decimals));
          }
        }
      }

      setGmxAccountModalOpen("deposit");

      return false;
    }

    if (isApprovalRequired) {
      if (!chainId || isApproving || !tokensToApprove[0]) return false;

      userAnalytics.pushEvent<TokenApproveClickEvent>({
        event: "TokenApproveAction",
        data: { action: "ApproveClick" },
      });
      handleApprove({
        onApproveFail: () =>
          userAnalytics.pushEvent<TokenApproveResultEvent>({
            event: "TokenApproveAction",
            data: { action: "ApproveFail" },
          }),
      });

      return false;
    }

    if (isAllowancePending || isApproving) {
      return false;
    }

    return onSubmitTrade(isSwap || isIncrease ? approvalBatch : undefined);
  }, [
    buttonOverride,
    account,
    isCurrentTarget,
    walletUnavailableText,
    sender,
    batchError,
    stage,
    approvalBatch,
    chainId,
    fromToken,
    handleApprove,
    isAllowancePending,
    isApprovalRequired,
    isApproving,
    isIncrease,
    isSwap,
    onSubmitTrade,
    openConnectModal,
    payAmount,
    payTokenSourceChainMappedBalance,
    setGmxAccountDepositViewTokenAddress,
    setGmxAccountDepositViewTokenInputValue,
    setGmxAccountModalOpen,
    shouldShowDepositButton,
    tokensToApprove,
  ]);

  return useMemo((): TradeboxButtonState => {
    const commonState = {
      tooltipContent,
      bannerErrorContent,
      onSubmit,
      slippageInputId,
      expressParams,
      batchParams,
      totalExecutionFee,
      isExpressLoading,
      expressGasPaymentToken,
      isFeeInPayToken,
      canFallBackToClassic,
      approvalTokenAddress: isApprovalRequired ? tokensToApprove[0] : undefined,
      isApproving,
      isAllowanceLoaded,
    };

    if (buttonOverride) {
      return {
        ...commonState,
        text: buttonOverride.text,
        disabled: buttonOverride.disabled,
        tooltipContent: null,
        bannerErrorContent: null,
      };
    }

    if (walletUnavailableText) {
      return { ...commonState, text: walletUnavailableText, disabled: true };
    }

    if (!account && isWalletInitializing) {
      return {
        ...commonState,
        text: t`Connecting wallet...`,
        disabled: true,
      };
    }

    if (stage === "processing" && sender.busyReason) {
      return { ...commonState, text: t`Creating order...`, disabled: true };
    }

    if (isBlockedByClosedMarket) {
      return {
        ...commonState,
        tooltipContent: null,
        bannerErrorContent: null,
        text: <Trans>Market closed</Trans>,
        disabled: true,
      };
    }

    if (!account && buttonErrorText) {
      return {
        ...commonState,
        text: buttonErrorText,
        disabled: false,
      };
    }

    const isAvalancheGmxAccountWarning = isFromTokenGmxAccount && chainId === AVALANCHE;

    if (isAvalancheGmxAccountWarning) {
      return {
        ...commonState,
        text: t`Not supported`,
        disabled: true,
      };
    }

    if (shouldShowDepositButton) {
      return {
        ...commonState,
        text: t`Deposit`,
        disabled: false,
      };
    }

    if (isWaitingForExternalSwapQuote) {
      return {
        ...commonState,
        text: (
          <>
            <Trans>Loading swap path…</Trans>
            <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ),
        disabled: true,
      };
    }

    if (buttonErrorText) {
      return {
        ...commonState,
        text: buttonErrorText,
        disabled: true,
      };
    }

    if (isTpSlEnabled && sidecars.exceedsPosition) {
      return {
        ...commonState,
        text: t`TP/SL orders exceed the position`,
        disabled: true,
      };
    }

    if (
      isIncrease &&
      isTpSlEnabled &&
      sidecarEntries.some(
        (entry) =>
          (entry.txnType === "create" || entry.txnType === "update") && getIsTpSlCostUnpayable(entry.decreaseAmounts)
      )
    ) {
      return {
        ...commonState,
        text: t`Insufficient collateral to cover order costs`,
        disabled: true,
      };
    }

    if (express && (isExpressLoading || isMultichainSubmitDisabled)) {
      return {
        ...commonState,
        text: (
          <>
            <Trans>Loading network fees…</Trans>
            <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ),
        disabled: true,
      };
    }

    if (isAllowancePending) {
      return {
        ...commonState,
        text: (
          <>
            <Trans>Loading…</Trans>
            <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ),
        disabled: true,
      };
    }

    if (tokenApprovals && (isApproving || isAllowanceLoaded) && tokensToApprove.length && approvalBatch === undefined) {
      const tokenToApprove = tokensToApprove[0];
      const tokenSymbol = getToken(chainId, tokenToApprove).symbol;
      const isGasPaymentTokenApproval = getIsGasPaymentTokenApproval({
        tokenAddress: tokenToApprove,
        gasPaymentTokenAddress: expressParams?.gasPaymentParams.gasPaymentTokenAddress,
        payTokenAddress: fromToken?.address,
      });
      const approveButtonText = getApproveButtonText({ tokenSymbol, isGasPaymentToken: isGasPaymentTokenApproval });

      return {
        ...commonState,
        tooltipContent: isGasPaymentTokenApproval ? getGasPaymentTokenApprovalTooltip(tokenSymbol) : tooltipContent,
        text: isApproving ? (
          <>
            {approveButtonText} <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ) : (
          approveButtonText
        ),
        disabled: isApproving,
      };
    }

    if (stage === "processing") {
      return {
        ...commonState,
        text: t`Creating order...`,
        disabled: true,
      };
    }

    let submitButtonText = "";
    {
      if (buttonErrorText) {
        submitButtonText = buttonErrorText;
      } else {
        if (isSwap && isSolanaNetwork(networkId) && fromToken && toToken && getIsUnwrap(fromToken, toToken)) {
          // Closing the wallet's WSOL account unwraps all of it, whatever amount is shown.
          submitButtonText = t`Unwrap all WSOL to SOL`;
        } else if (isSwap && isSolanaNetwork(networkId) && fromToken && toToken && getIsWrap(fromToken, toToken)) {
          submitButtonText = t`Wrap SOL`;
        } else if (isSwap) {
          const modeLabel = localizedTradeModeLabels[tradeMode];
          submitButtonText = `${modeLabel}: ${t`Swap`} ${fromToken?.symbol}`;
        } else {
          const directionLabel = localizedTradeTypeLabels[tradeType!];
          const isMarket = tradeMode === TradeMode.Market;

          let actionLabel: string;
          if (isIncrease) {
            actionLabel = hasExistingPosition ? t`Increase` : t`Open`;
          } else {
            const isFullClose = decreaseAmounts?.isFullClose ?? false;
            actionLabel = isFullClose ? t`Close` : t`Decrease`;
          }

          if (isMarket) {
            submitButtonText = `${actionLabel} ${directionLabel}`;
          } else {
            const modeLabel = localizedTradeModeLabels[tradeMode];
            submitButtonText = `${modeLabel}: ${actionLabel} ${directionLabel}`;
          }
        }
      }
    }

    if (isIncrease && isTpSlEnabled && sidecarEntries.length > 0) {
      const isError = sidecarEntries.some((e) => {
        if (e.txnType === "cancel") return false;

        return e.sizeUsd?.error || e.percentage?.error || e.price?.error;
      });

      return {
        ...commonState,
        text: submitButtonText,
        disabled: isError,
      };
    }

    return {
      ...commonState,
      text: submitButtonText,
      disabled: false,
    };
  }, [
    buttonOverride,
    walletUnavailableText,
    sender,
    express,
    tokenApprovals,
    tooltipContent,
    bannerErrorContent,
    onSubmit,
    slippageInputId,
    expressParams,
    batchParams,
    totalExecutionFee,
    isExpressLoading,
    expressGasPaymentToken,
    isFeeInPayToken,
    canFallBackToClassic,
    isMultichainSubmitDisabled,
    isWaitingForExternalSwapQuote,
    account,
    isWalletInitializing,
    isBlockedByClosedMarket,
    buttonErrorText,
    shouldShowDepositButton,
    sidecars.exceedsPosition,
    isApproving,
    tokensToApprove,
    approvalBatch,
    isAllowanceLoaded,
    isAllowancePending,
    isApprovalRequired,
    stage,
    isIncrease,
    sidecarEntries,
    isTpSlEnabled,
    chainId,
    isSwap,
    fromToken,
    toToken,
    networkId,
    localizedTradeTypeLabels,
    localizedTradeModeLabels,
    tradeMode,
    tradeType,
    isFromTokenGmxAccount,
    hasExistingPosition,
    decreaseAmounts?.isFullClose,
  ]);
}

export function useDetectAndSetAvailableMaxLeverage({
  setToTokenInputValue,
  enabled,
}: {
  setToTokenInputValue: (value: string, shouldResetPriceImpactWarning: boolean) => void;
  enabled: boolean;
}) {
  const tradeFlags = useSelector(selectTradeboxTradeFlags);
  const { isLong } = tradeFlags;
  const triggerPrice = useSelector(selectTradeboxTriggerPrice);
  const tradeMode = useSelector(selectTradeboxTradeMode);

  const { collateralToken, marketInfo, selectedTriggerAcceptablePriceImpactBps, setLeverageOption, setFocusedInput } =
    useSelector(selectTradeboxState);
  const { minCollateralUsd } = usePositionsConstants(marketInfo?.marketTokenAddress);

  const { isLeverageSliderEnabled, isSetAcceptablePriceImpactEnabled } = useSettings();

  const fromToken = useSelector(selectTradeboxFromToken);
  const fromTokenAmount = useSelector(selectTradeboxFromTokenAmount);
  const toToken = useSelector(selectTradeboxToToken);
  const toTokenAmount = useSelector(selectTradeboxToTokenAmount);

  const existingPosition = useSelector(selectTradeboxExistingPositionForPreview);

  const maxAllowedLeverage = useSelector(selectTradeboxMaxAllowedLeverage);

  const findSwapPath = useSelector(selectTradeboxFindSwapPath);
  const uiFeeFactor = useUiFeeFactor();
  const userReferralInfo = useUserReferralInfo();
  const proDiscountFactor = useSelector(selectProDiscountFactor);
  const feeDiscountFactor = useSelector(selectFeeDiscountFactor);
  const acceptablePriceImpactBuffer = useSelector(selectSavedAcceptablePriceImpactBuffer);
  const externalSwapQuote = useSelector(selectExternalSwapQuote);
  const externalSwapQuoteParams = useSelector(selectExternalSwapQuoteParams);
  const disabledMarkets = useSelector(selectDisabledSwapMarkets);
  const chainId = useSelector(selectChainId);
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const twap = useSelector(selectTradeboxTwapIncreaseSequenceParams);

  const maxLeverageSearchParams = useMemo((): MaxLeverageIncreaseParams | undefined => {
    if (!enabled || !collateralToken || !toToken || !fromToken || !marketInfo || minCollateralUsd === undefined) {
      return undefined;
    }

    return {
      twap,
      collateralToken,
      findSwapPath,
      indexToken: toToken,
      indexTokenAmount: toTokenAmount,
      initialCollateralAmount: fromTokenAmount,
      initialCollateralToken: fromToken,
      externalSwapQuote,
      isLong,
      marketInfo,
      position: existingPosition,
      uiFeeFactor,
      userReferralInfo,
      proDiscountFactor,
      feeDiscountFactor,
      acceptablePriceImpactBuffer,
      fixedAcceptablePriceImpactBps: selectedTriggerAcceptablePriceImpactBps,
      triggerPrice,
      limitOrderType: getLimitOrderTypeByTradeMode(tradeMode),
      marketsInfoData,
      chainId,
      externalSwapQuoteParams,
      disabledMarkets,
      isSetAcceptablePriceImpactEnabled,
      maxAllowedLeverage,
      minCollateralUsd,
    };
  }, [
    enabled,
    acceptablePriceImpactBuffer,
    collateralToken,
    findSwapPath,
    fromToken,
    externalSwapQuote,
    externalSwapQuoteParams,
    disabledMarkets,
    chainId,
    marketsInfoData,
    fromTokenAmount,
    isLong,
    marketInfo,
    maxAllowedLeverage,
    minCollateralUsd,
    existingPosition,
    selectedTriggerAcceptablePriceImpactBps,
    toToken,
    toTokenAmount,
    triggerPrice,
    uiFeeFactor,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    isSetAcceptablePriceImpactEnabled,
    tradeMode,
    twap,
  ]);

  const maxLeverageIncrease = useMemo(
    () => (maxLeverageSearchParams === undefined ? undefined : findMaxLeverageIncrease(maxLeverageSearchParams)),
    [maxLeverageSearchParams]
  );

  const hasAvailableMaxLeverage = maxLeverageIncrease !== undefined;

  const detectAndSetAvailableMaxLeverage = useCallback(() => {
    if (!maxLeverageIncrease || !toToken) {
      return;
    }

    if (isLeverageSliderEnabled) {
      // round to int if it's > 1x
      const resultLeverage =
        maxLeverageIncrease.leverage > 10
          ? Math.floor(maxLeverageIncrease.leverage / 10)
          : Math.floor(maxLeverageIncrease.leverage) / 10;

      setLeverageOption(resultLeverage);

      return;
    }

    const visualMultiplier = BigInt(toToken.visualMultiplier ?? 1);

    setFocusedInput("from");
    setToTokenInputValue(
      formatAmountFree(
        substractMaxLeverageSlippage(maxLeverageIncrease.increaseAmounts.sizeDeltaInTokens / visualMultiplier),
        toToken.decimals,
        8
      ),
      true
    );
  }, [isLeverageSliderEnabled, maxLeverageIncrease, setFocusedInput, setLeverageOption, setToTokenInputValue, toToken]);

  return {
    hasAvailableMaxLeverage,
    detectAndSetAvailableMaxLeverage,
  };
}

function InsufficientGmxPoolLiquidityTooltipContent() {
  const chainId = useSelector(selectChainId);
  const externalSwapBlockReason = useSelector(selectExternalSwapBlockReason);
  const fromToken = useSelector(selectTradeboxFromToken);
  const swapToToken = useSelector(selectTradeboxSelectSwapToToken);
  const isFromTokenGmxAccount = useSelector(selectTradeboxIsFromTokenGmxAccount);
  const { setTradeMode } = useSelector(selectTradeboxState);

  const handleSwitchToMarketOrder = useCallback(() => {
    setTradeMode(TradeMode.Market);
  }, [setTradeMode]);

  switch (externalSwapBlockReason) {
    case "oneClickTrading":
      return (
        <Trans>
          GMX pools can't fill this swap size. It needs an external route, which isn't available with One-Click Trading.
          Disable One-Click Trading to proceed.
        </Trans>
      );
    case "gasTokenConflict":
      return (
        <Trans>
          GMX pools can't fill this swap size. It needs an external route, which isn't available while the gas payment
          token matches the token you're swapping to. Change the gas payment token to proceed.
        </Trans>
      );
    case "orderTypeNotSupported":
      return (
        <TooltipContent>
          <TooltipText>
            <Trans>TWAP swaps use GMX pool liquidity only, which can't fill this order size.</Trans>
          </TooltipText>
          <TooltipText>
            <Trans>Switch to a market order to enable external routes.</Trans>
          </TooltipText>
          <TooltipAction onClick={handleSwitchToMarketOrder}>
            <Trans>Switch to a market order</Trans>
          </TooltipAction>
        </TooltipContent>
      );
    case "noRouteFound": {
      const aggregatorSwapUrl = getExternalAggregatorSwapUrl({
        chainId,
        isFromTokenGmxAccount,
        fromTokenAddress: fromToken?.address,
        toTokenAddress: swapToToken?.address,
      });

      if (!aggregatorSwapUrl) {
        return (
          <Trans>
            GMX pools can't fill this swap size, and no external route is available. Try reducing the amount.
          </Trans>
        );
      }

      return (
        <Trans>
          GMX pools can't fill this swap size, and no external route is available. Try reducing the amount or{" "}
          <ExternalLink href={aggregatorSwapUrl}>swapping on an external aggregator</ExternalLink>.
        </Trans>
      );
    }
    default:
      return <Trans>GMX pools don't have enough liquidity for this swap size. Try reducing the amount.</Trans>;
  }
}

function NoSwapPathTooltipContent({
  collateralToken,
  fromToken,
  chainId,
  toToken,
}: {
  collateralToken: TokenData | undefined;
  fromToken: TokenData | undefined;
  chainId: number;
  toToken: TokenData | undefined;
}) {
  const { setFromTokenAddress, setToTokenAddress, setTradeType, setTradeMode } = useSelector(selectTradeboxState);
  const { isSwap } = useSelector(selectTradeboxTradeFlags);
  const isFromTokenGmxAccount = useSelector(selectTradeboxIsFromTokenGmxAccount);
  const { networkId } = useChainId();
  const isSolana = isSolanaNetwork(networkId);
  // The shortcut and the aggregator link look tokens up by EVM chain; Solana has neither.
  const isSwapAvailable = !isSolana;

  const makeHandleSwapClick = useCallback(
    (fromTokenSymbol: string, toTokenSymbol: string) => () => {
      setTradeType(TradeType.Swap);
      setTradeMode(TradeMode.Market);
      setFromTokenAddress(getTokenBySymbol(chainId, fromTokenSymbol)?.address);
      setToTokenAddress(getTokenBySymbol(chainId, toTokenSymbol)?.address);
    },
    [chainId, setFromTokenAddress, setToTokenAddress, setTradeMode, setTradeType]
  );

  if (!fromToken) {
    return <Trans>No swap path available</Trans>;
  }

  if (isSwap) {
    const aggregatorSwapUrl = isSolana
      ? undefined
      : getExternalAggregatorSwapUrl({
          chainId,
          isFromTokenGmxAccount,
          fromTokenAddress: fromToken.address,
          toTokenAddress: toToken?.address,
        });

    if (!aggregatorSwapUrl) {
      return (
        <Trans>
          No GMX swap route found for {fromToken.assetSymbol ?? fromToken.symbol} to{" "}
          {toToken?.assetSymbol ?? toToken?.symbol}
        </Trans>
      );
    }

    return (
      <Trans>
        No GMX swap route found for {fromToken.assetSymbol ?? fromToken.symbol} to{" "}
        {toToken?.assetSymbol ?? toToken?.symbol}. Try{" "}
        <ExternalLink href={aggregatorSwapUrl}>an external aggregator</ExternalLink>.
      </Trans>
    );
  }

  const collateralSymbol = collateralToken?.assetSymbol ?? collateralToken?.symbol;

  return (
    <TooltipContent>
      <TooltipText>
        <Trans>{collateralSymbol} is required for collateral.</Trans>
      </TooltipText>
      <TooltipText>
        <Trans>
          No swap path found for {fromToken?.assetSymbol ?? fromToken?.symbol} to {collateralSymbol} within GMX.
        </Trans>
      </TooltipText>
      {isSwapAvailable && (
        <TooltipAction onClick={makeHandleSwapClick(fromToken.symbol, collateralToken?.symbol ?? "")}>
          <Trans>Swap {collateralSymbol}</Trans>
        </TooltipAction>
      )}
      <TooltipLink href={JUMPER_BRIDGE_URL}>
        <Trans>Bridge {collateralSymbol}</Trans>
      </TooltipLink>
    </TooltipContent>
  );
}
