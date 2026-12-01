import { Trans, t } from "@lingui/macro";
import { ReactNode, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import Skeleton from "react-loading-skeleton";
import { useMountedState } from "react-use";
import { Address, encodeFunctionData, isAddress } from "viem";

import { AnyChainId, getChainName, isTestnetChain, SettlementChainId, SourceChainId } from "config/chains";
import { CHAIN_ID_TO_NETWORK_ICON } from "config/icons";
import {
  getMappedTokenId,
  getMultichainTokenId,
  MULTICHAIN_FUNDING_SLIPPAGE_BPS,
  RANDOM_ACCOUNT,
} from "config/multichain";
import { useGmxAccountModalOpen, useGmxAccountSettlementChainId } from "context/GmxAccountContext/hooks";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { getMultichainTransferSendParams } from "domain/multichain/getSendParams";
import { showWalletCrossChainSendStatusToast } from "domain/multichain/progress/walletCrossChainSendToast";
import { sendCrossChainDepositTxn } from "domain/multichain/sendCrossChainDepositTxn";
import { getIsRouteUnavailableError } from "domain/multichain/stargateErrors";
import { SendParam } from "domain/multichain/types";
import { useIsStargatePoolPaused } from "domain/multichain/useIsStargatePoolPaused";
import { useMultichainQuoteFeeUsd } from "domain/multichain/useMultichainQuoteFeeUsd";
import { useQuoteOft } from "domain/multichain/useQuoteOft";
import { useQuoteOftLimits } from "domain/multichain/useQuoteOftLimits";
import { useQuoteSendNativeFeeWithGasLimit } from "domain/multichain/useQuoteSend";
import { WALLET_NETWORK_FEE_SOURCE } from "domain/synthetics/fees/networkFeeSource";
import { useGasPrice } from "domain/synthetics/fees/useGasPrice";
import { getBalanceByBalanceType, useTokensDataRequest } from "domain/synthetics/tokens";
import { getInsufficientFeeButtonMessage } from "domain/synthetics/trade/utils/validation";
import { convertToUsd, TokenBalanceType, TokenData } from "domain/tokens";
import { useMaxAvailableAmount } from "domain/tokens/useMaxAvailableAmount";
import { useTokenApproval } from "domain/tokens/useTokenApproval";
import { useChainId } from "lib/chains";
import { isTransactionCancelledError, TransactionCancelledError } from "lib/errors/transactionCancelledError";
import { helperToast } from "lib/helperToast";
import { expandDecimals, formatUsdParts, parseValue, USD_DECIMALS } from "lib/numbers";
import { getByKey } from "lib/objects";
import { sendWalletTransaction } from "lib/transactions/sendWalletTransaction";
import { useThrottledAsync } from "lib/useThrottledAsync";
import { WalletSigner } from "lib/wallets";
import useWallet from "lib/wallets/useWallet";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { abis } from "sdk/abis";
import { NATIVE_TOKEN_ADDRESS, getNativeToken } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { applyGasLimitBuffer } from "sdk/utils/gas/applyBuffer";
import { convertToTokenAmount, getMidPrice } from "sdk/utils/tokens";
import { applySlippageToMinOut } from "sdk/utils/trade";

import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import { Amount } from "components/Amount/Amount";
import { AmountWithUsdBalance } from "components/AmountWithUsd/AmountWithUsd";
import Button from "components/Button/Button";
import { DropdownSelector } from "components/DropdownSelector/DropdownSelector";
import { MaxActions } from "components/MaxActions/MaxActions";
import { NetworkFeeValue } from "components/NetworkFeeRow/NetworkFeeValue";
import NumberInput from "components/NumberInput/NumberInput";
import { UsdValue } from "components/NumericValue/UsdValue";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import TokenIcon from "components/TokenIcon/TokenIcon";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

import { calculateNetworkFeeDetails } from "./calculateNetworkFeeDetails";
import { useGmxAccountWithdrawNetworks } from "./hooks";
import { wrapChainAction } from "./wrapChainAction";

const NATIVE_TOKEN_TRANSFER_GAS_LIMIT = 21_000n;

const valueSkeleton = (
  <Skeleton
    baseColor="#B4BBFF1A"
    highlightColor="#B4BBFF1A"
    width={96}
    height={14}
    borderRadius={4}
    className="leading-[14px]"
    inline
  />
);

function getWalletBalanceUsd(token: TokenData): bigint {
  if (!token.prices || token.walletBalance === undefined) {
    return 0n;
  }
  return convertToUsd(token.walletBalance, token.decimals, getMidPrice(token.prices)) ?? 0n;
}

function getWalletTokenOptions(tokensData: Record<string, TokenData> | undefined): TokenData[] {
  if (!tokensData) {
    return [];
  }

  const options = Object.values(tokensData).filter((token): token is TokenData => {
    if (token.isPlatformToken || token.isSynthetic) {
      return false;
    }

    const hasWalletBalance = token.walletBalance !== undefined && token.walletBalance > 0n;
    const isPrimaryToken = Boolean(token.isNative || token.isWrapped || token.isStable);

    return hasWalletBalance || isPrimaryToken;
  });

  return options.sort((a, b) => {
    const aUsd = getWalletBalanceUsd(a);
    const bUsd = getWalletBalanceUsd(b);
    return bUsd > aUsd ? 1 : bUsd < aUsd ? -1 : 0;
  });
}

type SendNetworkOption = { id: number; name: string; disabled?: boolean };

function getSendNetworkOptions({
  networks,
  selectedToken,
  chainId,
}: {
  networks: { id: number; name: string }[];
  selectedToken: TokenData | undefined;
  chainId: number;
}): SendNetworkOption[] {
  if (!selectedToken) {
    return networks;
  }

  return networks
    .map((network): SendNetworkOption => {
      if (network.id === chainId) {
        return network;
      }

      const mappedTokenId = getMappedTokenId(
        chainId as SettlementChainId,
        selectedToken.address,
        network.id as SourceChainId
      );

      return {
        ...network,
        disabled: mappedTokenId === undefined,
      };
    })
    .sort((a, b) => (a.disabled ? 1 : b.disabled ? -1 : 0));
}

export function WalletSendView() {
  const { chainId } = useChainId();
  const { account } = useWallet();
  const [isVisibleOrView, setIsVisibleOrView] = useGmxAccountModalOpen();
  const [, setSettlementChainId] = useGmxAccountSettlementChainId();

  const { tokensData } = useTokensDataRequest(chainId);

  const [selectedTokenAddress, setSelectedTokenAddress] = useState<string | undefined>(undefined);
  const [selectedNetwork, setSelectedNetwork] = useState<number | undefined>(undefined);
  const [recipient, setRecipient] = useState("");
  const [inputValue, setInputValue] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const tokenOptions = useMemo(() => getWalletTokenOptions(tokensData), [tokensData]);

  const selectedToken = getByKey(tokensData, selectedTokenAddress);
  const nativeToken = getByKey(tokensData, NATIVE_TOKEN_ADDRESS);
  const walletBalance = getBalanceByBalanceType(selectedToken, TokenBalanceType.Wallet);

  const networks = useGmxAccountWithdrawNetworks();
  const networkOptions = useMemo(
    () => getSendNetworkOptions({ networks, selectedToken, chainId }),
    [networks, selectedToken, chainId]
  );

  const destinationChainId = (selectedNetwork ?? chainId) as AnyChainId;
  const isSameChain = destinationChainId === chainId;

  const selectedTokenMultichainId =
    selectedToken !== undefined ? getMultichainTokenId(chainId, selectedToken.address) : undefined;
  const stargateAddress = selectedTokenMultichainId?.stargate;

  const destinationNetworkOption = useMemo(
    () => networkOptions.find((option) => option.id === destinationChainId),
    [networkOptions, destinationChainId]
  );
  const isDestinationUnsupported = !isSameChain && Boolean(destinationNetworkOption?.disabled);

  const amount =
    selectedToken && inputValue !== "" ? parseValue(inputValue, selectedToken.decimals) ?? undefined : undefined;
  const amountUsd = selectedToken
    ? convertToUsd(amount, selectedToken.decimals, selectedToken.prices?.maxPrice)
    : undefined;

  const walletBalanceUsd =
    selectedToken && walletBalance !== undefined
      ? convertToUsd(walletBalance, selectedToken.decimals, selectedToken.prices?.maxPrice)
      : undefined;

  const isRecipientValid = isAddress(recipient);
  const isInputEmpty = amount === undefined || amount <= 0n;

  const sendParamsWithoutSlippage: SendParam | undefined = useMemo(() => {
    if (
      isSameChain ||
      isDestinationUnsupported ||
      !isRecipientValid ||
      amount === undefined ||
      amount <= 0n ||
      stargateAddress === undefined
    ) {
      return undefined;
    }

    return getMultichainTransferSendParams({
      dstChainId: destinationChainId,
      account: recipient,
      amountLD: amount,
      isToGmx: false,
    });
  }, [isSameChain, isDestinationUnsupported, isRecipientValid, amount, stargateAddress, destinationChainId, recipient]);

  const {
    data: quoteOft,
    isLoading: isQuoteOftLoading,
    error: quoteOftError,
  } = useQuoteOft({
    sendParams: sendParamsWithoutSlippage,
    fromStargateAddress: stargateAddress,
    fromChainId: chainId,
    toChainId: destinationChainId,
  });

  const { isBelowLimit, lowerLimitFormatted, isAboveLimit, upperLimitFormatted } = useQuoteOftLimits({
    quoteOft,
    amountLD: amount,
    isStable: selectedToken?.isStable,
    decimals: selectedToken?.decimals,
    enabled: !isSameChain,
  });

  const sendParamsWithSlippage: SendParam | undefined = useMemo(() => {
    if (!quoteOft || !sendParamsWithoutSlippage) {
      return undefined;
    }

    return {
      ...sendParamsWithoutSlippage,
      minAmountLD: applySlippageToMinOut(MULTICHAIN_FUNDING_SLIPPAGE_BPS, quoteOft.receipt.amountReceivedLD as bigint),
    };
  }, [quoteOft, sendParamsWithoutSlippage]);

  const {
    data: quoteSendData,
    isLoading: isQuoteSendLoading,
    error: quoteSendError,
  } = useQuoteSendNativeFeeWithGasLimit({
    sendParams: sendParamsWithSlippage,
    fromStargateAddress: stargateAddress,
    fromChainId: chainId,
    toChainId: destinationChainId,
    fromTokenAddress: selectedToken?.address,
  });

  const baseSendParams: SendParam | undefined = useMemo(() => {
    if (isSameChain || isDestinationUnsupported || selectedToken === undefined || stargateAddress === undefined) {
      return undefined;
    }

    const amountLD = convertToTokenAmount(
      expandDecimals(10, USD_DECIMALS),
      selectedToken.decimals,
      selectedToken.prices ? getMidPrice(selectedToken.prices) : undefined
    );
    if (amountLD === undefined) {
      return undefined;
    }

    return getMultichainTransferSendParams({
      dstChainId: destinationChainId,
      account: RANDOM_ACCOUNT.address,
      amountLD,
      isToGmx: false,
    });
  }, [isSameChain, isDestinationUnsupported, selectedToken, stargateAddress, destinationChainId]);

  const {
    data: baseQuoteSendData,
    isLoading: isBaseQuoteSendLoading,
    error: baseQuoteSendError,
  } = useQuoteSendNativeFeeWithGasLimit({
    sendParams: baseSendParams,
    fromStargateAddress: stargateAddress,
    fromChainId: chainId,
    toChainId: destinationChainId,
    fromTokenAddress: selectedToken?.address,
    isBaseQuote: true,
  });

  const quoteSendNativeFee = quoteSendData?.nativeFee;

  const hasCrossChainQuoteError =
    quoteOftError !== undefined || quoteSendError !== undefined || baseQuoteSendError !== undefined;

  const { isPaused: isDestinationPoolPaused, isLoading: isDestinationPoolStatusLoading } = useIsStargatePoolPaused(
    isSameChain || isDestinationUnsupported || selectedToken === undefined
      ? undefined
      : getMappedTokenId(chainId as SettlementChainId, selectedToken.address, destinationChainId as SourceChainId),
    chainId
  );

  const isRouteUnavailable = useMemo(
    () =>
      [quoteOftError, quoteSendError, baseQuoteSendError].some((error) =>
        getIsRouteUnavailableError(error, selectedTokenMultichainId)
      ) || isDestinationPoolPaused,
    [quoteOftError, quoteSendError, baseQuoteSendError, isDestinationPoolPaused, selectedTokenMultichainId]
  );

  const { networkFee, networkFeeUsd, protocolFeeAmount, protocolFeeUsd } = useMultichainQuoteFeeUsd({
    quoteSendNativeFee: quoteSendNativeFee ?? baseQuoteSendData?.nativeFee,
    quoteOft,
    unwrappedTokenAddress: selectedToken?.address,
    sourceChainId: chainId,
    targetChainId: destinationChainId,
    initialTxGasLimit: quoteSendData?.gasLimit ?? baseQuoteSendData?.gasLimit,
    waitForTxGasLimit: true,
  });

  const approvalTokens = useMemo(
    () =>
      !isSameChain && selectedToken && !selectedToken.isNative && amount !== undefined
        ? [{ tokenAddress: selectedToken.address, amount }]
        : [],
    [isSameChain, selectedToken, amount]
  );

  const { needsApproval, isApproving, isAllowanceLoaded, handleApprove } = useTokenApproval({
    chainId,
    spenderAddress: stargateAddress,
    tokens: approvalTokens,
    skip: isSameChain || isDestinationUnsupported || selectedToken?.isNative || stargateAddress === undefined,
    metric: { flow: "gmxAccountSend" },
  });

  const gasPrice = useGasPrice(chainId);

  const sameChainNetworkFeeAsyncResult = useThrottledAsync(
    async ({ params }) => {
      const client = getPublicClientWithRpc(params.chainId);

      const gas = await client.estimateGas({
        account: params.account,
        to: params.to,
        value: params.value,
        data: params.data,
      });

      return applyGasLimitBuffer(gas);
    },
    {
      params:
        isSameChain && selectedToken !== undefined && account !== undefined
          ? selectedToken.isNative
            ? {
                chainId,
                account,
                to: isAddress(recipient) ? recipient : account,
                value: 1n,
                data: undefined,
              }
            : {
                chainId,
                account,
                to: selectedToken.address as Address,
                value: 0n,
                data: encodeFunctionData({
                  abi: abis.ERC20,
                  functionName: "transfer",
                  args: [
                    isAddress(recipient) ? recipient : account,
                    bigMath.min(amount ?? walletBalance ?? 0n, walletBalance ?? 0n),
                  ],
                }),
              }
          : undefined,
    }
  );

  const sameChainNetworkFeeDetails = useMemo(
    () =>
      calculateNetworkFeeDetails({
        gasLimit: sameChainNetworkFeeAsyncResult.data,
        gasPrice,
        tokensData,
      }),
    [sameChainNetworkFeeAsyncResult.data, gasPrice, tokensData]
  );

  const fallbackSameChainNetworkFee =
    gasPrice !== undefined ? applyGasLimitBuffer(NATIVE_TOKEN_TRANSFER_GAS_LIMIT) * gasPrice : undefined;

  const { expressOrdersEnabled, gasPaymentTokenAddress } = useSettings();

  const { formattedMaxAvailableAmount, formattedKeepGasAmount, maxAvailableAmount, maxActions } = useMaxAvailableAmount(
    {
      fromToken: selectedToken,
      fromTokenBalance: walletBalance,
      fromTokenAmount: amount,
      isLoading: selectedToken?.isNative
        ? isSameChain
          ? fallbackSameChainNetworkFee === undefined
          : networkFee === undefined && !hasCrossChainQuoteError
        : false,
      feeToken: nativeToken,
      feeTokenAmount: selectedToken?.isNative
        ? isSameChain
          ? sameChainNetworkFeeDetails?.amount
          : networkFee
        : undefined,
      fallbackFeeTokenAmount: isSameChain && selectedToken?.isNative ? fallbackSameChainNetworkFee : undefined,
      reserveToken: expressOrdersEnabled ? getByKey(tokensData, gasPaymentTokenAddress) : undefined,
      isFeeEstimationFailed: !isSameChain && hasCrossChainQuoteError,
    }
  );

  const isInsufficientBalance = amount !== undefined && walletBalance !== undefined && amount > walletBalance;

  const sendNetworkFee = isSameChain ? sameChainNetworkFeeDetails?.amount : networkFee;

  const isInsufficientNativeBalance =
    nativeToken?.walletBalance !== undefined &&
    sendNetworkFee !== undefined &&
    sendNetworkFee + (selectedToken?.isNative ? amount ?? 0n : 0n) > nativeToken.walletBalance;

  const nextWalletBalanceUsd =
    !isInsufficientBalance && walletBalanceUsd !== undefined && amountUsd !== undefined
      ? walletBalanceUsd - amountUsd
      : undefined;

  const handleMaxClick = useCallback(() => {
    if (!isSubmitting && maxAvailableAmount > 0n) {
      setInputValue(formattedMaxAvailableAmount);
    }
  }, [isSubmitting, maxAvailableAmount, formattedMaxAvailableAmount]);

  const handleKeepGasClick = useCallback(() => {
    if (!isSubmitting && formattedKeepGasAmount !== undefined) {
      setInputValue(formattedKeepGasAmount);
    }
  }, [isSubmitting, formattedKeepGasAmount]);

  const isMounted = useMountedState();
  // Any change cancels a pending send for good, even if the value comes back (account A -> B -> A)
  const sendGenerationRef = useRef(0);
  useLayoutEffect(() => {
    sendGenerationRef.current++;
  }, [account, chainId, selectedTokenAddress, destinationChainId, recipient, amount, isVisibleOrView]);
  const createSendValidator = useCallback(() => {
    const generation = sendGenerationRef.current;
    return () => {
      if (!isMounted() || sendGenerationRef.current !== generation) {
        throw new TransactionCancelledError();
      }
    };
  }, [isMounted]);

  const handleSameChainSend = useCallback(async () => {
    if (
      selectedToken === undefined ||
      account === undefined ||
      amount === undefined ||
      amount <= 0n ||
      !isAddress(recipient)
    ) {
      return;
    }

    setIsSubmitting(true);
    const validateSend = createSendValidator();

    try {
      const send = async (signer: WalletSigner) => {
        validateSend();
        const to = selectedToken.isNative ? recipient : selectedToken.address;
        const value = selectedToken.isNative ? amount : 0n;
        const callData = selectedToken.isNative
          ? "0x"
          : encodeFunctionData({
              abi: abis.ERC20,
              functionName: "transfer",
              args: [recipient as Address, amount],
            });

        await sendWalletTransaction({ chainId, signer, to, callData, value, validateBeforeSend: validateSend });
      };
      await wrapChainAction(chainId, setSettlementChainId, send, validateSend);

      helperToast.success(t`Sent`);
      if (isMounted()) setIsVisibleOrView("main");
    } catch (error) {
      if (isTransactionCancelledError(error)) return;
      helperToast.error(t`Send failed`);
    } finally {
      setIsSubmitting(false);
    }
  }, [
    account,
    amount,
    chainId,
    isMounted,
    recipient,
    selectedToken,
    setIsVisibleOrView,
    setSettlementChainId,
    createSendValidator,
  ]);

  const handleCrossChainSend = useCallback(async () => {
    if (
      selectedToken === undefined ||
      account === undefined ||
      amount === undefined ||
      amount <= 0n ||
      !isAddress(recipient) ||
      stargateAddress === undefined ||
      sendParamsWithSlippage === undefined ||
      quoteSendNativeFee === undefined
    ) {
      return;
    }

    setIsSubmitting(true);
    const validateSend = createSendValidator();

    try {
      let sourceTxHash: string | undefined;

      const send = async (signer: WalletSigner) => {
        validateSend();
        const result = await sendCrossChainDepositTxn({
          chainId: chainId as SourceChainId,
          signer,
          tokenAddress: selectedToken.address,
          stargateAddress,
          amount,
          quoteSendNativeFee,
          sendParams: sendParamsWithSlippage,
          account,
          validateBeforeSend: validateSend,
        });

        sourceTxHash = result.transactionHash;
      };
      await wrapChainAction(chainId, setSettlementChainId, send, validateSend);

      if (sourceTxHash !== undefined) {
        showWalletCrossChainSendStatusToast({
          sourceChainId: chainId,
          destinationChainId,
          token: selectedToken,
          amount,
          txHash: sourceTxHash,
        });
      } else {
        helperToast.success(t`Sent`);
      }

      if (isMounted()) setIsVisibleOrView("main");
    } catch (error) {
      if (isTransactionCancelledError(error)) return;
      helperToast.error(t`Send failed`);
    } finally {
      setIsSubmitting(false);
    }
  }, [
    account,
    amount,
    chainId,
    destinationChainId,
    isMounted,
    quoteSendNativeFee,
    recipient,
    selectedToken,
    sendParamsWithSlippage,
    setIsVisibleOrView,
    setSettlementChainId,
    stargateAddress,
    createSendValidator,
  ]);

  const handleSend = useCallback(() => {
    if (isSameChain) {
      void handleSameChainSend();
    } else {
      void handleCrossChainSend();
    }
  }, [isSameChain, handleSameChainSend, handleCrossChainSend]);

  const networkItemDisabledMessage = useCallback(
    (option: SendNetworkOption) => t`Sending ${selectedToken?.symbol} to ${option.name} is not supported`,
    [selectedToken?.symbol]
  );

  const isTestnet = isTestnetChain(chainId);

  const estimatedTimeValue = useMemo(() => {
    if (isSameChain) {
      return <Trans>Instant</Trans>;
    }

    if (isDestinationUnsupported || isRouteUnavailable) {
      return "-";
    }

    if (amount === undefined || amount === 0n) {
      return "...";
    }

    return isTestnet ? <Trans>1m 40s</Trans> : <Trans>20s</Trans>;
  }, [isSameChain, isDestinationUnsupported, isRouteUnavailable, amount, isTestnet]);

  const isNetworkFeeLoading = isSameChain
    ? sameChainNetworkFeeDetails === undefined && sameChainNetworkFeeAsyncResult.error === undefined
    : isQuoteOftLoading || isQuoteSendLoading || isBaseQuoteSendLoading;

  const networkFeeValue = useMemo(() => {
    if (isSameChain) {
      if (sameChainNetworkFeeDetails === undefined) {
        return sameChainNetworkFeeAsyncResult.error !== undefined ? "-" : "...";
      }

      return (
        <NetworkFeeValue
          amount={sameChainNetworkFeeDetails.amount}
          decimals={sameChainNetworkFeeDetails.decimals}
          usd={sameChainNetworkFeeDetails.usd}
          symbol={sameChainNetworkFeeDetails.symbol}
          source={WALLET_NETWORK_FEE_SOURCE}
          isExpress={false}
        />
      );
    }

    if (isDestinationUnsupported || isRouteUnavailable) {
      return "-";
    }

    if (networkFee === undefined || networkFeeUsd === undefined || nativeToken === undefined) {
      if (hasCrossChainQuoteError) {
        return "-";
      }

      return "...";
    }

    return (
      <NetworkFeeValue
        amount={networkFee}
        decimals={nativeToken.decimals}
        usd={networkFeeUsd}
        symbol={nativeToken.symbol}
        source={WALLET_NETWORK_FEE_SOURCE}
        isExpress={false}
      />
    );
  }, [
    isSameChain,
    sameChainNetworkFeeDetails,
    sameChainNetworkFeeAsyncResult.error,
    isDestinationUnsupported,
    isRouteUnavailable,
    networkFee,
    networkFeeUsd,
    nativeToken,
    hasCrossChainQuoteError,
  ]);

  const isSendFeeLoading = !isSameChain && (isQuoteOftLoading || isQuoteSendLoading || isBaseQuoteSendLoading);

  const sendFeeValue = useMemo(() => {
    if (isSameChain) {
      return <Trans>No fee</Trans>;
    }

    if (isDestinationUnsupported || isRouteUnavailable) {
      return "-";
    }

    if (protocolFeeAmount === undefined || selectedToken?.decimals === undefined) {
      if (hasCrossChainQuoteError) {
        return "-";
      }

      return "...";
    }

    return (
      <AmountWithUsdBalance
        className="leading-1"
        amount={-protocolFeeAmount}
        decimals={selectedToken.decimals}
        usd={protocolFeeUsd === undefined ? undefined : -protocolFeeUsd}
        symbol={selectedToken.symbol}
      />
    );
  }, [
    isSameChain,
    isDestinationUnsupported,
    isRouteUnavailable,
    protocolFeeAmount,
    selectedToken?.decimals,
    selectedToken?.symbol,
    protocolFeeUsd,
    hasCrossChainQuoteError,
  ]);

  const tokenSymbol = selectedToken?.symbol;
  const destinationNetworkName = getChainName(destinationChainId);

  let buttonState: { text: ReactNode; disabled?: boolean; onClick?: () => void } = {
    text: t`Send`,
    onClick: handleSend,
  };

  if (isSubmitting) {
    buttonState = { text: t`Sending...`, disabled: true };
  } else if (selectedToken === undefined) {
    buttonState = { text: t`Select token`, disabled: true };
  } else if (isDestinationUnsupported) {
    buttonState = {
      text: t`Sending ${selectedToken.symbol} to ${getChainName(destinationChainId)} is not supported`,
      disabled: true,
    };
  } else if (isRouteUnavailable && !isApproving) {
    buttonState = { text: t`Route temporarily unavailable`, disabled: true };
  } else if (recipient === "") {
    buttonState = { text: t`Enter recipient address`, disabled: true };
  } else if (!isRecipientValid) {
    buttonState = { text: t`Invalid recipient address`, disabled: true };
  } else if (isInputEmpty) {
    buttonState = { text: t`Enter amount`, disabled: true };
  } else if (isInsufficientBalance) {
    buttonState = { text: t`Insufficient balance`, disabled: true };
  } else if (isInsufficientNativeBalance) {
    buttonState = {
      text: getInsufficientFeeButtonMessage({
        tokenSymbol: getNativeToken(chainId).symbol,
        feeSource: WALLET_NETWORK_FEE_SOURCE,
      }),
      disabled: true,
    };
  } else if (!isSameChain) {
    if (isAboveLimit || isBelowLimit) {
      buttonState = { text: t`Send`, disabled: true };
    } else if (isApproving) {
      buttonState = { text: t`Approving...`, disabled: true };
    } else if (
      needsApproval &&
      (sendParamsWithSlippage === undefined || quoteSendNativeFee === undefined || isDestinationPoolStatusLoading)
    ) {
      buttonState = { text: t`Approve ${selectedToken.symbol}`, disabled: true };
    } else if (needsApproval) {
      buttonState = { text: t`Approve ${selectedToken.symbol}`, onClick: handleApprove };
    } else if (
      !isAllowanceLoaded ||
      sendParamsWithSlippage === undefined ||
      quoteSendNativeFee === undefined ||
      isDestinationPoolStatusLoading
    ) {
      buttonState = { text: t`Send`, disabled: true };
    }
  }

  return (
    <div className="flex grow flex-col overflow-y-auto p-adaptive">
      <div className="flex flex-col gap-[--padding-adaptive]">
        <div className="flex flex-col gap-6">
          <div className="text-body-medium text-typography-secondary">
            <Trans>Asset</Trans>
          </div>
          <DropdownSelector
            disabled={isSubmitting}
            value={selectedTokenAddress}
            onChange={setSelectedTokenAddress}
            placeholder={t`Select token`}
            button={
              selectedTokenAddress && selectedToken ? (
                <div className="flex items-center gap-8">
                  <TokenIcon symbol={selectedToken.symbol} displaySize={20} />
                  <span>{selectedToken.symbol}</span>
                </div>
              ) : undefined
            }
            options={tokenOptions}
            item={SendAssetItem}
            itemKey={sendAssetItemKey}
          />
        </div>

        <div className="flex flex-col gap-6">
          <div className="text-body-medium text-typography-secondary">
            <Trans>Network</Trans>
          </div>
          <DropdownSelector
            disabled={isSubmitting}
            value={destinationChainId}
            onChange={(value) => setSelectedNetwork(Number(value))}
            placeholder={t`Select network`}
            button={
              <div className="flex items-center gap-8">
                <img
                  src={CHAIN_ID_TO_NETWORK_ICON[destinationChainId]}
                  alt={getChainName(destinationChainId)}
                  className="size-20"
                />
                <span className="text-16 leading-base">{getChainName(destinationChainId)}</span>
              </div>
            }
            options={networkOptions}
            item={NetworkItem}
            itemKey={networkItemKey}
            itemDisabled={networkItemDisabled}
            itemDisabledMessage={networkItemDisabledMessage}
          />
        </div>

        <div className="flex flex-col gap-6">
          <div className="text-body-medium text-typography-secondary">
            <Trans>Recipient address</Trans>
          </div>
          <input
            type="text"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value.trim())}
            disabled={isSubmitting}
            spellCheck={false}
            autoComplete="off"
            placeholder="0x..."
            className="w-full rounded-8 border border-slate-800 bg-slate-800 px-14 py-13 text-16 leading-base
                       outline-none placeholder:text-typography-secondary focus-within:border-blue-300 hover:bg-fill-surfaceElevatedHover"
          />
        </div>

        <div className="flex flex-col gap-6">
          <div className="text-body-medium flex items-center justify-between text-typography-secondary">
            <Trans>Amount</Trans>
            {selectedToken !== undefined && walletBalance !== undefined && (
              <div className="flex items-center gap-8">
                {walletBalance > 0n && (
                  <MaxActions qa="send" state={maxActions} onMax={handleMaxClick} onKeepGas={handleKeepGasClick} />
                )}
                <button type="button" onClick={handleMaxClick} disabled={isSubmitting}>
                  <Trans>Available:</Trans>{" "}
                  <Amount
                    className="text-typography-primary"
                    amount={walletBalance}
                    decimals={selectedToken.decimals}
                    isStable={selectedToken.isStable}
                    symbol={selectedToken.symbol}
                  />
                </button>
              </div>
            )}
          </div>
          <div className="relative text-16 leading-base">
            <NumberInput
              isDisabled={isSubmitting}
              value={inputValue}
              onValueChange={(e) => setInputValue(e.target.value)}
              className="w-full rounded-8 border border-slate-800 bg-slate-800 py-13 pl-14 pr-96 text-16 leading-base
                         focus-within:border-blue-300 hover:bg-fill-surfaceElevatedHover"
              placeholder="0.00"
              maxDecimals={selectedToken?.decimals}
            />
            <div className="pointer-events-none absolute right-14 top-1/2 flex -translate-y-1/2 items-center gap-8">
              <span className="text-typography-secondary">{selectedToken?.symbol}</span>
            </div>
          </div>
          <div className="text-body-medium text-typography-secondary numbers">
            <UsdValue usd={amountUsd ?? 0n} />
          </div>
        </div>
      </div>

      {!isSameChain && !isInsufficientBalance && (
        <>
          {isAboveLimit && (
            <AlertInfoCard type="error" className="my-4" hideClose>
              <div>
                <Trans>
                  Amount exceeds the transfer limit. Try an amount smaller than{" "}
                  <span className="numbers">{upperLimitFormatted}</span>.
                </Trans>
              </div>
            </AlertInfoCard>
          )}
          {isBelowLimit && (
            <AlertInfoCard type="error" className="my-4" hideClose>
              <div>
                <Trans>
                  Amount is below the transfer limit. Try an amount larger than{" "}
                  <span className="numbers">{lowerLimitFormatted}</span>.
                </Trans>
              </div>
            </AlertInfoCard>
          )}
        </>
      )}

      <div className="h-32 shrink-0 grow" />

      {selectedTokenAddress && (
        <div className="mb-16 flex flex-col gap-10">
          <SyntheticsInfoRow
            label={<Trans>Estimated time</Trans>}
            valueClassName="numbers"
            value={estimatedTimeValue}
          />
          <SyntheticsInfoRow
            label={<Trans>Network fee</Trans>}
            labelClassName="whitespace-nowrap"
            value={isNetworkFeeLoading ? valueSkeleton : networkFeeValue}
          />
          <SyntheticsInfoRow label={<Trans>Send fee</Trans>} value={isSendFeeLoading ? valueSkeleton : sendFeeValue} />
          <SyntheticsInfoRow
            label={<Trans>Wallet balance</Trans>}
            value={
              <ValueTransition
                from={formatUsdParts(walletBalanceUsd)}
                to={isRouteUnavailable ? undefined : formatUsdParts(nextWalletBalanceUsd)}
              />
            }
          />
        </div>
      )}

      {isRouteUnavailable && (
        <AlertInfoCard type="error" className="mb-16" hideClose>
          {selectedTokenMultichainId?.isStandardOft ? (
            <Trans>
              USDT0 isn't accepting {tokenSymbol} transfers to {destinationNetworkName} right now. Try another asset.
            </Trans>
          ) : (
            <Trans>
              Stargate isn't accepting {tokenSymbol} transfers to {destinationNetworkName} right now. Try another asset.
            </Trans>
          )}
        </AlertInfoCard>
      )}

      <Button
        variant="primary-action"
        className="w-full shrink-0"
        onClick={buttonState.onClick}
        disabled={buttonState.disabled}
      >
        {buttonState.text}
      </Button>
    </div>
  );
}

function SendAssetItem({ option }: { option: TokenData }) {
  return (
    <div className="flex items-center justify-between gap-8">
      <div className="flex gap-8">
        <TokenIcon symbol={option.symbol} displaySize={20} />
        <span>
          {option.symbol} <span className="text-body-small text-typography-secondary">{option.name}</span>
        </span>
      </div>
      <Amount
        className="text-typography-primary"
        amount={option.walletBalance !== undefined && option.walletBalance > 0n ? option.walletBalance : undefined}
        decimals={option.decimals}
        isStable={option.isStable}
        emptyValue="-"
      />
    </div>
  );
}

function sendAssetItemKey(option: TokenData) {
  return option.address;
}

function networkItemKey(option: SendNetworkOption) {
  return option.id;
}

function networkItemDisabled(option: SendNetworkOption): boolean {
  return !!option.disabled;
}

function NetworkItem({ option }: { option: SendNetworkOption }) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-8">
        <img src={CHAIN_ID_TO_NETWORK_ICON[option.id as AnyChainId]} alt={option.name} className="size-20" />
        <span className="text-body-large">{option.name}</span>
      </div>
    </div>
  );
}
