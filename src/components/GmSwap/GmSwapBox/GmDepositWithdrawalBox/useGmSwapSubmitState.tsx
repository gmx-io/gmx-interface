import { t, Trans } from "@lingui/macro";
import { useCallback, useMemo } from "react";
import { zeroAddress } from "viem";

import { AVALANCHE, SettlementChainId } from "config/chains";
import { getMappedTokenId } from "config/multichain";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import {
  selectPoolsDetailsCollateralSwapTokens,
  selectPoolsDetailsDirectDepositAccess,
  selectPoolsDetailsFirstTokenAmount,
  selectPoolsDetailsFlags,
  selectPoolsDetailsFocusedInput,
  selectPoolsDetailsGlvInfo,
  selectPoolsDetailsGlvTokenData,
  selectPoolsDetailsIsDirectDepositBlocked,
  selectPoolsDetailsIsMarketTokenDeposit,
  selectPoolsDetailsIsTransitRoute,
  selectPoolsDetailsIsWithdrawalSwapBlocked,
  selectPoolsDetailsLongTokenAddress,
  selectPoolsDetailsMarketInfo,
  selectPoolsDetailsMarketOrGlvTokenAmount,
  selectPoolsDetailsMarketTokenData,
  selectPoolsDetailsMarketTokensData,
  selectPoolsDetailsOperation,
  selectPoolsDetailsPayLongToken,
  selectPoolsDetailsPayShortToken,
  selectPoolsDetailsPaySource,
  selectPoolsDetailsShortTokenAddress,
  selectPoolsDetailsWithdrawalReceiveTokenAddress,
} from "context/PoolsDetailsContext/selectors";
import {
  selectDepositWithdrawalAmounts,
  selectPoolsDetailsBridgedAmountMinimum,
  selectPoolsDetailsSourceChainBridgedToken,
} from "context/PoolsDetailsContext/selectors/selectDepositWithdrawalAmounts";
import { selectPoolsDetailsParams } from "context/PoolsDetailsContext/selectors/selectPoolsDetailsParams";
import {
  selectGmxAccountExpressFeeTokenAddress,
  selectGmxAccountGasPaymentToken,
  selectIsGmxAccountTradingPaused,
  selectSettlementChainExpressFeeTokenAddress,
  selectSettlementChainGasPaymentToken,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectChainId,
  selectSrcChainId,
  selectSwapFeeReceiverFactor,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useCrossChainDepositWalletError } from "domain/multichain/useCrossChainDepositWalletError";
import { useSourceChainNativeFeeError } from "domain/multichain/useSourceChainNetworkFeeError";
import { ExpressEstimationInsufficientGasPaymentTokenBalanceError } from "domain/synthetics/express/expressOrderUtils";
import type { GasPaymentValidations } from "domain/synthetics/express/types";
import { useGasPaymentTokenUnavailableToast } from "domain/synthetics/express/useGasPaymentTokenUnavailableToast";
import { useSwitchGasPaymentTokenIfRequired } from "domain/synthetics/express/useSwitchGasPaymentTokenIfRequired";
import { GMX_ACCOUNT_NETWORK_FEE_SOURCE } from "domain/synthetics/fees/networkFeeSource";
import type { GlvAndGmMarketsInfoData, GmPaySource, MarketsInfoData } from "domain/synthetics/markets";
import { getLpDepositSlippageAmount } from "domain/synthetics/markets/lpMinOutput";
import { TechnicalGmFees } from "domain/synthetics/markets/technicalFees/technical-fees-types";
import { Operation } from "domain/synthetics/markets/types";
import { convertToTokenAmount, type TokenData } from "domain/synthetics/tokens";
import {
  getCommonError,
  getGmDepositMinOutputError,
  getGmNativeGasError,
  getGmSwapError,
  getInsufficientFeeButtonMessage,
  takeValidationResult,
  ValidationBannerErrorName,
  ValidationResult,
} from "domain/synthetics/trade/utils/validation";
import { useMultipleWalletExtensionsChainError } from "lib/chains/getMultipleWalletExtensionsChainError";
import { adjustForDecimals, formatAmountFree, formatBalanceAmount } from "lib/numbers";
import { getByKey } from "lib/objects";
import { useHasOutdatedUi } from "lib/useHasOutdatedUi";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";
import useWallet from "lib/wallets/useWallet";
import { bigMath } from "sdk/utils/bigmath";
import { DepositAmounts, GmSwapFees, WithdrawalAmounts } from "sdk/utils/trade/types";

