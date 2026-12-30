import { t } from "@lingui/macro";
import cx from "classnames";
import mapValues from "lodash/mapValues";
import { useCallback, useEffect, useMemo } from "react";

import { AVALANCHE } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import {
  DEBUG_PAXOS_TRANSIT_FORCE_BUY_USDG_HINT_KEY,
  DEBUG_PAXOS_TRANSIT_IGNORE_WHITELIST_KEY,
  DEBUG_PAXOS_TRANSIT_THRESHOLD_USD_KEY,
  DEBUG_PAXOS_TRANSIT_MOCK_KEY,
} from "config/localStorage";
import { isSourceChain } from "config/multichain";
import { isDepositDisabledMarket } from "config/static/markets";
import {
  usePoolsDetailsFirstTokenAddress,
  usePoolsDetailsFirstTokenInputValue,
  usePoolsDetailsMarketOrGlvTokenInputValue,
  usePoolsDetailsPaySource,
  usePoolsDetailsSecondTokenAddress,
  usePoolsDetailsSecondTokenInputValue,
} from "context/PoolsDetailsContext/hooks";
import {
  PLATFORM_TOKEN_DECIMALS,
  selectPoolsDetailsDirectDepositAccess,
  selectPoolsDetailsFirstTokenAmount,
  selectPoolsDetailsFirstTokenData,
  selectPoolsDetailsFlags,
  selectPoolsDetailsGlvInfo,
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsGlvTokenData,
  selectPoolsDetailsHasNeitherUsdcNorUsdg,
  selectPoolsDetailsIsCrossChainMarket,
  selectPoolsDetailsIsDirectDepositBlocked,
  selectPoolsDetailsIsMarketClosed,
  selectPoolsDetailsIsMarketTokenDeposit,
  selectPoolsDetailsMarketInfo,
  selectPoolsDetailsMarketOrGlvTokenAmount,
  selectPoolsDetailsMarketOrGlvTokenData,
  selectPoolsDetailsMarketTokenData,
  selectPoolsDetailsMarketTokensData,
  selectPoolsDetailsPaySource,
  selectPoolsDetailsSecondTokenAmount,
  selectPoolsDetailsSecondTokenData,
  selectPoolsDetailsSelectedMarketAddressForGlv,
  selectPoolsDetailsSetFocusedInput,
  selectPoolsDetailsSetGlvOrMarketAddress,
  selectPoolsDetailsSetIsFirstTokenPinned,
  selectPoolsDetailsSetIsMarketForGlvSelectedManually,
  selectPoolsDetailsSetSelectedMarketAddressForGlv,
  selectPoolsDetailsTradeTokensDataWithSourceChainBalances,
} from "context/PoolsDetailsContext/selectors";
import { selectDepositWithdrawalAmounts } from "context/PoolsDetailsContext/selectors/selectDepositWithdrawalAmounts";
import { selectMultichainMarketTokenBalances } from "context/PoolsDetailsContext/selectors/selectMultichainMarketTokenBalances";
import { selectPoolsDetailsTokenOptions } from "context/PoolsDetailsContext/selectors/selectPoolsDetailsTokenOptions";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  selectGmxAccountGasPaymentToken,
  selectIsGmxAccountTradingPaused,
  selectSettlementChainGasPaymentToken,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccount,
  selectGlvAndMarketsInfoData,
  selectL1ExpressOrderGasReference,
  selectMarketsInfoData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectShowDebugValues } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { paySourceToTokenBalanceType } from "domain/multichain/paySourceToTokenBalanceType";