import { ValidationBannerErrorContent } from "components/Errors/gasErrors";

import SpinnerIcon from "img/ic_spinner.svg?react";

import { getGmSwapSimulationError } from "./getGmSwapSimulationError";
import { useLpTransactions } from "./lpTxn/useLpTransactions";
import { useTokensToApprove } from "./useTokensToApprove";

interface Props {
  allowGmDepositForTesting: boolean;
  longTokenLiquidityUsd?: bigint | undefined;
  shortTokenLiquidityUsd?: bigint | undefined;
  shouldDisableValidation?: boolean;
  technicalFees: TechnicalGmFees | undefined;
  technicalFeesError: Error | undefined;
  logicalFees: GmSwapFees | undefined;
  marketsInfoData?: MarketsInfoData;
  glvAndMarketsInfoData: GlvAndGmMarketsInfoData;
  onSent: () => void;
}

const processingTextMap = {
  [Operation.Deposit]: (symbol: string) => t`Buying ${symbol}...`,
  [Operation.Withdrawal]: (symbol: string) => t`Selling ${symbol}...`,
  [Operation.Shift]: (symbol: string) => t`Shifting ${symbol}...`,
};

export type SubmitButtonState = {
  text: React.ReactNode;
  disabled?: boolean;
  onSubmit?: () => void;
  tokensToApprove?: string[];
  isAllowanceLoaded?: boolean;
  isAllowanceLoading?: boolean;
  errorDescription?: React.ReactNode;
  bannerErrorContent?: React.ReactNode;
};