import { toastEnableExpress } from "domain/multichain/toastEnableExpress";
import { useGasLimits, useGasPrice } from "domain/synthetics/fees";
import { getExpressExecutionFeeAmount, getExpressGasPrice } from "domain/synthetics/fees/utils/executionFee";
import useUiFeeFactorRequest from "domain/synthetics/fees/utils/useUiFeeFactor";
import type { GmPaySource } from "domain/synthetics/markets/types";
import {
  getAvailableUsdLiquidityForCollateral,
  getGlvOrMarketAddress,
  getGlvOrMarketIconSymbol,
  getMarketIndexName,
  getTokenPoolType,
} from "domain/synthetics/markets/utils";
import { convertToTokenAmount, convertToUsd, getBalanceByBalanceType, getMidPrice } from "domain/synthetics/tokens";
import useSortedPoolsWithIndexToken from "domain/synthetics/trade/useSortedPoolsWithIndexToken";
import { ERC20Address, NativeTokenSupportedAddress } from "domain/tokens";
import { useMaxAvailableAmount } from "domain/tokens/useMaxAvailableAmount";
import { useChainId } from "lib/chains";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { formatAmountFree, formatBalanceAmount, parseValue } from "lib/numbers";
import { getByKey } from "lib/objects";
import { useAttentionHighlight } from "lib/useAttentionHighlight";
import { switchNetwork } from "lib/wallets";
import { useWalletCanSignTypedData } from "lib/wallets/useWalletSessionChains";
import { GMX_ACCOUNT_PSEUDO_CHAIN_ID, type AnyChainId, type GmxAccountPseudoChainId } from "sdk/configs/chains";
import { getRelayerFeeToken } from "sdk/configs/express";
import { MARKETS } from "sdk/configs/markets";
import { convertTokenAddress, getToken, NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { estimateDepositOraclePriceCount } from "sdk/utils/fees/estimateOraclePriceCount";
import {
  estimateBatchMinGasPaymentTokenAmount,
  estimateExecuteDepositGasLimit,
  getExecutionFee,
} from "sdk/utils/fees/executionFee";

import Button from "components/Button/Button";
import BuyInputSection from "components/BuyInputSection/BuyInputSection";
import { GmxAccountTradingPausedNotice } from "components/GmxAccountTradingPausedNotice/GmxAccountTradingPausedNotice";
import { MarketClosedBadge } from "components/MarketClosedBadge/MarketClosedBadge";
import { useBestGmPoolAddressForGlv } from "components/MarketStats/hooks/useBestGmPoolForGlv";
import { usePageEnter } from "components/Modal/useModalKeyboard";
import { UsdValue } from "components/NumericValue/UsdValue";
import { SwitchToSettlementChainButtons } from "components/SwitchToSettlementChain/SwitchToSettlementChainButtons";
import { SwitchToSettlementChainWarning } from "components/SwitchToSettlementChain/SwitchToSettlementChainWarning";
import TokenIcon from "components/TokenIcon/TokenIcon";
import TokenWithIcon from "components/TokenIcon/TokenWithIcon";
import { MultichainMarketTokenSelector } from "components/TokenSelector/MultichainMarketTokenSelector";
import { MultichainTokenSelectorForLp } from "components/TokenSelector/MultichainTokenSelectorForLp";
import TokenSelector from "components/TokenSelector/TokenSelector";
import StandardTooltip from "components/Tooltip/StandardTooltip";

import { GmSwapBoxPoolRow } from "../GmSwapBoxPoolRow";
import { GmSwapWarningsRow } from "../GmSwapWarningsRow";
import { SelectedPoolLabel } from "../SelectedPool";
import { useGmWarningState } from "../useGmWarningState";
import { ConversionRouteSelector } from "./ConversionRouteSelector";
import { InfoRows } from "./InfoRows";
import { PaxosMintNote } from "./PaxosMintNote";
import { PaxosTransitDebugCard } from "./PaxosTransitDebugCard";
import { PaxosTransitExecutionRows } from "./PaxosTransitExecutionRows";
import { useDepositWithdrawalFees } from "./useDepositWithdrawalFees";
import { useGmNetworkFeeDetails } from "./useGmNetworkFeeDetails";
import { type SubmitButtonState, useGmSwapSubmitState } from "./useGmSwapSubmitState";
import { usePaxosTransitState } from "./usePaxosTransitState";
import { useTechnicalFees } from "./useTechnicalFeesAsyncResult";
import { useUpdateInputAmounts } from "./useUpdateInputAmounts";
import { useUpdateTokens } from "./useUpdateTokens";

export function GmSwapBoxDepositWithdrawal() {
  const {
    allowGlvOnlyGmDeposits,
    shouldDisableValidationForTesting,
    expressOrdersEnabled,
    setExpressOrdersEnabled,
    setIsSettingsVisible,
  } = useSettings();
  const { chainId, srcChainId } = useChainId();

  const gasLimits = useGasLimits(chainId);
  const gasPrice = useGasPrice(chainId);
  const { uiFeeFactor } = useUiFeeFactorRequest(chainId);

  const { isDeposit, isWithdrawal, isPair, isSingle } = useSelector(selectPoolsDetailsFlags);

  const selectedGlvOrMarketAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const setGlvOrMarketAddress = useSelector(selectPoolsDetailsSetGlvOrMarketAddress);
  const selectedMarketForGlv = useSelector(selectPoolsDetailsSelectedMarketAddressForGlv);
  const setSelectedMarketAddressForGlv = useSelector(selectPoolsDetailsSetSelectedMarketAddressForGlv);
  const setIsMarketForGlvSelectedManually = useSelector(selectPoolsDetailsSetIsMarketForGlvSelectedManually);
  const setIsFirstTokenPinned = useSelector(selectPoolsDetailsSetIsFirstTokenPinned);

  const [firstTokenAddress, setFirstTokenAddress] = usePoolsDetailsFirstTokenAddress();
  const [secondTokenAddress] = usePoolsDetailsSecondTokenAddress();

  const [paySource, setPaySource] = usePoolsDetailsPaySource();
  const [firstTokenInputValue, setFirstTokenInputValue] = usePoolsDetailsFirstTokenInputValue();
  const [secondTokenInputValue, setSecondTokenInputValue] = usePoolsDetailsSecondTokenInputValue();
  const [marketOrGlvTokenInputValue, setMarketOrGlvTokenInputValue] = usePoolsDetailsMarketOrGlvTokenInputValue();
  const setFocusedInput = useSelector(selectPoolsDetailsSetFocusedInput);

  const resetInputs = useCallback(() => {
    setFirstTokenInputValue("");
    setSecondTokenInputValue("");
    setMarketOrGlvTokenInputValue("");
  }, [setFirstTokenInputValue, setMarketOrGlvTokenInputValue, setSecondTokenInputValue]);

  const account = useSelector(selectAccount);
  const glvAndMarketsInfoData = useSelector(selectGlvAndMarketsInfoData);
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const marketTokensData = useSelector(selectPoolsDetailsMarketTokensData);
  const isMarketClosed = useSelector(selectPoolsDetailsIsMarketClosed);
  const marketInfo = useSelector(selectPoolsDetailsMarketInfo);
  const glvInfo = useSelector(selectPoolsDetailsGlvInfo);
  const directDepositAccess = useSelector(selectPoolsDetailsDirectDepositAccess);
  const isDirectDepositBlocked = useSelector(selectPoolsDetailsIsDirectDepositBlocked);
  const glvOrMarketInfo = glvInfo ?? marketInfo;

  const tradeTokensData = useSelector(selectPoolsDetailsTradeTokensDataWithSourceChainBalances);
  const isMarketTransferrableToSourceChain = useSelector(selectPoolsDetailsIsCrossChainMarket);
  const firstToken = useSelector(selectPoolsDetailsFirstTokenData);
  const secondToken = useSelector(selectPoolsDetailsSecondTokenData);
  const marketToken = useSelector(selectPoolsDetailsMarketTokenData);
  const glvToken = useSelector(selectPoolsDetailsGlvTokenData);
  const marketOrGlvTokenData = useSelector(selectPoolsDetailsMarketOrGlvTokenData);
  const nativeToken = getByKey(tradeTokensData, NATIVE_TOKEN_ADDRESS);

  const firstTokenAmount = useSelector(selectPoolsDetailsFirstTokenAmount);
  const secondTokenAmount = useSelector(selectPoolsDetailsSecondTokenAmount);
  const marketOrGlvTokenAmount = useSelector(selectPoolsDetailsMarketOrGlvTokenAmount);

  const multichainMarketTokensBalances = useSelector(selectMultichainMarketTokenBalances);
  const multichainMarketTokenBalances = selectedGlvOrMarketAddress
    ? multichainMarketTokensBalances[selectedGlvOrMarketAddress]
    : undefined;

  const marketTokenBalancesData: Partial<Record<AnyChainId | GmxAccountPseudoChainId, bigint>> = useMemo(
    () =>
      multichainMarketTokenBalances?.balances
        ? mapValues(multichainMarketTokenBalances.balances, (data) => data?.balance)
        : {},
    [multichainMarketTokenBalances?.balances]
  );

  const { marketsInfo: sortedGlvOrMarketsInfoByIndexToken } = useSortedPoolsWithIndexToken(
    glvAndMarketsInfoData,
    marketTokensData
  );

  const indexName = useMemo(() => marketInfo && getMarketIndexName(marketInfo), [marketInfo]);

  const tokenOptions = useSelector(selectPoolsDetailsTokenOptions);

  const secondTokenUsd = convertToUsd(
    secondTokenAmount,
    secondToken?.decimals,
    isDeposit ? secondToken?.prices?.minPrice : secondToken?.prices?.maxPrice
  );

  const { longCollateralLiquidityUsd, shortCollateralLiquidityUsd } = useMemo(() => {
    if (!marketInfo) {
      return {};
    }

    return {
      longCollateralLiquidityUsd: getAvailableUsdLiquidityForCollateral(marketInfo, true),
      shortCollateralLiquidityUsd: getAvailableUsdLiquidityForCollateral(marketInfo, false),
    };
  }, [marketInfo]);

  const isMarketTokenDeposit = useSelector(selectPoolsDetailsIsMarketTokenDeposit);

  const amounts = useSelector(selectDepositWithdrawalAmounts);

  const { data: technicalFees, error: technicalFeesError } = useTechnicalFees();

  const showDebugValues = useSelector(selectShowDebugValues);
  const [isTransitWhitelistIgnored, setIsTransitWhitelistIgnored] = useLocalStorageSerializeKey(
    DEBUG_PAXOS_TRANSIT_IGNORE_WHITELIST_KEY,
    false
  );
  const [isTransitMocked, setIsTransitMocked] = useLocalStorageSerializeKey(DEBUG_PAXOS_TRANSIT_MOCK_KEY, false);
  const [isBuyUsdgHintForced, setIsBuyUsdgHintForced] = useLocalStorageSerializeKey(
    DEBUG_PAXOS_TRANSIT_FORCE_BUY_USDG_HINT_KEY,
    false
  );
  const [transitThresholdUsdInput, setTransitThresholdUsdInput] = useLocalStorageSerializeKey(
    DEBUG_PAXOS_TRANSIT_THRESHOLD_USD_KEY,
    ""
  );
  const transitState = usePaxosTransitState({
    isWhitelistIgnored: showDebugValues && Boolean(isTransitWhitelistIgnored),
    thresholdUsdOverride:
      showDebugValues && transitThresholdUsdInput ? parseValue(transitThresholdUsdInput, USD_DECIMALS) : undefined,
    isMocked: showDebugValues && Boolean(isTransitMocked),
    shouldDisableValidation: shouldDisableValidationForTesting,
  });

  const hasNeitherUsdcNorUsdg = useSelector(selectPoolsDetailsHasNeitherUsdcNorUsdg);
  const isBuyUsdgHintForcedForDebug = showDebugValues && transitState.hasUsdgCollateral && Boolean(isBuyUsdgHintForced);
  const shouldShowWhitelistOnlyHint = directDepositAccess === "denied";
  const shouldShowBuyUsdgHint =
    isDeposit &&
    !isDirectDepositBlocked &&
    ((account !== undefined && hasNeitherUsdcNorUsdg) || isBuyUsdgHintForcedForDebug);

  const logicalFees = useDepositWithdrawalFees({
    amounts,
    chainId,
    gasLimits,
    isDeposit,
    tokensData: tradeTokensData,
    glvInfo,
    isMarketTokenDeposit,
    technicalFees,
    srcChainId,
    transitFeesUsd: transitState.isTransitRoute ? transitState.transitFeesUsd : undefined,
  });

  const allowGmDepositForTesting = allowGlvOnlyGmDeposits && !glvInfo;
  const { shouldShowWarning, shouldShowWarningForExecutionFee, shouldShowWarningForPosition } = useGmWarningState({
    logicalFees,
    isOperationDisabled:
      isDirectDepositBlocked ||
      (isDeposit &&
        !allowGmDepositForTesting &&
        marketInfo !== undefined &&
        isDepositDisabledMarket(chainId, marketInfo.marketTokenAddress)),
  });

  const shouldShowAvalancheGmxAccountWarning = paySource === "gmxAccount" && chainId === AVALANCHE && isDeposit;
  const isGmxAccountTradingPaused =
    useSelector(selectIsGmxAccountTradingPaused) && (paySource === "gmxAccount" || paySource === "sourceChain");

  const gmSwapSubmitState = useGmSwapSubmitState({
    allowGmDepositForTesting,
    logicalFees,
    technicalFees,
    technicalFeesError,
    shouldDisableValidation: shouldDisableValidationForTesting,
    longTokenLiquidityUsd: longCollateralLiquidityUsd,
    shortTokenLiquidityUsd: shortCollateralLiquidityUsd,
    marketsInfoData,
    glvAndMarketsInfoData,
    onSent: resetInputs,
  });

  const submitState = useMemo<SubmitButtonState>(
    () =>
      isMarketClosed && !transitState.isWithdrawalSent
        ? { text: t`Market closed`, disabled: true }
        : transitState.submitState ?? gmSwapSubmitState,
    [gmSwapSubmitState, isMarketClosed, transitState.isWithdrawalSent, transitState.submitState]
  );

  const transitUsdgStepUsd =
    transitState.usdgStepAmount !== undefined && transitState.usdgToken
      ? convertToUsd(
          transitState.usdgStepAmount,
          transitState.usdgToken.decimals,
          getMidPrice(transitState.usdgToken.prices)
        )
      : undefined;
  const isTransitSellStep2 = isWithdrawal && transitState.isTransitRoute;
  const isTransitBuyStep2 = isDeposit && transitState.isTransitRoute;
  const { sentSellAmountOut } = transitState;

  const firstTokenUsd = convertToUsd(
    sentSellAmountOut ?? firstTokenAmount,
    firstToken?.decimals,
    isDeposit ? firstToken?.prices?.minPrice : firstToken?.prices?.maxPrice
  );

  const settlementChainGasPaymentToken = useSelector(selectSettlementChainGasPaymentToken);
  const gmxAccountGasPaymentToken = useSelector(selectGmxAccountGasPaymentToken);
  const gasPaymentToken = paySource === "gmxAccount" ? gmxAccountGasPaymentToken : settlementChainGasPaymentToken;
  const networkFee = useGmNetworkFeeDetails({
    technicalFees,
    logicalNetworkFeeUsd: logicalFees?.logicalNetworkFee?.deltaUsd,
    srcChainId,
    tokensData: tradeTokensData,
    gasPaymentToken,
  });
  const gasPaymentTokenForMax = paySource === "gmxAccount" ? gasPaymentToken : nativeToken;
  const gasPaymentTokenAmountForMax = logicalFees?.logicalNetworkFee
    ? convertToTokenAmount(
        -logicalFees.logicalNetworkFee.deltaUsd,
        gasPaymentTokenForMax?.decimals,
        gasPaymentTokenForMax?.prices.minPrice
      )
    : undefined;

  const l1ExpressOrderGasReference = useSelector(selectL1ExpressOrderGasReference);
  const relayerFeeToken = getByKey(tradeTokensData, getRelayerFeeToken(chainId).address);

  const fallbackGasPaymentTokenAmountForMax = useMemo(() => {
    if (!gasLimits || gasPrice === undefined || !tradeTokensData) return undefined;
    const executionFee = getExecutionFee(
      chainId,
      gasLimits,
      tradeTokensData,
      estimateExecuteDepositGasLimit(gasLimits, { swapsCount: 0 }),
      gasPrice,
      estimateDepositOraclePriceCount(0)
    );
    if (!executionFee) return undefined;
    if (paySource !== "gmxAccount") return executionFee.feeTokenAmount;
    return gasPaymentToken && relayerFeeToken
      ? estimateBatchMinGasPaymentTokenAmount({
          chainId,
          gasPaymentToken,
          relayFeeToken: relayerFeeToken,
          isGmxAccount: true,
          gasPrice: getExpressGasPrice(chainId, gasPrice),
          gasLimits,
          l1Reference: l1ExpressOrderGasReference,
          tokensData: tradeTokensData,
          createOrdersCount: 1,
          updateOrdersCount: 0,
          cancelOrdersCount: 0,
          executionFeeAmount: getExpressExecutionFeeAmount(chainId, executionFee),
        })
      : undefined;
  }, [
    chainId,
    gasLimits,
    gasPrice,
    tradeTokensData,
    paySource,
    gasPaymentToken,
    relayerFeeToken,
    l1ExpressOrderGasReference,
  ]);

  const reserveTokenForMax =
    paySource === "gmxAccount"
      ? gmxAccountGasPaymentToken
      : paySource === "settlementChain" && expressOrdersEnabled
        ? settlementChainGasPaymentToken
        : undefined;

  const isDepositFeeLoading = (firstTokenAmount ?? 0n) > 0n && !technicalFees && !technicalFeesError;

  const balanceType = paySourceToTokenBalanceType(paySource);
  const marketOrGlvTokenBalance = getBalanceByBalanceType(marketOrGlvTokenData, balanceType);
  const firstTokenBalance = getBalanceByBalanceType(firstToken, balanceType);
  const secondTokenBalance = getBalanceByBalanceType(secondToken, balanceType);

  const firstTokenMaxDetails = useMaxAvailableAmount({
    fromToken: firstToken,
    fromTokenBalance: firstTokenBalance,
    fromTokenAmount: firstTokenAmount,
    isLoading: isDeposit && isDepositFeeLoading,
    srcChainId: paySource === "sourceChain" ? srcChainId : undefined,
    feeToken: isDeposit ? gasPaymentTokenForMax : undefined,
    feeTokenAmount: isDeposit ? gasPaymentTokenAmountForMax : undefined,
    fallbackFeeTokenAmount: isDeposit ? fallbackGasPaymentTokenAmountForMax : undefined,
    reserveToken: isDeposit ? reserveTokenForMax : undefined,
    isGmxAccount: paySource === "gmxAccount",
  });

  const secondTokenMaxDetails = useMaxAvailableAmount({
    fromToken: secondToken,
    fromTokenBalance: secondTokenBalance,
    fromTokenAmount: secondTokenAmount,
    isLoading: isDeposit && isDepositFeeLoading,
    srcChainId: paySource === "sourceChain" ? srcChainId : undefined,
    feeToken: isDeposit ? gasPaymentTokenForMax : undefined,
    feeTokenAmount: isDeposit ? gasPaymentTokenAmountForMax : undefined,
    fallbackFeeTokenAmount: isDeposit ? fallbackGasPaymentTokenAmountForMax : undefined,
    reserveToken: isDeposit ? reserveTokenForMax : undefined,
    isGmxAccount: paySource === "gmxAccount",
  });

  const marketTokenMaxDetails = useMaxAvailableAmount({
    fromToken: marketOrGlvTokenData,
    fromTokenBalance: marketOrGlvTokenBalance,
    fromTokenAmount: marketOrGlvTokenAmount,
    srcChainId: paySource === "sourceChain" ? srcChainId : undefined,
  });

  const receiveTokenUsd = glvInfo
    ? amounts?.glvTokenUsd ?? 0n
    : convertToUsd(
        marketOrGlvTokenAmount,
        marketToken?.decimals,
        isDeposit ? marketToken?.prices?.maxPrice : marketToken?.prices?.minPrice
      )!;

  const { ref: formRef, highlightClassName: submitHighlightClassName } = useAttentionHighlight<HTMLFormElement>(
    transitState.transitFillCount
  );

  // #region Callbacks
  const onFocusedCollateralInputChange = useCallback(
    (tokenAddress: string) => {
      // until a GLV picks its pool, its own tokens decide the side, so an amount typed meanwhile is not cleared
      const pool = marketInfo ?? glvInfo;

      if (!pool) {
        return;
      }

      if (pool.isSameCollaterals) {
        setFocusedInput("first");
        return;
      }

      if (getTokenPoolType(pool, tokenAddress) === "long") {
        setFocusedInput("first");
      } else {
        setFocusedInput("second");
      }
    },
    [marketInfo, glvInfo, setFocusedInput]
  );

  const onGlvOrMarketChange = useCallback(
    (glvOrMarketAddress: string) => {
      resetInputs();
      setGlvOrMarketAddress(glvOrMarketAddress);
      setIsMarketForGlvSelectedManually(false);
    },
    [setGlvOrMarketAddress, resetInputs, setIsMarketForGlvSelectedManually]
  );

  const onMarketChange = useCallback(
    (marketAddress: string) => {
      setIsMarketForGlvSelectedManually(true);
      setSelectedMarketAddressForGlv(marketAddress);
    },
    [setSelectedMarketAddressForGlv, setIsMarketForGlvSelectedManually]
  );

  const onMaxClickFirstToken = useCallback(() => {
    if (firstTokenMaxDetails.maxAvailableAmount > 0n && firstToken?.address) {
      setFirstTokenInputValue(firstTokenMaxDetails.formattedMaxAvailableAmount);
      onFocusedCollateralInputChange(firstToken.address);
    }
  }, [
    firstToken?.address,
    firstTokenMaxDetails.maxAvailableAmount,
    firstTokenMaxDetails.formattedMaxAvailableAmount,
    onFocusedCollateralInputChange,
    setFirstTokenInputValue,
  ]);

  const onKeepGasFirstToken = useCallback(() => {
    if (firstTokenMaxDetails.formattedKeepGasAmount !== undefined && firstToken?.address) {
      setFirstTokenInputValue(firstTokenMaxDetails.formattedKeepGasAmount);
      onFocusedCollateralInputChange(firstToken.address);
    }
  }, [
    firstToken?.address,
    firstTokenMaxDetails.formattedKeepGasAmount,
    onFocusedCollateralInputChange,
    setFirstTokenInputValue,
  ]);

  const onMaxClickSecondToken = useCallback(() => {
    if (!isDeposit || secondTokenMaxDetails.maxAvailableAmount === 0n || !secondToken?.address) {
      return;
    }

    setSecondTokenInputValue(secondTokenMaxDetails.formattedMaxAvailableAmount);
    onFocusedCollateralInputChange(secondToken.address);
  }, [
    isDeposit,
    onFocusedCollateralInputChange,
    secondToken?.address,
    secondTokenMaxDetails.maxAvailableAmount,
    secondTokenMaxDetails.formattedMaxAvailableAmount,
    setSecondTokenInputValue,
  ]);

  const onKeepGasSecondToken = useCallback(() => {
    if (!isDeposit || secondTokenMaxDetails.formattedKeepGasAmount === undefined || !secondToken?.address) {
      return;
    }

    setSecondTokenInputValue(secondTokenMaxDetails.formattedKeepGasAmount);
    onFocusedCollateralInputChange(secondToken.address);
  }, [
    isDeposit,
    onFocusedCollateralInputChange,
    secondToken?.address,
    secondTokenMaxDetails.formattedKeepGasAmount,
    setSecondTokenInputValue,
  ]);

  const firstTokenMaxActionsProps =
    isDeposit && firstTokenBalance !== undefined && firstTokenBalance > 0n
      ? { state: firstTokenMaxDetails.maxActions, onMax: onMaxClickFirstToken, onKeepGas: onKeepGasFirstToken }
      : undefined;

  const secondTokenMaxActionsProps =
    isDeposit && secondTokenBalance !== undefined && secondTokenBalance > 0n
      ? { state: secondTokenMaxDetails.maxActions, onMax: onMaxClickSecondToken, onKeepGas: onKeepGasSecondToken }
      : undefined;

  const handleFirstTokenInputValueChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (firstTokenAddress) {
        setFirstTokenInputValue(e.target.value);
        onFocusedCollateralInputChange(firstTokenAddress);
      }
    },
    [firstTokenAddress, onFocusedCollateralInputChange, setFirstTokenInputValue]
  );

  const marketTokenInputClickMax = useCallback(() => {
    if (marketTokenMaxDetails.maxAvailableAmount === 0n) {
      return;
    }

    setMarketOrGlvTokenInputValue(marketTokenMaxDetails.formattedMaxAvailableAmount);
    setFocusedInput("market");
  }, [
    setMarketOrGlvTokenInputValue,
    marketTokenMaxDetails.maxAvailableAmount,
    marketTokenMaxDetails.formattedMaxAvailableAmount,
    setFocusedInput,
  ]);

  const marketTokenInputClickTopRightLabel = useCallback(() => {
    if (!isWithdrawal) {
      return;
    }

    if (marketToken?.balance) {
      setMarketOrGlvTokenInputValue(formatAmountFree(marketToken.balance, marketToken.decimals));
      setFocusedInput("market");
    }
  }, [isWithdrawal, marketToken?.balance, marketToken?.decimals, setFocusedInput, setMarketOrGlvTokenInputValue]);

  const marketOrGlvTokenInputValueChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setMarketOrGlvTokenInputValue(e.target.value);
      setFocusedInput("market");
    },
    [setFocusedInput, setMarketOrGlvTokenInputValue]
  );

  const secondTokenInputValueChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (secondToken) {
        setSecondTokenInputValue(e.target.value);
        onFocusedCollateralInputChange(secondToken.address);
      }
    },
    [onFocusedCollateralInputChange, secondToken, setSecondTokenInputValue]
  );

  const handleFirstTokenSelect = useCallback(
    (tokenAddress: ERC20Address | NativeTokenSupportedAddress): void => {
      setFirstTokenAddress(tokenAddress);

      const isGmMarketSelected = glvInfo && glvInfo.markets.find((m) => m.address === tokenAddress);

      if (isGmMarketSelected) {
        setSelectedMarketAddressForGlv(tokenAddress);
      }
    },
    [setFirstTokenAddress, glvInfo, setSelectedMarketAddressForGlv]
  );

  const { canSignTypedData } = useWalletCanSignTypedData();

  const handleSelectPaySource = useCallback(
    (newPaySource: GmPaySource) => {
      // GMX Account balance can only be spent via Express, Classic would never get a network fee.
      // Express stays off for wallets that can't sign messages, so the toast would be wrong there
      if (newPaySource === "gmxAccount" && !expressOrdersEnabled && canSignTypedData) {
        setExpressOrdersEnabled(true);
        toastEnableExpress(() => setIsSettingsVisible(true));
      }

      setPaySource(newPaySource);
    },
    [canSignTypedData, expressOrdersEnabled, setExpressOrdersEnabled, setIsSettingsVisible, setPaySource]
  );

  const handleSubmit = useCallback(
    (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      submitState.onSubmit?.();
    },
    [submitState]
  );

  usePageEnter();
  // #endregion

  // #region Effects
  useUpdateInputAmounts();

  useEffect(
    function updateMarket() {
      if (!selectedGlvOrMarketAddress && sortedGlvOrMarketsInfoByIndexToken.length) {
        onGlvOrMarketChange(getGlvOrMarketAddress(sortedGlvOrMarketsInfoByIndexToken[0]));
      }
    },
    [selectedGlvOrMarketAddress, onGlvOrMarketChange, sortedGlvOrMarketsInfoByIndexToken]
  );

  useUpdateTokens({
    tokenOptions,
    marketInfo,
  });

  useBestGmPoolAddressForGlv({
    uiFeeFactor,
    marketTokenAmount: marketOrGlvTokenAmount,
    marketTokensData,
  });

  useUpdatePaySourceForMultichain();

  // #endregion

  // #region Render
  const submitButton = useMemo(() => {
    const btn = (
      <Button
        className={cx("w-full", submitHighlightClassName)}
        variant="primary-action"
        type="submit"
        disabled={submitState.disabled}
      >
        {submitState.text}
      </Button>
    );

    if (submitState.errorDescription) {
      return (
        <StandardTooltip
          content={submitState.errorDescription}
          variant="none"
          position="bottom"
          className="w-full"
          handleClassName="w-full"
          contentClassName="w-full justify-center"
          isHandlerDisabled={submitState.disabled}
          shouldPreventDefault={false}
        >
          {btn}
        </StandardTooltip>
      );
    }

    return btn;
  }, [submitHighlightClassName, submitState]);

  const gmOrGlvSymbol = glvInfo ? t`GLV` : t`GM`;

  return (
    <>
      <form ref={formRef} className="flex flex-col gap-8" onSubmit={handleSubmit}>
        <div className="flex flex-col rounded-b-8 bg-slate-900">
          <div className="flex flex-col gap-12 p-12">
            <div className={cx("flex gap-4", isWithdrawal ? "flex-col-reverse" : "flex-col")}>
              <div>
                <BuyInputSection
                  qa="gm-first-token"
                  topLeftLabel={isDeposit ? t`Pay` : isTransitSellStep2 ? t`Step 2: Receive` : t`Receive`}
                  bottomLeftValue={<UsdValue usd={firstTokenUsd ?? 0n} />}
                  isBottomLeftValueMuted={isTransitSellStep2}
                  isDisabled={isTransitSellStep2 && transitState.isTransitInProgress}
                  bottomRightLabel={t`Balance`}
                  bottomRightValue={firstTokenMaxDetails.formattedBalance}
                  onClickTopRightLabel={isDeposit ? onMaxClickFirstToken : undefined}
                  inputValue={
                    sentSellAmountOut !== undefined && firstToken
                      ? formatAmountFree(sentSellAmountOut, firstToken.decimals)
                      : firstTokenInputValue
                  }
                  onInputValueChange={handleFirstTokenInputValueChange}
                  maxActions={firstTokenMaxActionsProps}
                  className={isPair ? "rounded-b-0" : undefined}
                  maxDecimals={firstToken?.decimals}
                >
                  {firstTokenAddress && isSingle && isDeposit ? (
                    <MultichainTokenSelectorForLp
                      chainId={chainId}
                      label={t`Pay`}
                      tokenAddress={firstTokenAddress}
                      payChainId={
                        paySource === "gmxAccount"
                          ? GMX_ACCOUNT_PSEUDO_CHAIN_ID
                          : paySource === "sourceChain"
                            ? srcChainId
                            : undefined
                      }
                      tokens={tokenOptions}
                      onSelectTokenAddress={async (tokenAddress, isGmxAccount, newSrcChainId) => {
                        if (account) {
                          if (newSrcChainId === undefined) {
                            await switchNetwork(chainId, true);
                          } else if (newSrcChainId !== srcChainId && newSrcChainId !== undefined) {
                            await switchNetwork(newSrcChainId, true);
                          }
                        }

                        handleSelectPaySource(
                          isSourceChain(newSrcChainId, chainId)
                            ? "sourceChain"
                            : isGmxAccount
                              ? "gmxAccount"
                              : "settlementChain"
                        );
                        setIsFirstTokenPinned(true);
                        handleFirstTokenSelect(tokenAddress as ERC20Address | NativeTokenSupportedAddress);
                      }}
                    />
                  ) : isWithdrawal && firstTokenAddress && isSingle && tokenOptions.length > 1 ? (
                    <TokenSelector
                      chainId={chainId}
                      label={t`Receive`}
                      tokenAddress={firstTokenAddress}
                      onSelectToken={(token) => {
                        handleFirstTokenSelect(token.address as ERC20Address | NativeTokenSupportedAddress);
                      }}
                      showSymbolImage
                      showTokenImgInDropdown
                      tokens={tokenOptions}
                      chainIdBadge={
                        paySource === "gmxAccount"
                          ? GMX_ACCOUNT_PSEUDO_CHAIN_ID
                          : paySource === "sourceChain"
                            ? srcChainId
                            : undefined
                      }
                    />
                  ) : (
                    <FirstTokenPlaceholder />
                  )}
                </BuyInputSection>

                {isPair && secondTokenAddress && (
                  <div className="border-t-1/2 border-slate-600">
                    <BuyInputSection
                      topLeftLabel={isDeposit ? t`Pay` : t`Receive`}
                      bottomLeftValue={<UsdValue usd={secondTokenUsd ?? 0n} />}
                      bottomRightLabel={t`Balance`}
                      bottomRightValue={secondTokenMaxDetails.formattedBalance}
                      inputValue={secondTokenInputValue}
                      onInputValueChange={secondTokenInputValueChange}
                      onClickTopRightLabel={onMaxClickSecondToken}
                      maxActions={secondTokenMaxActionsProps}
                      className={isPair ? "rounded-t-0" : undefined}
                      maxDecimals={secondToken?.decimals}
                    >
                      <div className="selected-token">
                        <TokenWithIcon
                          symbol={secondToken?.symbol}
                          displaySize={20}
                          chainIdBadge={
                            paySource === "gmxAccount"
                              ? GMX_ACCOUNT_PSEUDO_CHAIN_ID
                              : paySource === "sourceChain"
                                ? srcChainId
                                : undefined
                          }
                        />
                      </div>
                    </BuyInputSection>
                  </div>
                )}
              </div>

              {transitState.isTransitRoute && (
                <BuyInputSection
                  topLeftLabel={t`Step 1: Receive`}
                  bottomLeftValue={<UsdValue usd={transitUsdgStepUsd ?? 0n} />}
                  bottomRightLabel={t`Balance`}
                  bottomRightValue={
                    transitState.usdgToken?.walletBalance !== undefined
                      ? formatBalanceAmount(
                          transitState.usdgToken.walletBalance,
                          transitState.usdgToken.decimals,
                          undefined,
                          {
                            isStable: transitState.usdgToken.isStable,
                          }
                        )
                      : undefined
                  }
                  inputValue={
                    transitState.usdgStepAmount !== undefined && transitState.usdgToken
                      ? formatAmountFree(transitState.usdgStepAmount, transitState.usdgToken.decimals)
                      : ""
                  }
                  isDisabled
                >
                  <div className="selected-token">
                    <TokenWithIcon symbol={transitState.usdgToken?.symbol} displaySize={20} />
                  </div>
                </BuyInputSection>
              )}

              <div className={cx("flex", isWithdrawal ? "flex-col-reverse" : "flex-col")}>
                <BuyInputSection
                  topLeftLabel={
                    <span className="inline-flex items-center gap-6">
                      {isWithdrawal ? t`Pay` : isTransitBuyStep2 ? t`Step 2: Receive` : t`Receive`}
                      {glvInfo && isMarketClosed && <MarketClosedBadge poolType="GLV" />}
                    </span>
                  }
                  bottomLeftValue={<UsdValue usd={receiveTokenUsd ?? 0n} />}
                  isBottomLeftValueMuted={isTransitBuyStep2}
                  isDisabled={isTransitBuyStep2}
                  bottomRightLabel={t`Balance`}
                  bottomRightValue={marketTokenMaxDetails.formattedBalance}
                  inputValue={
                    isTransitBuyStep2 && marketOrGlvTokenAmount > 0n
                      ? formatBalanceAmount(marketOrGlvTokenAmount, PLATFORM_TOKEN_DECIMALS)
                      : marketOrGlvTokenInputValue
                  }
                  onInputValueChange={marketOrGlvTokenInputValueChange}
                  onClickTopRightLabel={marketTokenInputClickTopRightLabel}
                  onClickMax={
                    isWithdrawal && marketOrGlvTokenBalance !== undefined && marketOrGlvTokenBalance > 0n
                      ? marketTokenInputClickMax
                      : undefined
                  }
                  isMaxSelected={marketOrGlvTokenAmount === marketOrGlvTokenBalance}
                  maxDecimals={glvInfo ? glvInfo.glvToken.decimals : marketToken?.decimals ?? glvToken?.decimals}
                >
                  {selectedGlvOrMarketAddress && isWithdrawal ? (
                    <MultichainMarketTokenSelector
                      chainId={chainId}
                      label={isWithdrawal ? t`Sell ${gmOrGlvSymbol}` : ""}
                      srcChainId={srcChainId}
                      paySource={paySource}
                      onSelectTokenAddress={async (newChainId) => {
                        if (newChainId === GMX_ACCOUNT_PSEUDO_CHAIN_ID) {
                          handleSelectPaySource("gmxAccount");
                        } else if (newChainId === chainId) {
                          if (srcChainId !== undefined && account) {
                            await switchNetwork(chainId, true);
                          }
                          handleSelectPaySource("settlementChain");
                        } else {
                          if (account) {
                            await switchNetwork(newChainId, true);
                          }
                          handleSelectPaySource("sourceChain");
                        }
                      }}
                      marketInfo={glvOrMarketInfo}
                      tokenBalancesData={marketTokenBalancesData}
                      marketTokenPrice={
                        glvInfo
                          ? glvToken && getMidPrice(glvToken.prices)
                          : marketToken
                            ? getMidPrice(marketToken.prices)
                            : undefined
                      }
                    />
                  ) : (
                    glvOrMarketInfo && (
                      <span className="inline-flex items-center">
                        <TokenIcon
                          className="mr-5"
                          symbol={getGlvOrMarketIconSymbol(glvOrMarketInfo)}
                          displaySize={20}
                          chainIdBadge={
                            paySource === "sourceChain"
                              ? srcChainId
                              : paySource === "gmxAccount"
                                ? GMX_ACCOUNT_PSEUDO_CHAIN_ID
                                : undefined
                          }
                        />
                        <SelectedPoolLabel glvOrMarketInfo={glvOrMarketInfo} />
                      </span>
                    )
                  )}
                </BuyInputSection>
              </div>
            </div>

            <div className="flex flex-col gap-14">
              <GmSwapBoxPoolRow
                isMarketClosed={isMarketClosed}
                indexName={indexName}
                marketAddress={selectedGlvOrMarketAddress}
                marketTokensData={marketTokensData}
                isDeposit={isDeposit}
                glvInfo={glvInfo}
                selectedMarketForGlv={isMarketTokenDeposit ? firstTokenAddress : selectedMarketForGlv}
                disablePoolSelector={isMarketTokenDeposit}
                onMarketChange={glvInfo ? onMarketChange : onGlvOrMarketChange}
              />

              {isGmxAccountTradingPaused && <GmxAccountTradingPausedNotice />}

              <GmSwapWarningsRow
                shouldShowWarning={shouldShowWarning}
                shouldShowWarningForPosition={shouldShowWarningForPosition}
                shouldShowWarningForExecutionFee={shouldShowWarningForExecutionFee}
                bannerErrorContent={submitState.bannerErrorContent}
                shouldShowAvalancheGmxAccountWarning={shouldShowAvalancheGmxAccountWarning}
                shouldShowBuyUsdgHint={shouldShowBuyUsdgHint}
                shouldShowWhitelistOnlyHint={shouldShowWhitelistOnlyHint}
                isGlv={glvInfo !== undefined}
                isSpotOnlyMarket={marketInfo?.isSpotOnly}
                isSubmitDisabled={submitState.disabled}
                gasPaymentTokenWarningContent={
                  firstTokenMaxDetails.gasPaymentTokenWarningContent ??
                  secondTokenMaxDetails.gasPaymentTokenWarningContent
                }
              />
            </div>
          </div>
          <div className="border-t border-slate-600 p-12">
            {srcChainId === undefined || isMarketTransferrableToSourceChain ? (
              submitButton
            ) : (
              <>
                <SwitchToSettlementChainWarning topic="liquidity" />
                <SwitchToSettlementChainButtons>{submitButton}</SwitchToSettlementChainButtons>
              </>
            )}
          </div>
        </div>

        <InfoRows
          fees={logicalFees}
          networkFee={networkFee}
          isLoading={(firstTokenAmount ?? 0n) === 0n || technicalFeesError ? false : !technicalFees}
          isDeposit={isDeposit}
          afterFeesContent={
            transitState.shouldShowRouteSelector && <ConversionRouteSelector transitState={transitState} />
          }
          executionDetails={transitState.isTransitRoute && <PaxosTransitExecutionRows transitState={transitState} />}
        />

        {isDeposit && transitState.hasUsdgCollateral && <PaxosMintNote />}

        {showDebugValues && transitState.hasUsdgCollateral && (
          <PaxosTransitDebugCard
            zeroFeeCapacity={transitState.zeroFeeCapacity}
            usdgToken={transitState.usdgToken}
            isWhitelistIgnored={Boolean(isTransitWhitelistIgnored)}
            setIsWhitelistIgnored={setIsTransitWhitelistIgnored}
            isMocked={Boolean(isTransitMocked)}
            setIsMocked={setIsTransitMocked}
            isBuyUsdgHintForced={Boolean(isBuyUsdgHintForced)}
            setIsBuyUsdgHintForced={setIsBuyUsdgHintForced}
            thresholdUsdInput={transitThresholdUsdInput ?? ""}
            setThresholdUsdInput={setTransitThresholdUsdInput}
          />
        )}
      </form>
    </>
  );
}