export const useGmSwapSubmitState = ({
  allowGmDepositForTesting,
  logicalFees,
  technicalFees,
  technicalFeesError,
  longTokenLiquidityUsd,
  shortTokenLiquidityUsd,
  shouldDisableValidation,
  onSent,
}: Props): SubmitButtonState => {
  const { isDeposit, isPair } = useSelector(selectPoolsDetailsFlags);
  const operation = useSelector(selectPoolsDetailsOperation);
  const paySource = useSelector(selectPoolsDetailsPaySource);
  const isMarketTokenDeposit = useSelector(selectPoolsDetailsIsMarketTokenDeposit);
  const glvInfo = useSelector(selectPoolsDetailsGlvInfo);
  const glvToken = useSelector(selectPoolsDetailsGlvTokenData);
  const marketTokensData = useSelector(selectPoolsDetailsMarketTokensData);
  const marketToken = useSelector(selectPoolsDetailsMarketTokenData);

  const longTokenAddress = useSelector(selectPoolsDetailsLongTokenAddress);
  const shortTokenAddress = useSelector(selectPoolsDetailsShortTokenAddress);
  const collateralSwapTokens = useSelector(selectPoolsDetailsCollateralSwapTokens);
  const firstTokenAmount = useSelector(selectPoolsDetailsFirstTokenAmount);
  const marketOrGlvTokenAmount = useSelector(selectPoolsDetailsMarketOrGlvTokenAmount);
  const focusedInput = useSelector(selectPoolsDetailsFocusedInput);
  const isTransitRoute = useSelector(selectPoolsDetailsIsTransitRoute);
  const isWithdrawalSwapBlocked = useSelector(selectPoolsDetailsIsWithdrawalSwapBlocked);
  const payLongToken = useSelector(selectPoolsDetailsPayLongToken);
  const payShortToken = useSelector(selectPoolsDetailsPayShortToken);
  const withdrawalReceiveTokenAddress = useSelector(selectPoolsDetailsWithdrawalReceiveTokenAddress);
  const swapFeeReceiverFactor = useSelector(selectSwapFeeReceiverFactor);

  const marketInfo = useSelector(selectPoolsDetailsMarketInfo);
  const directDepositAccess = useSelector(selectPoolsDetailsDirectDepositAccess);
  const isDirectDepositBlocked = useSelector(selectPoolsDetailsIsDirectDepositBlocked);
  const amounts = useSelector(selectDepositWithdrawalAmounts);
  const sourceChainBridgedToken = useSelector(selectPoolsDetailsSourceChainBridgedToken);
  const bridgedAmountMinimum = useSelector(selectPoolsDetailsBridgedAmountMinimum);
  const poolsDetailsParams = useSelector(selectPoolsDetailsParams);
  const chainId = useSelector(selectChainId);
  const srcChainId = useSelector(selectSrcChainId);
  const tokensData = useSelector(selectTokensData);
  const settlementChainGasPaymentTokenAddress = useSelector(selectSettlementChainExpressFeeTokenAddress);
  const gmxAccountGasPaymentTokenAddress = useSelector(selectGmxAccountExpressFeeTokenAddress);
  const settlementChainGasPaymentToken = useSelector(selectSettlementChainGasPaymentToken);
  const gmxAccountGasPaymentToken = useSelector(selectGmxAccountGasPaymentToken);
  const gasPaymentTokenAddress =
    paySource === "gmxAccount" ? gmxAccountGasPaymentTokenAddress : settlementChainGasPaymentTokenAddress;
  const gasPaymentToken = paySource === "gmxAccount" ? gmxAccountGasPaymentToken : settlementChainGasPaymentToken;
  const hasOutdatedUi = useHasOutdatedUi();
  const multipleWalletExtensionsChainError = useMultipleWalletExtensionsChainError();
  const { openConnectModal } = useConnectModal();
  const { account } = useWallet();
  const isWalletInitializing = useIsWalletInitializing();

  const {
    glvTokenAmount = 0n,
    glvTokenUsd = 0n,
    longTokenAmount = 0n,
    longTokenUsd = 0n,
    marketTokenAmount = 0n,
    marketTokenUsd = 0n,
    shortTokenAmount = 0n,
    shortTokenUsd = 0n,
  } = amounts ?? {};

  const initialShortTokenAmount = (amounts as DepositAmounts | undefined)?.initialShortTokenAmount;

  const withdrawalReceiveToken =
    !isDeposit && marketInfo && !marketInfo.isSameCollaterals
      ? [marketInfo.longToken, marketInfo.shortToken].find((token) => token.address === withdrawalReceiveTokenAddress)
      : undefined;

  const {
    isSubmitting,
    onSubmit,
    isLoading,
    error: estimationError,
  } = useLpTransactions({
    shouldDisableValidation,
    technicalFees,
    onSent,
  });

  const onConnectAccount = useCallback(() => {
    openConnectModal?.();
  }, [openConnectModal]);

  const commonError = getCommonError({
    chainId,
    isConnected: true,
    hasOutdatedUi,
  });

  // TODO Make all errors in validation language agnostic
  const swapError = getGmSwapError({
    allowGmDepositForTesting,
    isDeposit,
    marketInfo,
    glvInfo,
    payLongToken,
    payShortToken,
    glvToken,
    glvTokenAmount,
    glvTokenUsd,
    marketTokenAmount,
    marketTokenUsd,
    longTokenAmount,
    shortTokenAmount,
    initialShortTokenAmount,
    longTokenUsd,
    shortTokenUsd,
    longTokenLiquidityUsd: longTokenLiquidityUsd,
    shortTokenLiquidityUsd: shortTokenLiquidityUsd,
    fees: logicalFees,
    priceImpactUsd: logicalFees?.swapPriceImpact?.deltaUsd,
    marketTokensData,
    isMarketTokenDeposit,
    paySource,
    isPair,
    chainId,
    srcChainId,
    marketToken,
    directDepositAccess,
    typedReceiveAmount: isDeposit
      ? focusedInput === "market"
        ? marketOrGlvTokenAmount
        : undefined
      : withdrawalReceiveToken && focusedInput !== "market"
        ? firstTokenAmount
        : undefined,
    withdrawalReceiveToken,
    withdrawalAmounts: isDeposit ? undefined : (amounts as WithdrawalAmounts | undefined),
    swapFeeReceiverFactor,
  });

  const depositMinOutputError = getGmDepositMinOutputError({
    params: poolsDetailsParams,
    gmLegAmount: marketTokenAmount,
    slippage: getLpDepositSlippageAmount(paySource),
  });

  const hasInput = firstTokenAmount > 0n || marketOrGlvTokenAmount > 0n;

  // the relay params' own notice waits for fees that can't be estimated while the token can't pay
  useGasPaymentTokenUnavailableToast({
    isGmxAccount: true,
    feeTokenAddress: gmxAccountGasPaymentTokenAddress,
    enabled: paySource === "gmxAccount" && hasInput,
  });

  const bridgeUnitError = useMemo((): ValidationResult | undefined => {
    if (bridgedAmountMinimum === undefined || !sourceChainBridgedToken) {
      return undefined;
    }

    return {
      buttonErrorMessage: t`Minimum ${formatAmountFree(bridgedAmountMinimum, sourceChainBridgedToken.decimals)} ${sourceChainBridgedToken.symbol}`,
    };
  }, [bridgedAmountMinimum, sourceChainBridgedToken]);

  // a USDG pool sale to USDC may still go through Paxos, which is known only for an entered amount
  const isPaxosRoutePossible = collateralSwapTokens !== undefined && !hasInput;
  const withdrawalSwapError: ValidationResult | undefined =
    isWithdrawalSwapBlocked && !isPaxosRoutePossible
      ? { buttonErrorMessage: t`Route temporarily unavailable` }
      : undefined;

  const collateralSwapError = useMemo((): ValidationResult | undefined => {
    if (!collateralSwapTokens || isTransitRoute || !hasInput || isDirectDepositBlocked) {
      return undefined;
    }

    const withdrawalAmounts = amounts as WithdrawalAmounts | undefined;
    const hasSwapPath = isDeposit
      ? Boolean(amounts?.shortTokenSwapPathStats)
      : Boolean(withdrawalAmounts?.longTokenSwapPathStats && withdrawalAmounts?.shortTokenSwapPathStats);

    if (hasSwapPath) {
      return undefined;
    }

    return { buttonErrorMessage: t`Insufficient GMX pool liquidity` };
  }, [amounts, collateralSwapTokens, hasInput, isDeposit, isDirectDepositBlocked, isTransitRoute]);

  const expressError = useGmxAccountGasPayment({
    paySource,
    technicalFees,
    gasPaymentToken,
    longTokenAddress,
    shortTokenAddress,
    longTokenAmount,
    shortTokenAmount,
    isDeposit,
    canSwitchGasPaymentToken: hasInput,
  });

  const nativeGasError = getGmNativeGasError({
    chainId,
    isDeposit,
    executionFeeAmount: technicalFees?.kind === "settlementChain" ? technicalFees.fees.feeTokenAmount : undefined,
    payLongToken,
    payShortToken,
    longTokenAmount,
    shortTokenAmount,
    nativeBalance: getByKey(tokensData, zeroAddress)?.walletBalance,
  });

  const paySourceChainNativeTokenAmount = useMemo(() => {
    if (srcChainId === undefined || !isDeposit) {
      return 0n;
    }

    let paySourceChainNativeTokenAmount = 0n;

    if (payLongToken !== undefined) {
      const sourceChainToken = getMappedTokenId(chainId as SettlementChainId, payLongToken.address, srcChainId);

      if (sourceChainToken !== undefined && sourceChainToken.address === zeroAddress) {
        paySourceChainNativeTokenAmount += adjustForDecimals(
          longTokenAmount,
          payLongToken.decimals,
          sourceChainToken.decimals
        );
      }
    }
    if (payShortToken !== undefined) {
      const sourceChainToken = getMappedTokenId(chainId as SettlementChainId, payShortToken.address, srcChainId);

      if (sourceChainToken !== undefined && sourceChainToken.address === zeroAddress) {
        paySourceChainNativeTokenAmount += adjustForDecimals(
          shortTokenAmount,
          payShortToken.decimals,
          sourceChainToken.decimals
        );
      }
    }

    return paySourceChainNativeTokenAmount;
  }, [isDeposit, payLongToken, longTokenAmount, payShortToken, shortTokenAmount, srcChainId, chainId]);

  const sourceChainNativeFeeError = useSourceChainNativeFeeError({
    networkFeeUsd:
      logicalFees?.logicalNetworkFee?.deltaUsd !== undefined
        ? bigMath.abs(logicalFees.logicalNetworkFee.deltaUsd)
        : undefined,
    paySource,
    chainId,
    srcChainId,
    paySourceChainNativeTokenAmount,
  });

  const formattedEstimationError = useMemo((): ValidationResult | undefined => {
    if (technicalFeesError) {
      return undefined;
    }

    if (estimationError instanceof ExpressEstimationInsufficientGasPaymentTokenBalanceError) {
      if (gasPaymentToken) {
        const { symbol, decimals } = gasPaymentToken;

        const availableFormatted = formatBalanceAmount(
          estimationError.params?.balance ?? gasPaymentToken.gmxAccountBalance ?? 0n,
          decimals
        );

        let collateralAmount = 0n;
        if (isDeposit) {
          if (longTokenAddress === gasPaymentToken.address) {
            collateralAmount += longTokenAmount;
          }
          if (shortTokenAddress === gasPaymentToken.address) {
            collateralAmount += shortTokenAmount;
          }
        }

        const totalRequired = collateralAmount + (estimationError.params?.requiredAmount ?? 0n);
        const requiredFormatted = formatBalanceAmount(totalRequired, decimals);

        return {
          buttonErrorMessage: getInsufficientFeeButtonMessage({
            tokenSymbol: symbol,
            feeSource: GMX_ACCOUNT_NETWORK_FEE_SOURCE,
          }),
          buttonTooltipMessage: t`${availableFormatted} ${symbol} available, ${requiredFormatted} ${symbol} required`,
          bannerErrorName: ValidationBannerErrorName.insufficientGmxAccountCurrentGasTokenBalance,
        };
      }
    } else if (estimationError) {
      const simulationError = getGmSwapSimulationError({ chainId, error: estimationError, isDeposit });

      return {
        buttonErrorMessage: simulationError.text,
        buttonTooltipMessage: simulationError.description,
      };
    }

    return undefined;
  }, [
    chainId,
    estimationError,
    gasPaymentToken,
    longTokenAddress,
    shortTokenAddress,
    longTokenAmount,
    shortTokenAmount,
    isDeposit,
    technicalFeesError,
  ]);

  const error = takeValidationResult(
    commonError,
    multipleWalletExtensionsChainError,
    withdrawalSwapError,
    bridgeUnitError,
    collateralSwapError,
    swapError,
    depositMinOutputError,
    expressError,
    nativeGasError,
    sourceChainNativeFeeError,
    formattedEstimationError
  );

  const { approve, isAllowanceLoaded, isAllowanceLoading, tokensToApproveSymbols, isApproving, approvalBatch } =
    useTokensToApprove();
  const submit = useCallback(() => onSubmit(approvalBatch), [approvalBatch, onSubmit]);

  const isAvalancheGmxAccountWarning = paySource === "gmxAccount" && chainId === AVALANCHE && isDeposit;
  // GMX Account and source chain deposits and withdrawals are built on relay params, which the pause takes away
  const isGmxAccountTradingPaused =
    useSelector(selectIsGmxAccountTradingPaused) && (paySource === "gmxAccount" || paySource === "sourceChain");
  const depositWalletError = useCrossChainDepositWalletError(paySource === "sourceChain" ? srcChainId : undefined);

  return useMemo((): SubmitButtonState => {
    if (!account) {
      if (isWalletInitializing) {
        return {
          text: t`Connecting wallet...`,
          disabled: true,
        };
      }

      return {
        text: t`Connect wallet`,
        onSubmit: onConnectAccount,
      };
    }

    if (isAvalancheGmxAccountWarning) {
      return {
        text: t`Not supported`,
        disabled: true,
        onSubmit: submit,
      };
    }

    if (isGmxAccountTradingPaused) {
      return {
        text: t`GMX Account trading paused`,
        disabled: true,
      };
    }

    if (multipleWalletExtensionsChainError.buttonErrorMessage) {
      return {
        text: multipleWalletExtensionsChainError.buttonErrorMessage,
        disabled: true,
        onSubmit: submit,
        errorDescription: multipleWalletExtensionsChainError.buttonTooltipMessage,
      };
    }

    if (isAllowanceLoading) {
      return {
        text: (
          <>
            <Trans>Loading...</Trans>
            <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ),
        disabled: true,
      };
    }

    if (depositWalletError) {
      return {
        text: depositWalletError.text,
        disabled: depositWalletError.disabled,
        onSubmit: depositWalletError.onClick,
        errorDescription: depositWalletError.errorDescription,
      };
    }

    if (error.buttonErrorMessage) {
      return {
        text: error.buttonErrorMessage,
        disabled: !shouldDisableValidation,
        onSubmit: submit,
        isAllowanceLoaded,
        isAllowanceLoading,
        errorDescription: error.buttonTooltipMessage,
        bannerErrorContent: error.bannerErrorName ? (
          <ValidationBannerErrorContent
            validationBannerErrorName={error.bannerErrorName}
            chainId={chainId}
            srcChainId={srcChainId}
            gasPaymentTokenAddress={gasPaymentTokenAddress}
          />
        ) : null,
      };
    }

    if (isApproving && tokensToApproveSymbols.length) {
      return {
        text: (
          <>
            {t`Approve ${tokensToApproveSymbols[0]}`} <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ),
        disabled: true,
      };
    }

    if (isAllowanceLoaded && tokensToApproveSymbols.length > 0 && approvalBatch === undefined) {
      const onApprove = approve;

      return {
        text: t`Approve ${tokensToApproveSymbols[0]}`,
        onSubmit: onApprove,
      };
    }

    const operationTokenSymbol = glvInfo ? "GLV" : "GM";

    if (isSubmitting) {
      return {
        text: processingTextMap[operation](operationTokenSymbol),
        disabled: true,
      };
    }

    if (!technicalFeesError && (!technicalFees || isLoading)) {
      return {
        text: (
          <>
            <Trans>Loading network fees...</Trans>
            <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ),
        disabled: true,
      };
    }

    if (technicalFeesError) {
      const simulationError = getGmSwapSimulationError({ chainId, error: technicalFeesError, isDeposit });

      return {
        text: simulationError.text,
        errorDescription: simulationError.description,
        disabled: true,
      };
    }

    return {
      text: isDeposit ? t`Buy ${operationTokenSymbol}` : t`Sell ${operationTokenSymbol}`,
      onSubmit: submit,
    };
  }, [
    account,
    isWalletInitializing,
    isAvalancheGmxAccountWarning,
    isGmxAccountTradingPaused,
    multipleWalletExtensionsChainError,
    isAllowanceLoading,
    technicalFees,
    technicalFeesError,
    error.buttonErrorMessage,
    error.buttonTooltipMessage,
    error.bannerErrorName,
    depositWalletError,
    isApproving,
    tokensToApproveSymbols,
    isAllowanceLoaded,
    glvInfo,
    isSubmitting,
    isLoading,
    isDeposit,
    submit,
    approvalBatch,
    onConnectAccount,
    shouldDisableValidation,
    chainId,
    srcChainId,
    gasPaymentTokenAddress,
    approve,
    operation,
  ]);
};