/**
 * Placeholder eligible for the first token in the pair,
 * additional check added to prevent try render GM token placeholder
 * until useUpdateTokens switch GM to long token
 */
function FirstTokenPlaceholder() {
  const { chainId, srcChainId } = useChainId();
  const paySource = useSelector(selectPoolsDetailsPaySource);
  const firstToken = useSelector(selectPoolsDetailsFirstTokenData);

  if (firstToken?.symbol === "GM") {
    return (
      <div className="selected-token">
        <TokenIcon
          symbol={
            getToken(
              chainId,
              convertTokenAddress(chainId, MARKETS[chainId]?.[firstToken.address]?.indexTokenAddress, "native")
            ).symbol
          }
          displaySize={20}
          chainIdBadge={
            paySource === "sourceChain"
              ? srcChainId
              : paySource === "gmxAccount"
                ? GMX_ACCOUNT_PSEUDO_CHAIN_ID
                : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="selected-token">
      <TokenWithIcon
        symbol={firstToken?.symbol}
        displaySize={20}
        chainIdBadge={
          paySource === "sourceChain"
            ? srcChainId
            : paySource === "gmxAccount"
              ? GMX_ACCOUNT_PSEUDO_CHAIN_ID
              : undefined
        }
      />
    </div>
  );
}

function useUpdatePaySourceForMultichain() {
  const [paySource, setPaySource] = usePoolsDetailsPaySource();
  const isCrossChainMarket = useSelector(selectPoolsDetailsIsCrossChainMarket);

  useEffect(
    function updatePaySource() {
      if (paySource === "sourceChain") {
        if (!isCrossChainMarket) {
          setPaySource("gmxAccount");
        }
      }
    },
    [isCrossChainMarket, paySource, setPaySource]
  );
}