function useGmxAccountGasPayment({
  paySource,
  technicalFees,
  gasPaymentToken,
  longTokenAddress,
  shortTokenAddress,
  longTokenAmount,
  shortTokenAmount,
  isDeposit,
  canSwitchGasPaymentToken,
}: {
  paySource: GmPaySource | undefined;
  technicalFees: TechnicalGmFees | undefined;
  gasPaymentToken: TokenData | undefined;
  longTokenAddress: string | undefined;
  shortTokenAddress: string | undefined;
  longTokenAmount: bigint | undefined;
  shortTokenAmount: bigint | undefined;
  isDeposit: boolean;
  canSwitchGasPaymentToken: boolean;
}): ValidationResult | undefined {
  const isGmxAccount = paySource === "gmxAccount";

  // same-collateral markets split the deposit between the long and the short token
  const payAmounts = useMemo((): Record<string, bigint> => {
    const amounts: Record<string, bigint> = {};
    if (!isGmxAccount || !isDeposit) return amounts;

    for (const [tokenAddress, amount] of [
      [longTokenAddress, longTokenAmount],
      [shortTokenAddress, shortTokenAmount],
    ] as const) {
      if (tokenAddress !== undefined && amount !== undefined) {
        amounts[tokenAddress] = (amounts[tokenAddress] ?? 0n) + amount;
      }
    }

    return amounts;
  }, [isDeposit, isGmxAccount, longTokenAddress, longTokenAmount, shortTokenAddress, shortTokenAmount]);

  const gasPaymentTokenAmount = useMemo((): bigint | undefined => {
    const fees = isGmxAccount && technicalFees?.kind === "gmxAccount" ? technicalFees.fees : undefined;
    if (!fees || !gasPaymentToken || gasPaymentToken.prices.minPrice === undefined) {
      return undefined;
    }

    const amount = convertToTokenAmount(
      fees.executionFee.feeUsd + fees.relayFeeUsd,
      gasPaymentToken.decimals,
      gasPaymentToken.prices.minPrice
    );

    return amount === 0n ? undefined : amount;
  }, [gasPaymentToken, isGmxAccount, technicalFees]);

  const gasPaymentValidations = useMemo((): GasPaymentValidations | undefined => {
    if (!gasPaymentToken || gasPaymentTokenAmount === undefined) {
      return undefined;
    }

    const isOutGasTokenBalance =
      (payAmounts[gasPaymentToken.address] ?? 0n) + gasPaymentTokenAmount > (gasPaymentToken.gmxAccountBalance ?? 0n);

    return {
      isGasPaymentTokenBalanceLoaded: gasPaymentToken.gmxAccountBalance !== undefined,
      isOutGasTokenBalance,
      needGasPaymentTokenApproval: false,
      isValid: !isOutGasTokenBalance,
    };
  }, [gasPaymentToken, gasPaymentTokenAmount, payAmounts]);

  useSwitchGasPaymentTokenIfRequired({
    gasPaymentValidations,
    gasPaymentToken,
    gasPaymentTokenAmount,
    payAmounts,
    isGmxAccount: true,
    canSwitchGasPaymentToken: isGmxAccount && canSwitchGasPaymentToken,
  });

  return useMemo((): ValidationResult | undefined => {
    if (!gasPaymentToken || !gasPaymentValidations?.isOutGasTokenBalance) {
      return undefined;
    }

    return {
      buttonErrorMessage: getInsufficientFeeButtonMessage({
        tokenSymbol: gasPaymentToken.symbol,
        feeSource: GMX_ACCOUNT_NETWORK_FEE_SOURCE,
      }),
      bannerErrorName: ValidationBannerErrorName.insufficientGmxAccountCurrentGasTokenBalance,
    };
  }, [gasPaymentToken, gasPaymentValidations]);
}
