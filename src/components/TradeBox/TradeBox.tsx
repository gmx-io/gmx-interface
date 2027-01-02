import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { ChangeEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLatest, usePrevious } from "react-use";
import { zeroAddress } from "viem";

import { GMX_ACCOUNT_PSEUDO_CHAIN_ID, isSolanaNetwork } from "config/chains";
import { BASIS_POINTS_DIVISOR, USD_DECIMALS } from "config/factors";
import { getNetworkFeatures } from "config/features";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useTokensData } from "context/SyntheticsStateContext/hooks/globalsHooks";
import { selectChartHeaderInfo } from "context/SyntheticsStateContext/selectors/chartSelectors";
import { selectTradeboxClosedMarketOrderState } from "context/SyntheticsStateContext/selectors/closedMarketsSelectors";
import {
  selectGmxAccountGasPaymentToken,
  selectIsGmxAccountTradingPaused,
  selectSettlementChainGasPaymentToken,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccount,
  selectChainId,
  selectFeeDiscountError,
  selectGasLimits,
  selectGasPrice,
  selectL1ExpressOrderGasReference,
  selectMarketsInfoData,
  selectSrcChainId,
  selectSubaccountState,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectExpressOrdersEnabled,
  selectSetExpressOrdersEnabled,
  selectShowDebugValues,
} from "context/SyntheticsStateContext/selectors/settingsSelectors";
import {
  selectReceiveRecoveryBudgetKey,
  selectSetReceiveRecoveryBudget,
  selectTradeboxAllowedSlippage,
  selectTradeboxAvailableTokensOptions,
  selectTradeboxChooseSuitableMarket,
  selectTradeboxDecreasePositionAmounts,
  selectTradeboxExecutionFee,
  selectTradeboxFees,
  selectTradeboxFormState,
  selectTradeboxState,
  selectTradeboxFromToken,
  selectTradeboxReusableWrappedTokenBalance,
  selectTradeboxHasPendingInput,
  selectTradeboxIncreasePositionAmounts,
  selectTradeboxIsWrapOrUnwrap,
  selectTradeboxKeepLeverage,
  selectTradeboxLeverage,
  selectTradeboxLeverageStrategy,
  selectTradeboxMarkPrice,
  selectTradeboxMaxAllowedLeverage,
  selectTradeboxNextPositionValues,
  selectTradeboxOffHoursLiqRisk,
  selectTradeboxExistingPositionForPreview,
  selectTradeboxSelectedPosition,
  selectTradeboxSelectedPositionKey,
  selectTradeboxSetDefaultAllowedSwapSlippageBps,
  selectTradeboxSetKeepLeverage,
  selectTradeboxSetSelectedAllowedSwapSlippageBps,
  selectTradeboxSwapAmounts,
  selectTradeboxSwapTokens,
  selectTradeboxTradeFlags,
  selectTradeboxTradeRatios,
  selectTradeboxTwapNumberOfParts,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import {
  selectTradeboxIncreaseFreshPositionWarning,
  selectTradeboxIncreaseLiquidationRiskWarning,
  selectTradeboxIncreaseMaxLeverageAlert,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxTradeErrors";
import {
  selectTradeboxExecutionFeeSavedByUsdgConversion,
  selectTradeboxIsUsdgConversionTooLarge,
  selectTradeboxIsUsdgConvertFirstSetup,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors/tradeboxUsdgConversionSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { toastEnableExpress } from "domain/multichain/toastEnableExpress";
import { useShowGmxAccountPayTokens } from "domain/multichain/useShowGmxAccountPayTokens";
import { useSolanaUnwrapAll } from "domain/solana/solanaSwap";
import {
  getGasPaymentTokenAmountForMax,
  getGasPaymentTokenAmountWithoutSpikeBuffer,
} from "domain/synthetics/express/feeBalance";
import { getNetworkFeeGasPaymentParams } from "domain/synthetics/express/validateMultichainExpressSubmit";
import { getNetworkFeeSource } from "domain/synthetics/fees/networkFeeSource";
import { estimateExpressOrderFeeForMax } from "domain/synthetics/fees/utils/executionFee";
import { getMarketIndexName, MarketInfo, OFF_HOURS_DOCS_URL } from "domain/synthetics/markets";
import { OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import { useIsCurrentOrderTxnTarget, useOrderTxnSender } from "domain/synthetics/orders/useOrderTxnSender";
import { formatCloseSizeInTokens, formatLeverage, formatLiquidationPriceParts } from "domain/synthetics/positions";
import { convertToUsd, getBalanceByBalanceType, TokenBalanceType } from "domain/synthetics/tokens";
import { getTwapRecommendation } from "domain/synthetics/trade/twapRecommendation";
import { useCloseSizeInput } from "domain/synthetics/trade/useCloseSizeInput";
import { useMaxAutoCancelOrdersState } from "domain/synthetics/trade/useMaxAutoCancelOrdersState";
import { usePriceImpactWarningState } from "domain/synthetics/trade/usePriceImpactWarningState";
import { getInsufficientNetworkFeeError } from "domain/synthetics/trade/utils/validation";
import { getConvertFirstPayAmount, getIsOrderStepGasCovered } from "domain/synthetics/usdgPools/orderAutoSubmit";
import { MissedCoinsPlace } from "domain/synthetics/userFeedback";
import { Token } from "domain/tokens";
import { useMaxAvailableAmount } from "domain/tokens/useMaxAvailableAmount";
import { useChainId } from "lib/chains";
import { useLocalizedMap } from "lib/i18n";
import { throttleLog } from "lib/logging";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import {
  calculateDisplayDecimals,
  formatAmount,
  formatAmountFree,
  formatBalanceAmount,
  formatDeltaUsd,
  formatDeltaUsdParts,
  formatPercentage,
  formatTokenAmountWithUsdParts,
  formatUsd,
  numberParts,
  parseValue,
} from "lib/numbers";
import { EMPTY_ARRAY, getByKey } from "lib/objects";
import { useBlockAutoReload } from "lib/pwa/blockAutoReload";
import { useCursorInside } from "lib/useCursorInside";
import { sendTradeBoxInteractionStartedEvent } from "lib/userAnalytics";
import { useWalletIconUrls } from "lib/wallets/getWalletIconUrls";
import { getExpressOrderSpikeBuffer, getRelayerFeeToken } from "sdk/configs/express";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { estimateOrderOraclePriceCount } from "sdk/utils/fees/estimateOraclePriceCount";
import {
  estimateExecuteIncreaseOrderGasLimit,
  estimateExecuteSwapOrderGasLimit,
  getExecutionFee,
} from "sdk/utils/fees/executionFee";
import { getMaxNegativeImpactBps } from "sdk/utils/fees/priceImpact";
import { TradeMode } from "sdk/utils/trade/types";
import { changeTwapNumberOfPartsValue } from "sdk/utils/twap";

import { useIsActiveForm } from "components/ActiveFormScope/ActiveFormScope";
import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import Button from "components/Button/Button";
import BuyInputSection from "components/BuyInputSection/BuyInputSection";
import ExternalLink from "components/ExternalLink/ExternalLink";
import { GmxAccountTradingPausedNotice } from "components/GmxAccountTradingPausedNotice/GmxAccountTradingPausedNotice";
import { MarketClosedBanner } from "components/MarketClosedBanner/MarketClosedBanner";
import { MarketSelector } from "components/MarketSelector/MarketSelector";
import { hasOpenModal, usePageEnter } from "components/Modal/useModalKeyboard";
import { LeverageValue } from "components/NumericValue/LeverageValue";
import { NumericValue } from "components/NumericValue/NumericValue";
import { UsdPriceValue } from "components/NumericValue/UsdPriceValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import Tabs from "components/Tabs/Tabs";
import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";
import TokenIcon from "components/TokenIcon/TokenIcon";
import TokenWithIcon from "components/TokenIcon/TokenWithIcon";
import { MultichainTokenSelector } from "components/TokenSelector/MultichainTokenSelector";
import TokenSelector from "components/TokenSelector/TokenSelector";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TradeboxMarginFields } from "components/TradeboxMarginFields";
import { MarginPercentageSlider } from "components/TradeboxMarginFields/MarginPercentageSlider";
import { TradeInputField, DisplayMode } from "components/TradeboxMarginFields/TradeInputField";
import { TradeboxPoolWarnings } from "components/TradeboxPoolWarnings/TradeboxPoolWarnings";
import { FundingPayoutRow } from "components/TradeFeesRow/FundingPayoutRow";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

import ArrowDownIcon from "img/ic_arrow_down.svg?react";

import { useIsCurtainOpen } from "./Curtain";
import { ExpressTradingWarningCard } from "./ExpressTradingWarningCard";
import { FreshPositionIncreaseWarningCard } from "./FreshPositionIncreaseWarningCard";
import { LiquidatableIncreaseWarningCard } from "./LiquidatableIncreaseWarningCard";
import { MarginDepositSuggestionCard } from "./MarginDepositSuggestionCard";
import { ResultingMarginAlertCard } from "./ResultingMarginWarningCard";
import { HighPriceImpactOrFeesWarningCard } from "../HighPriceImpactOrFeesWarningCard/HighPriceImpactOrFeesWarningCard";
import TradeInfoIcon from "../TradeInfoIcon/TradeInfoIcon";
import TwapRows from "../TwapRows/TwapRows";
import { useDecreaseOrdersThatWillBeExecuted } from "./hooks/useDecreaseOrdersThatWillBeExecuted";
import { useOrderAutoSubmitAfterConversion } from "./hooks/useOrderAutoSubmitAfterConversion";
import { useRefillMaxOnFeeTokenChange } from "./hooks/useRefillMaxOnFeeTokenChange";
import { useTradeboxAcceptablePriceImpactValues } from "./hooks/useTradeboxAcceptablePriceImpactValues";
import { useTradeboxNativePayWrapped } from "./hooks/useTradeboxNativePayWrapped";
import { type TradeboxPaxosRoute, useTradeboxPaxosRoute } from "./hooks/useTradeboxPaxosRoute";
import { useTradeboxSidecars } from "./hooks/useTradeboxSidecars";
import { useTradeboxTPSLReset } from "./hooks/useTradeboxTPSLReset";
import { useTradeboxUsdgConversion } from "./hooks/useTradeboxUsdgConversion";
import { useTradeboxButtonState } from "./hooks/useTradeButtonState";
import { useUsdgPoolPayTokenDefault } from "./hooks/useUsdgPoolPayTokenDefault";
import { tradeModeLabels, tradeTypeLabels } from "./tradeboxConstants";
import { TradeBoxAdvancedGroups } from "./TradeBoxRows/AdvancedDisplayRows";
import { useCollateralWarnings } from "./TradeBoxRows/CollateralSelectorField";
import { MinReceiveRow } from "./TradeBoxRows/MinReceiveRow";
import {
  PaxosPendingLabel,
  PaxosRouteAlerts,
  PaxosRouteDetailsRows,
  PaxosRouteSelectorRow,
} from "./TradeBoxRows/PaxosRouteRows";
import { PriceImpactFeesRow } from "./TradeBoxRows/PriceImpactFeesRow";
import { TPSLGroup } from "./TradeBoxRows/TPSLRows";
import { TradeboxWalletReadiness, type TradeboxWalletState } from "./TradeboxWalletReadiness";
import { UsdgAddMarginReturnBanner } from "./UsdgAddMarginReturnBanner";

import "./TradeBox.scss";

const TRADEBOX_INPUT_PLACEHOLDER = "0.00";

type TradeBoxProps = { isMobile: boolean; activeFormId: string };

export function TradeBox(props: TradeBoxProps) {
  return <TradeboxWalletReadiness>{(wallet) => <TradeBoxForm {...props} wallet={wallet} />}</TradeboxWalletReadiness>;
}

function TradeBoxForm({ isMobile, activeFormId, wallet }: TradeBoxProps & { wallet: TradeboxWalletState }) {
  const localizedTradeModeLabels = useLocalizedMap(tradeModeLabels);
  const localizedTradeTypeLabels = useLocalizedMap(tradeTypeLabels);

  const setDefaultAllowedSwapSlippageBps = useSelector(selectTradeboxSetDefaultAllowedSwapSlippageBps);
  const setSelectedAllowedSwapSlippageBps = useSelector(selectTradeboxSetSelectedAllowedSwapSlippageBps);

  const availableTokenOptions = useSelector(selectTradeboxAvailableTokensOptions);
  const chartHeaderInfo = useSelector(selectChartHeaderInfo);
  const formRef = useRef<HTMLFormElement>(null);
  const isCursorInside = useCursorInside(formRef);
  const showDebugValues = useSelector(selectShowDebugValues);

  const allowedSlippage = useSelector(selectTradeboxAllowedSlippage);

  const { infoTokens, sortedLongAndShortTokens, sortedAllMarkets } = availableTokenOptions;
  const swapTokens = useSelector(selectTradeboxSwapTokens);
  const tokensData = useTokensData();
  const { multichainTokens, shouldShowDepositButton } = wallet;
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const tradeFlags = useSelector(selectTradeboxTradeFlags);
  const { isLong, isSwap, isIncrease, isPosition, isLimit, isTrigger, isTwap } = tradeFlags;
  const isWrapOrUnwrap = useSelector(selectTradeboxIsWrapOrUnwrap);

  const chainId = useSelector(selectChainId);
  const { networkId } = useChainId();
  const networkFeatures = getNetworkFeatures(networkId);
  const isSolana = isSolanaNetwork(networkId);
  // Keep the last resolved token metadata per network so Solana selectors do not blank out or flash EVM ETH
  // while tokensData briefly refreshes after returning from a background tab.
  const lastInfoTokensRef = useRef<{ networkId: number; infoTokens: typeof infoTokens }>({
    networkId,
    infoTokens: {},
  });
  if (lastInfoTokensRef.current.networkId !== networkId) {
    lastInfoTokensRef.current = { networkId, infoTokens: {} };
  }
  if (Object.keys(infoTokens).length > 0) {
    lastInfoTokensRef.current.infoTokens = infoTokens;
  }
  const selectorInfoTokens = Object.keys(infoTokens).length > 0 ? infoTokens : lastInfoTokensRef.current.infoTokens;
  const showGmxAccountPayTokens = useShowGmxAccountPayTokens(chainId);
  const gasLimits = useSelector(selectGasLimits);
  const gasPrice = useSelector(selectGasPrice);
  const feeDiscountError = useSelector(selectFeeDiscountError);

  const srcChainId = useSelector(selectSrcChainId);
  const account = useSelector(selectAccount);
  const sender = useOrderTxnSender();
  const { openConnectModal } = useConnectModal();

  const walletIconUrls = useWalletIconUrls();

  const { shouldDisableValidationForTesting: shouldDisableValidation } = useSettings();

  const nativeToken = getByKey(tokensData, NATIVE_TOKEN_ADDRESS);

  const [isCurtainOpen, setExternalIsCurtainOpen] = useIsCurtainOpen();

  const {
    fromTokenInputValue,
    setFromTokenInputValue: setFromTokenInputValueRaw,
    toTokenInputValue,
    setToTokenInputValue: setToTokenInputValueRaw,
    setFromTokenAddress: onSelectFromTokenAddress,
    isFromTokenGmxAccount,
    setIsFromTokenGmxAccount,
    setTradeMode: onSelectTradeMode,
    focusedInput,
    setFocusedInput,
    setCloseSizeInputValue,
    triggerPriceInputValue,
    setTriggerPriceInputValue,
    triggerRatioInputValue,
    setTriggerRatioInputValue,
    leverageOption,
    setLeverageOption,
    isSwitchTokensAllowed,
    switchTokenAddresses,
    tradeMode,
    tradeType,
    collateralToken,
    fromTokenAddress,
    marketInfo,
    toTokenAddress,
    availableTradeModes,
    duration,
    numberOfParts,
    setNumberOfParts,
    setDuration,
    limitPriceWarningHidden,
    setLimitPriceWarningHidden,
    marginDepositSuggestionHidden,
    setMarginDepositSuggestionHidden,
  } = useSelector(selectTradeboxFormState);
  const { setToTokenAddress, maxPayTokenAddress } = useSelector(selectTradeboxState);

  const hasPendingInput = useSelector(selectTradeboxHasPendingInput);
  useBlockAutoReload(hasPendingInput);

  const isTwapModeAvailable = useMemo(
    () =>
      availableTradeModes.some((mode) =>
        Array.isArray(mode) ? mode.some((nestedMode) => nestedMode === TradeMode.Twap) : mode === TradeMode.Twap
      ),
    [availableTradeModes]
  );

  const fromToken = useSelector(selectTradeboxFromToken);
  const additionalTokenBalance = useSelector(selectTradeboxReusableWrappedTokenBalance);
  useTradeboxNativePayWrapped({
    register: sender.registerNativePayWrapped,
    isIncrease,
    fromToken,
    collateralTokenAddress: collateralToken?.address,
    setFromTokenAddress: onSelectFromTokenAddress,
  });
  const toToken = getByKey(tokensData, toTokenAddress);
  const toTokenBalance = getBalanceByBalanceType(
    toToken,
    isFromTokenGmxAccount ? TokenBalanceType.GmxAccount : TokenBalanceType.Wallet
  );
  const fromTokenAmount = fromToken ? parseValue(fromTokenInputValue || "0", fromToken.decimals) ?? 0n : 0n;
  const fromTokenPrice = fromToken?.prices.minPrice;
  const fromUsd = convertToUsd(fromTokenAmount, fromToken?.decimals, fromTokenPrice);
  const toTokenDisplayAmount = toToken ? parseValue(toTokenInputValue || "0", toToken.decimals) ?? 0n : 0n;
  const toUsd = convertToUsd(toTokenDisplayAmount, toToken?.decimals, toToken?.prices?.maxPrice);

  const markPrice = useSelector(selectTradeboxMarkPrice);
  const swapAmounts = useSelector(selectTradeboxSwapAmounts);
  const increaseAmounts = useSelector(selectTradeboxIncreasePositionAmounts);
  const decreaseAmounts = useSelector(selectTradeboxDecreasePositionAmounts);
  const selectedPositionKey = useSelector(selectTradeboxSelectedPositionKey);
  const selectedPosition = useSelector(selectTradeboxSelectedPosition);
  const target = useMemo(
    () => ({ positionKey: isSwap ? undefined : selectedPositionKey, orderKey: undefined }),
    [isSwap, selectedPositionKey]
  );
  const isCurrentTarget = useIsCurrentOrderTxnTarget({
    origin: OrderTxnOrigin.Tradebox,
    target,
    isOpen: true,
    // The form stays mounted behind a closed curtain. A subsequent opening is a different control.
    // A prepared native→wrapped switch on an increase, however, must not invalidate its own submit.
    scopeKey: `${isMobile && isCurtainOpen}:${tradeMode}:${isSwap ? `${fromTokenAddress}:${toTokenAddress}` : ""}`,
  });
  const closeMobileCurtain = useCallback(() => {
    if (isMobile && isCurrentTarget()) setExternalIsCurtainOpen(false);
  }, [isMobile, isCurrentTarget, setExternalIsCurtainOpen]);
  const sidecars = useTradeboxSidecars();
  // A SOL→WSOL wrap and a swap build different transactions, so each needs its own fee and rent reserve.
  const nativeFeeAction = isSwap ? (isWrapOrUnwrap ? "wrap" : "swap") : "increase";
  const nativeFeeParams = {
    action: nativeFeeAction,
    marketInfo,
    hasPosition: selectedPosition !== undefined,
    payTokenAddress: isIncrease ? fromTokenAddress : undefined,
    swapTokenAddresses:
      isSwap && fromTokenAddress !== undefined && toTokenAddress !== undefined
        ? ([fromTokenAddress, toTokenAddress] as const)
        : undefined,
    sidecarEntries:
      isIncrease && sidecars.isEnabled && (!isLimit || networkFeatures.tpSlWithLimitIncrease)
        ? sidecars.entries
        : EMPTY_ARRAY,
  } as const;
  const nativeFeeReserve = sender.getNativeFeeReserve(nativeFeeParams);
  // SOL⇄WSOL hides Execution details, so a wrap has no fee row.
  const nativeNetworkFee =
    nativeFeeAction === "wrap"
      ? undefined
      : sender.getNativeNetworkFeeEstimate?.({ ...nativeFeeParams, action: nativeFeeAction });
  const existingPositionForPreview = useSelector(selectTradeboxExistingPositionForPreview);
  const showIncreaseLiquidationRiskWarning = useSelector(selectTradeboxIncreaseLiquidationRiskWarning);
  const showIncreaseFreshPositionWarning = useSelector(selectTradeboxIncreaseFreshPositionWarning);
  const increaseMaxLeverageAlert = useSelector(selectTradeboxIncreaseMaxLeverageAlert);

  const closeIndexToken = selectedPosition?.indexToken ?? toToken;
  const closeSizeHook = useCloseSizeInput({
    positionSizeInUsd: selectedPosition?.sizeInUsd,
    positionSizeInTokens: selectedPosition?.sizeInTokens,
    indexToken: closeIndexToken,
    onCloseSizeUsdChange: setCloseSizeInputValue,
  });

  const leverage = useSelector(selectTradeboxLeverage);
  const nextPositionValues = useSelector(selectTradeboxNextPositionValues);
  const offHoursLiqRisk = useSelector(selectTradeboxOffHoursLiqRisk);
  const showOffHoursWarning = offHoursLiqRisk.shouldWarn;
  const closedMarketOrderState = useSelector(selectTradeboxClosedMarketOrderState);
  const fees = useSelector(selectTradeboxFees);
  const expressOrdersEnabled = useSelector(selectExpressOrdersEnabled);
  const setExpressOrdersEnabled = useSelector(selectSetExpressOrdersEnabled);
  const settlementChainGasPaymentTokenData = useSelector(selectSettlementChainGasPaymentToken);
  const gmxAccountGasPaymentTokenData = useSelector(selectGmxAccountGasPaymentToken);
  const { subaccount } = useSelector(selectSubaccountState);
  const { setIsSettingsVisible, isLeverageSliderEnabled, executionFeeBufferBps } = useSettings();

  const executionFee = useSelector(selectTradeboxExecutionFee);
  const { markRatio } = useSelector(selectTradeboxTradeRatios);

  const maxAllowedLeverage = useSelector(selectTradeboxMaxAllowedLeverage);

  const decreaseOrdersThatWillBeExecuted = useDecreaseOrdersThatWillBeExecuted();
  const gasPaymentTokenData = isFromTokenGmxAccount
    ? gmxAccountGasPaymentTokenData
    : settlementChainGasPaymentTokenData;

  const priceImpactWarningState = usePriceImpactWarningState({
    collateralNetPriceImpact: fees?.collateralNetPriceImpact,
    swapPriceImpact: fees?.swapPriceImpact,
    swapProfitFee: fees?.swapProfitFee,
    executionFeeUsd: executionFee?.feeUsd,
    willDecreaseOrdersBeExecuted: decreaseOrdersThatWillBeExecuted.length > 0,
    externalSwapFeeItem: fees?.externalSwapFee,
    tradeFlags,
    payUsd: fromUsd,
  });

  const twapRecommendation = getTwapRecommendation(
    isIncrease
      ? {
          enabled: isPosition && !isSwap && !isTwap && isTwapModeAvailable,
          sizeDeltaUsd: increaseAmounts?.sizeDeltaUsd,
          priceImpactPrecise: fees?.increasePositionPriceImpact?.precisePercentage,
        }
      : {
          enabled: isPosition && isTrigger && !isTwap && isTwapModeAvailable,
          sizeDeltaUsd: decreaseAmounts?.sizeDeltaUsd,
          priceImpactPrecise: fees?.decreasePositionPriceImpact?.precisePercentage,
        }
  );

  const setIsDismissedRef = useLatest(priceImpactWarningState.setIsDismissed);

  const setFromTokenInputValue = useCallback(
    (value: string, resetPriceImpactAndSwapSlippage?: boolean, action?: "max") => {
      setFromTokenInputValueRaw(value, action);

      if (resetPriceImpactAndSwapSlippage) {
        setIsDismissedRef.current(false);

        setDefaultAllowedSwapSlippageBps(undefined);
        setSelectedAllowedSwapSlippageBps(undefined);
      }
    },
    [setFromTokenInputValueRaw, setIsDismissedRef, setDefaultAllowedSwapSlippageBps, setSelectedAllowedSwapSlippageBps]
  );

  const setToTokenInputValue = useCallback(
    (value: string, shouldResetPriceImpactAndSwapSlippage: boolean) => {
      setToTokenInputValueRaw(value);
      if (shouldResetPriceImpactAndSwapSlippage) {
        setIsDismissedRef.current(false);

        setDefaultAllowedSwapSlippageBps(undefined);
        setSelectedAllowedSwapSlippageBps(undefined);
      }
    },
    [setIsDismissedRef, setToTokenInputValueRaw, setDefaultAllowedSwapSlippageBps, setSelectedAllowedSwapSlippageBps]
  );

  const { warning: maxAutoCancelOrdersWarning } = useMaxAutoCancelOrdersState({
    positionKey: selectedPositionKey,
    isCreatingNewAutoCancel: isTrigger,
  });

  const isActiveForm = useIsActiveForm(activeFormId);

  const gmxSubmitButtonState = useTradeboxButtonState({
    account,
    sender,
    wallet,
    sidecars,
    target,
    isCurrentTarget,
    onChecked: closeMobileCurtain,
    setToTokenInputValue,
    canSwitchGasPaymentToken: networkFeatures.express && isActiveForm,
  });

  // USDC→USDG conversion and the Paxos route are EVM swaps: on Solana the hooks must drop the EVM account.
  const isEvmSwapRouteEnabled = !isSolana;
  const paxosRoute = useTradeboxPaxosRoute({
    enabled: isEvmSwapRouteEnabled,
    setFromTokenInputValue,
    setFocusedInput,
  });
  const isPaxosRouteActive = isEvmSwapRouteEnabled && paxosRoute.activePaxosRoute !== undefined;
  const paxosReceiveAmountOut = getPaxosReceiveAmountOut(paxosRoute);

  const orderStepGasPaymentParams = gmxSubmitButtonState.expressParams?.gasPaymentParams;
  const usdgConversion = useTradeboxUsdgConversion({
    maxPayTokenAddress,
    orderStepGasPaymentParams,
    enabled: isEvmSwapRouteEnabled,
    canSwitchGasPaymentToken: networkFeatures.express && isActiveForm,
    setFromTokenInputValue,
    setToTokenInputValue,
    setFocusedInput,
  });
  const isUsdgConversionActive =
    isEvmSwapRouteEnabled && (usdgConversion.isBusy || usdgConversion.isOrderAutoSubmitArmed);
  const isUsdgConversionTooLarge = useSelector(selectTradeboxIsUsdgConversionTooLarge);
  const isUsdgConvertFirstSetup = useSelector(selectTradeboxIsUsdgConvertFirstSetup);
  const executionFeeSavedByUsdgConversion = useSelector(selectTradeboxExecutionFeeSavedByUsdgConversion);
  const leverageStrategy = useSelector(selectTradeboxLeverageStrategy);

  // the convert step takes over only a ready order button, but keeps its spinner while the swap is in flight
  const isConvertStepShown =
    isEvmSwapRouteEnabled &&
    !paxosRoute.buttonState &&
    usdgConversion.buttonState !== undefined &&
    (usdgConversion.isBusy || (!shouldShowDepositButton && !gmxSubmitButtonState.disabled));

  const isOrderStepGasMissing =
    isConvertStepShown &&
    !usdgConversion.isBusy &&
    fromTokenAddress !== undefined &&
    fromTokenAmount !== undefined &&
    !getIsOrderStepGasCovered({
      chainId,
      tokensData,
      orderExpressParams: gmxSubmitButtonState.expressParams,
      conversionExpressParams: usdgConversion.expressParams,
      payTokenAddress: fromTokenAddress,
      payAmount: fromTokenAmount,
      isGmxAccount: isFromTokenGmxAccount,
      executionFeeSavedByConversion: executionFeeSavedByUsdgConversion,
    });

  const isGmxAccountTradingPaused =
    useSelector(selectIsGmxAccountTradingPaused) && isFromTokenGmxAccount && account !== undefined;

  const submitButtonState = useMemo(() => {
    if (isGmxAccountTradingPaused) {
      return {
        ...gmxSubmitButtonState,
        text: t`GMX Account trading paused`,
        disabled: true,
        onSubmit: async () => false,
        tooltipContent: null,
        bannerErrorContent: null,
      };
    }

    if (isEvmSwapRouteEnabled && paxosRoute.buttonState) {
      return { ...gmxSubmitButtonState, ...paxosRoute.buttonState, tooltipContent: null, bannerErrorContent: null };
    }

    if (isConvertStepShown) {
      const orderStepGasError =
        isOrderStepGasMissing && orderStepGasPaymentParams
          ? {
              text: getInsufficientNetworkFeeError({
                chainId,
                tokenSymbol: orderStepGasPaymentParams.gasPaymentToken.symbol,
                isGmxAccount: isFromTokenGmxAccount,
                canFallBackToClassic: gmxSubmitButtonState.canFallBackToClassic,
              }).buttonErrorMessage,
              disabled: true,
            }
          : undefined;

      return {
        ...gmxSubmitButtonState,
        ...usdgConversion.buttonState,
        // the order step still follows the conversion, so keep the curtain open for it
        onSubmit: async () => {
          await usdgConversion.buttonState?.onSubmit();
          return false;
        },
        ...orderStepGasError,
        expressParams: usdgConversion.expressParams,
        isExpressLoading: usdgConversion.isExpressLoading,
        totalExecutionFee: usdgConversion.executionFee,
        tooltipContent: null,
        bannerErrorContent: null,
      };
    }

    return gmxSubmitButtonState;
  }, [
    chainId,
    isEvmSwapRouteEnabled,
    gmxSubmitButtonState,
    isConvertStepShown,
    isFromTokenGmxAccount,
    isGmxAccountTradingPaused,
    isOrderStepGasMissing,
    orderStepGasPaymentParams,
    paxosRoute.buttonState,
    usdgConversion.buttonState,
    usdgConversion.executionFee,
    usdgConversion.expressParams,
    usdgConversion.isExpressLoading,
  ]);

  const wrappedOnSubmit = useCallback(async () => {
    try {
      const isTradeSent = await submitButtonState.onSubmit();
      if (isTradeSent) closeMobileCurtain();
    } catch (error) {
      reportHandledRejection("tradebox.submit")(error);
    }
  }, [submitButtonState, closeMobileCurtain]);

  const orderAutoSubmitHandlers = useOrderAutoSubmitAfterConversion({
    isArmed: isEvmSwapRouteEnabled && usdgConversion.isOrderAutoSubmitArmed,
    isPending: usdgConversion.isOrderAutoSubmitPending,
    isAwaitingBalance: usdgConversion.isOrderAutoSubmitAwaitingBalance,
    requestedApprovals: usdgConversion.orderAutoSubmitRequestedApprovals,
    markApprovalRequested: usdgConversion.markOrderAutoSubmitApprovalRequested,
    stop: usdgConversion.stopOrderAutoSubmit,
    buttonState: submitButtonState,
    isDepositButtonShown: shouldShowDepositButton,
    // the order still follows the approval, so the mobile curtain stays open for it
    onApprove: submitButtonState.onSubmit,
    onSubmit: wrappedOnSubmit,
  });

  const expressOrdersEnabledForMax =
    networkFeatures.express && expressOrdersEnabled && fromTokenAddress !== zeroAddress && !isWrapOrUnwrap;

  const feeGasPaymentTokenData = submitButtonState.expressGasPaymentToken ?? gasPaymentTokenData;
  const expressGasPaymentParams = submitButtonState.expressParams?.gasPaymentParams;
  // a convert-first order pays the conversion's fee and then its own, so Max keeps both; until the convert step is
  // shown only the order's estimate exists, and it stands in for the conversion's too
  const orderStepGasPaymentParamsForMax = isConvertStepShown
    ? orderStepGasPaymentParams !== undefined &&
      orderStepGasPaymentParams.gasPaymentTokenAddress === feeGasPaymentTokenData?.address
      ? orderStepGasPaymentParams
      : undefined
    : isUsdgConvertFirstSetup
      ? expressGasPaymentParams
      : undefined;
  const expressGasPaymentParamsForMax =
    expressOrdersEnabledForMax &&
    (!getExpressOrderSpikeBuffer(chainId) || submitButtonState.expressParams?.executionGasLimit !== 0n) &&
    expressGasPaymentParams !== undefined &&
    expressGasPaymentParams.gasPaymentTokenAddress === feeGasPaymentTokenData?.address
      ? expressGasPaymentParams
      : undefined;
  const getExpressFeeForMax = (getAmount: typeof getGasPaymentTokenAmountForMax) =>
    expressGasPaymentParamsForMax &&
    getAmount(expressGasPaymentParamsForMax) +
      (orderStepGasPaymentParamsForMax ? getAmount(orderStepGasPaymentParamsForMax) : 0n);
  const expressGasPaymentTokenAmount = getExpressFeeForMax(getGasPaymentTokenAmountForMax);
  const expressReserveFeeTokenAmount = getExpressFeeForMax(getGasPaymentTokenAmountWithoutSpikeBuffer);

  const gasPaymentTokenForMax = expressOrdersEnabledForMax ? feeGasPaymentTokenData : nativeToken;
  const gasPaymentTokenAmountForMax = expressOrdersEnabledForMax
    ? expressGasPaymentTokenAmount
    : submitButtonState.totalExecutionFee?.feeTokenAmount;

  const l1ExpressOrderGasReference = useSelector(selectL1ExpressOrderGasReference);
  const relayerFeeToken = getByKey(tokensData, getRelayerFeeToken(chainId).address);

  const twapParts = useSelector(selectTradeboxTwapNumberOfParts);
  const createOrdersCount =
    isTwap && getExpressOrderSpikeBuffer(chainId) ? changeTwapNumberOfPartsValue(Math.floor(twapParts)) : 1;

  const fallbackFeesForMax = useMemo(() => {
    if (!networkFeatures.networkFeeEstimate) return undefined;
    if ((!isSwap && !isIncrease) || !gasLimits || gasPrice === undefined || !tokensData) return undefined;
    const estimatedGasLimit = isSwap
      ? estimateExecuteSwapOrderGasLimit(gasLimits, { swapsCount: 0, callbackGasLimit: 0n })
      : estimateExecuteIncreaseOrderGasLimit(gasLimits, { swapsCount: 0 });
    const oraclePriceCount = estimateOrderOraclePriceCount(0);
    const executionFee = getExecutionFee(chainId, gasLimits, tokensData, estimatedGasLimit, gasPrice, oraclePriceCount);

    if (!expressOrdersEnabledForMax) {
      return { amount: executionFee?.feeTokenAmount, amountWithoutSpikeBuffer: undefined };
    }

    const fees =
      executionFee && feeGasPaymentTokenData && relayerFeeToken
        ? estimateExpressOrderFeeForMax({
            chainId,
            createOrdersCount,
            gasPaymentToken: feeGasPaymentTokenData,
            relayFeeToken: relayerFeeToken,
            isGmxAccount: isFromTokenGmxAccount,
            gasPrice,
            bufferBps: executionFeeBufferBps ?? 0,
            gasLimits,
            l1Reference: l1ExpressOrderGasReference,
            tokensData,
            executionFee,
          })
        : undefined;

    // a convert-first order also pays the conversion's fee
    const ordersCount = isUsdgConvertFirstSetup ? 2n : 1n;
    return (
      fees && {
        amount: fees.amount * ordersCount,
        amountWithoutSpikeBuffer: fees.amountWithoutSpikeBuffer * ordersCount,
      }
    );
  }, [
    networkFeatures.networkFeeEstimate,
    createOrdersCount,
    executionFeeBufferBps,
    isSwap,
    isIncrease,
    gasLimits,
    gasPrice,
    tokensData,
    chainId,
    expressOrdersEnabledForMax,
    feeGasPaymentTokenData,
    relayerFeeToken,
    isFromTokenGmxAccount,
    isUsdgConvertFirstSetup,
    l1ExpressOrderGasReference,
  ]);

  const isMaxAmountLoading = expressOrdersEnabledForMax && submitButtonState.isExpressLoading;

  const fromTokenBalance = getBalanceByBalanceType(
    fromToken,
    isFromTokenGmxAccount ? TokenBalanceType.GmxAccount : TokenBalanceType.Wallet
  );
  const reserveTokenForMax = isFromTokenGmxAccount
    ? gmxAccountGasPaymentTokenData
    : expressOrdersEnabled
      ? feeGasPaymentTokenData
      : undefined;

  const {
    maxAvailableAmount,
    feeHoldbackAmount,
    formattedMaxAvailableAmount,
    formattedKeepGasAmount,
    maxActions,
    gasPaymentTokenWarningContent,
  } = useMaxAvailableAmount({
    fromToken,
    fromTokenBalance,
    additionalTokenBalance,
    fromTokenAmount,
    isLoading: isPaxosRouteActive ? false : isMaxAmountLoading,
    feeToken: isPaxosRouteActive ? undefined : gasPaymentTokenForMax,
    feeTokenAmount: isPaxosRouteActive
      ? undefined
      : nativeFeeReserve
        ? nativeFeeReserve.amount
        : gasPaymentTokenAmountForMax,
    fallbackFeeTokenAmount: isPaxosRouteActive || nativeFeeReserve ? undefined : fallbackFeesForMax?.amount,
    reserveFeeTokenAmount: isPaxosRouteActive || nativeFeeReserve ? undefined : expressReserveFeeTokenAmount,
    fallbackReserveFeeTokenAmount:
      isPaxosRouteActive || nativeFeeReserve ? undefined : fallbackFeesForMax?.amountWithoutSpikeBuffer,
    reserveToken: isPaxosRouteActive || nativeFeeReserve ? undefined : reserveTokenForMax,
    isFeeEstimationFailed: nativeFeeReserve?.isUnavailable === true,
    isFeeUpperBound: nativeFeeReserve !== undefined,
    isGmxAccount: isFromTokenGmxAccount,
  });

  const receiveRecoveryBudgetKey = useSelector(selectReceiveRecoveryBudgetKey);
  const setReceiveRecoveryBudget = useSelector(selectSetReceiveRecoveryBudget);
  const paysFeesFromSwapInput = gasPaymentTokenForMax?.address === fromTokenAddress;
  useLayoutEffect(() => {
    if (
      receiveRecoveryBudgetKey === undefined ||
      fromTokenBalance === undefined ||
      (paysFeesFromSwapInput && feeHoldbackAmount === 0n)
    ) {
      return;
    }

    const budget = { key: receiveRecoveryBudgetKey, amount: maxAvailableAmount };
    setReceiveRecoveryBudget(budget);
    return () => {
      setReceiveRecoveryBudget((current) => (current === budget ? undefined : current));
    };
  }, [
    feeHoldbackAmount,
    fromTokenBalance,
    maxAvailableAmount,
    paysFeesFromSwapInput,
    receiveRecoveryBudgetKey,
    setReceiveRecoveryBudget,
  ]);

  const onMaxClick = useCallback(() => {
    if (maxAvailableAmount > 0n) {
      setFocusedInput("from");
      setFromTokenInputValue(formattedMaxAvailableAmount, true, "max");
    }
  }, [maxAvailableAmount, formattedMaxAvailableAmount, setFocusedInput, setFromTokenInputValue]);

  // Paying WSOL on Solana unwraps all of it into SOL: the receive token and the amount are fixed.
  const { isUnwrapAll: isSolanaUnwrapAll, receiveSwapTokens } = useSolanaUnwrapAll({
    isSolana,
    isSwap,
    fromToken,
    fromTokenBalance,
    fromTokenInputValue,
    toTokenAddress,
    swapTokens,
    setToTokenAddress,
    setFocusedInput,
    setFromTokenInputValue,
  });
  // SOL⇄WSOL is not a gmsol order: no route, price impact, fees or slippage to simulate.
  const hideSolanaSwapDetails = isSolana && (isWrapOrUnwrap || isSolanaUnwrapAll);

  const onKeepGasClick = useCallback(() => {
    if (formattedKeepGasAmount !== undefined) {
      setFocusedInput("from");
      setFromTokenInputValue(formattedKeepGasAmount, true);
    }
  }, [formattedKeepGasAmount, setFocusedInput, setFromTokenInputValue]);

  useRefillMaxOnFeeTokenChange({
    feeTokenAddress: gasPaymentTokenForMax?.address,
    payTokenAddress: maxPayTokenAddress,
    inputValue: fromTokenInputValue,
    selected: maxPayTokenAddress ? maxActions.selected : undefined,
    isReady: !maxActions.isLoading && (!expressOrdersEnabledForMax || expressGasPaymentTokenAmount !== undefined),
    maxAvailableAmount,
    onMaxClick,
  });

  const payMaxActionsProps =
    fromTokenBalance !== undefined && fromTokenBalance > 0n
      ? { state: maxActions, onMax: onMaxClick, onKeepGas: onKeepGasClick }
      : undefined;

  useTradeboxAcceptablePriceImpactValues({
    isUsdgConversionActive,
    isUsdgOrderAutoSubmitArmed: isEvmSwapRouteEnabled && usdgConversion.isOrderAutoSubmitArmed,
  });
  useTradeboxTPSLReset(priceImpactWarningState.setIsDismissed, isUsdgConversionActive);
  useUsdgPoolPayTokenDefault();

  const prevIsISwap = usePrevious(isSwap);

  useEffect(
    function updateInputAmounts() {
      if (!fromToken || !toToken || (!isSwap && !isIncrease)) {
        return;
      }

      // reset input values when switching between swap and position tabs
      if (prevIsISwap !== undefined && isSwap !== prevIsISwap) {
        setFocusedInput("from");

        setFromTokenInputValue("", true);
        return;
      }

      if (isSwap && swapAmounts) {
        if (focusedInput === "from") {
          const amountOut = paxosReceiveAmountOut ?? swapAmounts.amountOut;
          const newToValue = amountOut > 0 ? formatAmountFree(amountOut, toToken.decimals) : "";
          setToTokenInputValue(newToValue, false);
        } else {
          const newFromValue =
            swapAmounts.amountIn > 0 ? formatAmountFree(swapAmounts.amountIn, fromToken.decimals) : "";
          setFromTokenInputValue(newFromValue, false);
        }
      }

      if (isIncrease && increaseAmounts) {
        const visualMultiplier = BigInt(toToken.visualMultiplier ?? 1);
        if (focusedInput === "from") {
          // Skip backfill when increaseAmounts hasn't recalculated yet (prevents slider snap-back)
          if (increaseAmounts.initialCollateralAmount !== fromTokenAmount) {
            return;
          }

          setToTokenInputValue(
            increaseAmounts.indexTokenAmount > 0
              ? formatAmountFree(increaseAmounts.indexTokenAmount / visualMultiplier, toToken.decimals)
              : "",
            false
          );
        } else {
          const payAmount =
            isUsdgConvertFirstSetup &&
            leverageStrategy === "leverageBySize" &&
            increaseAmounts.swapStrategy.type !== "externalSwap"
              ? getConvertFirstPayAmount({ payAmount: increaseAmounts.initialCollateralAmount, maxAvailableAmount })
              : increaseAmounts.initialCollateralAmount;

          if (payAmount !== fromTokenAmount) {
            setFromTokenInputValue(payAmount > 0 ? formatAmountFree(payAmount, fromToken.decimals) : "", false);
          }
        }
      }
    },
    [
      focusedInput,
      fromToken,
      fromTokenAmount,
      increaseAmounts,
      isIncrease,
      isSwap,
      isUsdgConvertFirstSetup,
      leverageStrategy,
      maxAvailableAmount,
      paxosReceiveAmountOut,
      prevIsISwap,
      setFocusedInput,
      setFromTokenInputValue,
      setToTokenInputValue,
      swapAmounts,
      toToken,
    ]
  );

  useEffect(
    function validateLeverageOption() {
      if (leverageOption && leverageOption > maxAllowedLeverage / BASIS_POINTS_DIVISOR) {
        setLeverageOption(maxAllowedLeverage / BASIS_POINTS_DIVISOR);
      }
    },
    [leverageOption, maxAllowedLeverage, setLeverageOption]
  );

  useEffect(
    function tradeBoxInteractionStartedEffect() {
      if (fromTokenInputValue.length > 0) {
        let pair = "";

        if (isSwap) {
          pair = `${fromToken?.symbol}/${toToken?.symbol}`;
        } else if (marketInfo) {
          pair = marketInfo.name;
        }

        let sizeDeltaUsd: bigint | undefined = undefined;
        let amountUsd: bigint | undefined = undefined;
        let priceImpactDeltaUsd = 0n;
        let priceImpactPercentage = 0n;

        if (isIncrease && increaseAmounts) {
          sizeDeltaUsd = increaseAmounts.sizeDeltaUsd;
          priceImpactDeltaUsd = increaseAmounts.positionPriceImpactDeltaUsd;
          priceImpactPercentage = fees?.increasePositionPriceImpact?.precisePercentage ?? 0n;
        } else if (isSwap && swapAmounts) {
          amountUsd = swapAmounts.usdOut;
          priceImpactDeltaUsd = swapAmounts.swapStrategy.swapPathStats?.totalSwapPriceImpactDeltaUsd ?? 0n;
          priceImpactPercentage = fees?.swapPriceImpact?.precisePercentage ?? 0n;
        } else if (isTrigger && decreaseAmounts) {
          sizeDeltaUsd = decreaseAmounts.sizeDeltaUsd;
          priceImpactDeltaUsd = decreaseAmounts.totalPendingImpactDeltaUsd;
          priceImpactPercentage = fees?.totalPendingImpact?.precisePercentage ?? 0n;
        }

        const openInterestPercent = isLong
          ? chartHeaderInfo?.longOpenInterestPercentage
          : chartHeaderInfo?.shortOpenInterestPercentage;
        const fundingRate1h = isLong ? chartHeaderInfo?.fundingRateLong : chartHeaderInfo?.fundingRateShort;

        if (!pair) {
          return;
        }

        sendTradeBoxInteractionStartedEvent({
          pair,
          sizeDeltaUsd,
          priceImpactDeltaUsd,
          priceImpactPercentage,
          fundingRate1h,
          isExpress: networkFeatures.express && expressOrdersEnabled,
          isExpress1CT: networkFeatures.oneClickTrading && Boolean(subaccount),
          openInterestPercent,
          tradeType,
          tradeMode,
          amountUsd,
        });
      }
    },
    [
      chartHeaderInfo?.fundingRateLong,
      chartHeaderInfo?.fundingRateShort,
      chartHeaderInfo?.longOpenInterestPercentage,
      chartHeaderInfo?.shortOpenInterestPercentage,
      decreaseAmounts,
      expressOrdersEnabled,
      networkFeatures.express,
      networkFeatures.oneClickTrading,
      fees?.increasePositionPriceImpact?.precisePercentage,
      fees?.totalPendingImpact?.precisePercentage,
      fees?.swapPriceImpact?.precisePercentage,
      fromToken?.symbol,
      fromTokenInputValue.length,
      increaseAmounts,
      isIncrease,
      isLong,
      isSwap,
      isTrigger,
      marketInfo,
      subaccount,
      swapAmounts,
      toToken?.symbol,
      tradeMode,
      tradeType,
    ]
  );

  useEffect(
    function gasPaymentTokenChangedEffect() {
      const handleGasPaymentTokenChanged = () => {
        setFromTokenInputValue("", true);
      };
      window.addEventListener("gasPaymentTokenChanged", handleGasPaymentTokenChanged);

      return () => {
        window.removeEventListener("gasPaymentTokenChanged", handleGasPaymentTokenChanged);
      };
    },
    [setFromTokenInputValue]
  );

  const onSwitchTokens = useCallback(() => {
    setFocusedInput((old) => (old === "from" ? "to" : "from"));
    switchTokenAddresses();
    setFromTokenInputValue(toTokenInputValue || "", true);
    setToTokenInputValue(fromTokenInputValue || "", true);
  }, [
    fromTokenInputValue,
    setFocusedInput,
    setFromTokenInputValue,
    setToTokenInputValue,
    switchTokenAddresses,
    toTokenInputValue,
  ]);

  const onSelectToTokenAddress = useSelector(selectTradeboxChooseSuitableMarket);

  if (showDebugValues) {
    const swapPathStats = swapAmounts?.swapStrategy.swapPathStats || increaseAmounts?.swapStrategy.swapPathStats;

    if (swapPathStats) {
      // eslint-disable-next-line no-console
      throttleLog("Swap Path", {
        steps: swapPathStats.swapSteps,
        path: swapPathStats.swapPath.map((marketAddress) => marketsInfoData?.[marketAddress]?.name).join(" -> "),
        priceImpact: swapPathStats.swapSteps.map((step) => formatDeltaUsd(step.priceImpactDeltaUsd)).join(" -> "),
        usdOut: swapPathStats.swapSteps.map((step) => formatUsd(step.usdOut)).join(" -> "),
      });
    }
  }

  const handleFromInputTokenChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setFocusedInput("from");
      setFromTokenInputValue(event.target.value, true);
    },
    [setFocusedInput, setFromTokenInputValue]
  );
  const handleToInputTokenChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setFocusedInput("to");
      setToTokenInputValue(event.target.value, true);
    },
    [setFocusedInput, setToTokenInputValue]
  );
  const handleSelectFromTokenAddress = useCallback(
    (tokenAddress: string, isGmxAccount: boolean) => {
      if (isGmxAccount && networkFeatures.express && !expressOrdersEnabled) {
        setExpressOrdersEnabled(true);

        toastEnableExpress(() => setIsSettingsVisible(true));
      }

      onSelectFromTokenAddress(tokenAddress);
      setIsFromTokenGmxAccount(isGmxAccount);
    },
    [
      expressOrdersEnabled,
      networkFeatures.express,
      onSelectFromTokenAddress,
      setExpressOrdersEnabled,
      setIsFromTokenGmxAccount,
      setIsSettingsVisible,
    ]
  );
  const handleSelectToTokenAddress = useCallback(
    (token: Token) => onSelectToTokenAddress(token.address),
    [onSelectToTokenAddress]
  );
  const handleTriggerPriceInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => setTriggerPriceInputValue(e.target.value),
    [setTriggerPriceInputValue]
  );

  const setMarkPriceAsTriggerPrice = useCallback(() => {
    if (markPrice === undefined) {
      return;
    }

    setTriggerPriceInputValue(
      formatAmount(
        markPrice,
        USD_DECIMALS,
        calculateDisplayDecimals(markPrice, undefined, toToken?.visualMultiplier),
        undefined,
        undefined,
        toToken?.visualMultiplier
      )
    );
  }, [markPrice, setTriggerPriceInputValue, toToken?.visualMultiplier]);

  const handleTriggerMarkPriceClick = useCallback(
    () => setTriggerRatioInputValue(formatAmount(markRatio?.ratio, USD_DECIMALS, 10)),
    [markRatio?.ratio, setTriggerRatioInputValue]
  );
  const handleTriggerRatioInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      setTriggerRatioInputValue(e.target.value);
    },
    [setTriggerRatioInputValue]
  );

  const handleSelectMarket = useCallback(
    (indexName: string, marketInfo: MarketInfo) => onSelectToTokenAddress(marketInfo.indexToken.address),
    [onSelectToTokenAddress]
  );

  const handleFormSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!hasOpenModal() && !isCursorInside && (!submitButtonState.disabled || shouldDisableValidation)) {
        wrappedOnSubmit();
      }
    },
    [isCursorInside, wrappedOnSubmit, submitButtonState, shouldDisableValidation]
  );

  const payUsd = isIncrease ? increaseAmounts?.initialCollateralUsd : fromUsd;
  const receiveUsdOut =
    paxosReceiveAmountOut !== undefined && toToken
      ? convertToUsd(paxosReceiveAmountOut, toToken.decimals, toToken.prices.maxPrice)
      : swapAmounts?.usdOut;
  const receivePendingAmount =
    isSwap && !isFromTokenGmxAccount && paxosRoute.pendingConversion?.tokenAddress === toToken?.address
      ? paxosRoute.pendingConversion?.amount
      : undefined;
  const payPendingAmount =
    isSwap && !isFromTokenGmxAccount && paxosRoute.pendingConversion?.tokenAddress === fromToken?.address
      ? paxosRoute.pendingConversion?.amount
      : undefined;

  function renderTokenInputs() {
    return (
      <>
        <BuyInputSection
          topLeftLabel={t`Pay`}
          bottomLeftValue={payUsd !== undefined ? <UsdValue usd={payUsd} roundMode="floor" /> : ""}
          bottomRightValue={
            fromToken &&
            fromToken.balance !== undefined &&
            (fromToken.balance > 0n || payPendingAmount !== undefined) ? (
              <>
                {formatBalanceAmount(fromToken.balance, fromToken.decimals, undefined, {
                  isStable: fromToken.isStable,
                  showZero: payPendingAmount !== undefined,
                })}{" "}
                <span className="text-typography-secondary">{fromToken.symbol}</span>
                {payPendingAmount !== undefined && <PaxosPendingLabel amount={payPendingAmount} token={fromToken} />}
              </>
            ) : undefined
          }
          inputValue={fromTokenInputValue}
          onInputValueChange={handleFromInputTokenChange}
          maxActions={isSolanaUnwrapAll ? undefined : payMaxActionsProps}
          isDisabled={isSolanaUnwrapAll}
          qa="pay"
          maxDecimals={fromToken?.decimals}
          placeholder={TRADEBOX_INPUT_PLACEHOLDER}
        >
          {fromTokenAddress &&
            (!showGmxAccountPayTokens ? (
              <TokenSelector
                label={t`Pay`}
                chainId={isSolana ? networkId : chainId}
                tokenAddress={fromTokenAddress}
                tokenInfo={selectorInfoTokens[fromTokenAddress]}
                onSelectToken={(token) => {
                  handleSelectFromTokenAddress(token.address, false);
                }}
                tokens={swapTokens}
                infoTokens={infoTokens}
                showSymbolImage={true}
                showTokenImgInDropdown={true}
                missedCoinsPlace={MissedCoinsPlace.payToken}
                extendedSortSequence={sortedLongAndShortTokens}
                qa="collateral-selector"
              />
            ) : (
              <MultichainTokenSelector
                isConnected={wallet.isWalletConnected}
                openConnectModal={openConnectModal}
                walletIconUrls={walletIconUrls}
                chainId={chainId}
                srcChainId={srcChainId}
                label={t`Pay`}
                tokenAddress={fromTokenAddress}
                payChainId={isFromTokenGmxAccount ? GMX_ACCOUNT_PSEUDO_CHAIN_ID : undefined}
                onSelectTokenAddress={handleSelectFromTokenAddress}
                extendedSortSequence={sortedLongAndShortTokens}
                qa="collateral-selector"
                tokensData={tokensData}
                multichainTokens={multichainTokens}
              />
            ))}
        </BuyInputSection>

        {isSwap && (
          <>
            <div className="relative">
              {!isTwap && (
                <button
                  type="button"
                  disabled={!isSwitchTokensAllowed}
                  className={cx(
                    `absolute -top-19 left-1/2 flex size-36 -translate-x-1/2 cursor-pointer
                    items-center justify-center rounded-full bg-slate-600 text-typography-secondary`,
                    {
                      "hover:bg-[var(--color-fill-surfaceHover)] hover:bg-[linear-gradient(0deg,var(--color-slate-600),var(--color-slate-600))] hover:bg-blend-overlay":
                        isSwitchTokensAllowed,
                    }
                  )}
                  onClick={onSwitchTokens}
                  data-qa="swap-ball"
                >
                  <ArrowDownIcon className="block" />
                </button>
              )}
              <BuyInputSection
                topLeftLabel={isTwap ? t`Receive (approximate)` : t`Receive`}
                bottomLeftValue={
                  !isTwap && receiveUsdOut !== undefined ? (
                    <UsdValue
                      usd={isWrapOrUnwrap ? payUsd : focusedInput === "from" ? receiveUsdOut : toUsd}
                      roundMode={isWrapOrUnwrap ? "floor" : undefined}
                    />
                  ) : undefined
                }
                bottomRightValue={
                  !isTwap &&
                  toToken &&
                  toTokenBalance !== undefined &&
                  (toTokenBalance > 0n || receivePendingAmount !== undefined) ? (
                    <span className="inline-flex items-center">
                      {isFromTokenGmxAccount && (
                        <TokenIcon
                          symbol={toToken.symbol}
                          displaySize={14}
                          chainIdBadge={GMX_ACCOUNT_PSEUDO_CHAIN_ID}
                          className="mr-4"
                        />
                      )}
                      {formatBalanceAmount(toTokenBalance, toToken.decimals, toToken.symbol, {
                        isStable: toToken.isStable,
                        showZero: receivePendingAmount !== undefined,
                      })}
                      {receivePendingAmount !== undefined && (
                        <PaxosPendingLabel amount={receivePendingAmount} token={toToken} />
                      )}
                    </span>
                  ) : undefined
                }
                inputValue={toTokenInputValue}
                onInputValueChange={handleToInputTokenChange}
                qa="swap-receive"
                isDisabled={isTwap || isSolanaUnwrapAll}
                maxDecimals={toToken?.decimals}
                placeholder={TRADEBOX_INPUT_PLACEHOLDER}
              >
                {toTokenAddress && (
                  <TokenSelector
                    label={t`Receive`}
                    chainId={isSolana ? networkId : chainId}
                    tokenAddress={toTokenAddress}
                    // Solana mints are not in the SDK token config, so the selector cannot look them up by chainId.
                    tokenInfo={selectorInfoTokens[toTokenAddress]}
                    onSelectToken={handleSelectToTokenAddress}
                    tokens={receiveSwapTokens}
                    infoTokens={infoTokens}
                    showSymbolImage={true}
                    showBalances={true}
                    showTokenImgInDropdown={true}
                    extendedSortSequence={sortedLongAndShortTokens}
                    chainIdBadge={isFromTokenGmxAccount ? GMX_ACCOUNT_PSEUDO_CHAIN_ID : undefined}
                    qa="receive-selector"
                  />
                )}
              </BuyInputSection>
            </div>
          </>
        )}

        {isIncrease && (
          <BuyInputSection
            topLeftLabel={localizedTradeTypeLabels[tradeType!]}
            bottomLeftValue={
              increaseAmounts?.sizeDeltaUsd !== undefined ? (
                <UsdValue usd={increaseAmounts?.sizeDeltaUsd} fallbackToZero />
              ) : (
                ""
              )
            }
            bottomRightLabel={t`Leverage`}
            bottomRightValue={
              <LeverageValue
                leverage={isLeverageSliderEnabled ? leverage : increaseAmounts?.estimatedLeverage}
                fallback="-"
              />
            }
            inputValue={toTokenInputValue}
            onInputValueChange={handleToInputTokenChange}
            qa="buy"
            maxDecimals={toToken?.decimals}
            placeholder={TRADEBOX_INPUT_PLACEHOLDER}
          >
            {toTokenAddress && (
              <MarketSelector
                chainId={chainId}
                label={localizedTradeTypeLabels[tradeType!]}
                selectedIndexName={toToken ? getMarketIndexName({ indexToken: toToken, isSpotOnly: false }) : undefined}
                selectedMarketLabel={
                  toToken && (
                    <div className="flex items-center">
                      <TokenIcon className="mr-4" symbol={toToken.symbol} displaySize={20} />
                      <span>{getMarketIndexName({ indexToken: toToken, isSpotOnly: false })}</span>
                    </div>
                  )
                }
                markets={sortedAllMarkets ?? EMPTY_ARRAY}
                isSideMenu
                missedCoinsPlace={MissedCoinsPlace.marketDropdown}
                onSelectMarket={(_indexName, marketInfo) => onSelectToTokenAddress(marketInfo.indexToken.address)}
              />
            )}
          </BuyInputSection>
        )}
      </>
    );
  }

  function renderDecreaseSizeInput() {
    const closeDisplayMode: DisplayMode = closeSizeHook.showSizeInTokens ? "token" : "usd";
    const handleCloseDisplayModeChange = (mode: DisplayMode) => {
      if ((mode === "token") !== closeSizeHook.showSizeInTokens) {
        closeSizeHook.handleSizeToggle();
      }
    };

    const closeAlternateValue =
      closeDisplayMode === "token" ? (
        <UsdValue usd={closeSizeHook.closeSizeUsd} />
      ) : (
        formatCloseSizeInTokens(selectedPosition, closeSizeHook.closeSizeUsd)
      );

    return (
      <>
        <TradeInputField
          label={t`Close`}
          inputValue={closeSizeHook.closeSizeInput}
          onInputValueChange={closeSizeHook.handleInputChange}
          displayMode={closeDisplayMode}
          onDisplayModeChange={handleCloseDisplayModeChange}
          tokenSymbol={closeIndexToken?.symbol}
          tokenLabel={closeSizeHook.tokenLabel}
          alternateValue={closeAlternateValue}
          rightHeadline={
            selectedPosition?.sizeInUsd ? (
              <button
                type="button"
                className="flex items-center gap-4 text-typography-secondary hover:text-typography-primary"
                onClick={(e) => {
                  e.stopPropagation();
                  closeSizeHook.setMaxCloseSize();
                }}
              >
                {t`Max:`} <span className="numbers">{closeSizeHook.formattedMaxCloseSize}</span>
              </button>
            ) : undefined
          }
          qa="close"
          maxDecimals={closeSizeHook.inputDecimals}
        />
        {selectedPosition && selectedPosition.sizeInUsd > 0n && (
          <MarginPercentageSlider value={closeSizeHook.closePercentage} onChange={closeSizeHook.handleSliderChange} />
        )}
      </>
    );
  }

  function renderTriggerPriceInput() {
    const priceLabel = isLimit ? (tradeMode === TradeMode.Limit ? t`Limit price` : t`Stop price`) : t`Trigger price`;

    return (
      <BuyInputSection
        topLeftLabel={priceLabel}
        topRightLabel={t`Mark`}
        topRightValue={<UsdPriceValue price={markPrice} visualMultiplier={toToken?.visualMultiplier} />}
        onClickTopRightLabel={setMarkPriceAsTriggerPrice}
        inputValue={triggerPriceInputValue}
        onInputValueChange={handleTriggerPriceInputChange}
        qa="trigger-price"
        maxDecimals={USD_DECIMALS}
        placeholder={TRADEBOX_INPUT_PLACEHOLDER}
      >
        {t`USD`}
      </BuyInputSection>
    );
  }

  function renderTriggerRatioInput() {
    return (
      <BuyInputSection
        topLeftLabel={t`Limit price`}
        topRightLabel={t`Mark`}
        topRightValue={formatAmount(markRatio?.ratio, USD_DECIMALS, 4)}
        onClickTopRightLabel={handleTriggerMarkPriceClick}
        inputValue={triggerRatioInputValue}
        onInputValueChange={handleTriggerRatioInputChange}
        qa="trigger-price"
        maxDecimals={USD_DECIMALS}
        placeholder={TRADEBOX_INPUT_PLACEHOLDER}
      >
        {markRatio && (
          <>
            <TokenWithIcon symbol={markRatio.smallestToken.symbol} displaySize={20} /> <Trans>per</Trans>{" "}
            <TokenWithIcon symbol={markRatio.largestToken.symbol} displaySize={20} />
          </>
        )}
      </BuyInputSection>
    );
  }

  usePageEnter(
    isCursorInside && (!submitButtonState.disabled || shouldDisableValidation) ? wrappedOnSubmit : undefined
  );

  const buttonContent = (
    <Button
      qa="confirm-trade-button"
      data-one-click-ready={Boolean(
        submitButtonState.expressParams?.gasPaymentValidations.isValid &&
          submitButtonState.expressParams?.subaccountValidations?.isValid
      )}
      variant="primary-action"
      className="w-full [text-decoration:inherit]"
      onClick={wrappedOnSubmit}
      disabled={submitButtonState.disabled && !shouldDisableValidation}
    >
      {submitButtonState.text}
    </Button>
  );
  const button = submitButtonState.tooltipContent ? (
    <StandardTooltip
      className="w-full"
      content={submitButtonState.tooltipContent}
      handle={buttonContent}
      isHandlerDisabled={submitButtonState.disabled && !shouldDisableValidation}
      handleClassName="w-full"
      position="bottom"
      variant="none"
      contentClassName="w-full"
    />
  ) : (
    buttonContent
  );

  let nextLiqPriceFormatted = useMemo(() => {
    if (isTrigger && decreaseAmounts?.isFullClose) {
      return "-";
    }

    if (isIncrease && (increaseAmounts === undefined || increaseAmounts.sizeDeltaUsd === 0n)) {
      if (existingPositionForPreview) {
        return undefined;
      } else {
        return "-";
      }
    }

    return formatLiquidationPriceParts(nextPositionValues?.nextLiqPrice, {
      visualMultiplier: toToken?.visualMultiplier,
    });
  }, [
    isTrigger,
    decreaseAmounts?.isFullClose,
    isIncrease,
    increaseAmounts,
    nextPositionValues?.nextLiqPrice,
    toToken?.visualMultiplier,
    existingPositionForPreview,
  ]);

  const keepLeverage = useSelector(selectTradeboxKeepLeverage);
  const keepLeverageChecked = decreaseAmounts?.isFullClose ? false : keepLeverage ?? false;
  const setKeepLeverage = useSelector(selectTradeboxSetKeepLeverage);

  const tabsOptions = useMemo(() => {
    const modeToOptions = (mode: TradeMode) => ({
      value: mode,
      label: localizedTradeModeLabels[mode],
    });

    return availableTradeModes.map((mode) =>
      Array.isArray(mode)
        ? {
            label: t`More`,
            options: mode.map(modeToOptions),
          }
        : modeToOptions(mode as TradeMode)
    );
  }, [availableTradeModes, localizedTradeModeLabels]);

  const collateralWarnings = useCollateralWarnings();

  const [twapRecommendationDismissed, setTwapRecommendationDismissed] = useState(false);

  return (
    <form className="flex flex-col gap-8" onSubmit={handleFormSubmit} ref={formRef} {...orderAutoSubmitHandlers}>
      <div className="flex flex-col gap-12 rounded-b-8 bg-slate-900 pb-16">
        <div className="flex items-center justify-between">
          <Tabs
            options={tabsOptions}
            selectedValue={tradeMode}
            onChange={onSelectTradeMode}
            qa="trade-mode"
            className="w-full px-12"
            rightContent={
              <TradeInfoIcon tradeType={tradeType} tradePlace="tradebox" isTwapAvailable={isTwapModeAvailable} />
            }
            regularOptionClassname="!px-0"
            tabsWrapperClassName="gap-12"
          />
        </div>
        <div className="flex flex-col gap-12 px-12">
          <UsdgAddMarginReturnBanner isSwap={isSwap} />
          <div className="text-body-medium flex grow flex-col gap-14">
            <div className="flex flex-col gap-4">
              {isSwap && renderTokenInputs()}
              {isIncrease && (
                <TradeboxMarginFields
                  onSelectFromTokenAddress={handleSelectFromTokenAddress}
                  fromTokenInputValue={fromTokenInputValue}
                  setFromTokenInputValue={setFromTokenInputValue}
                  setFocusedInput={setFocusedInput}
                  toTokenInputValue={toTokenInputValue}
                  setToTokenInputValue={setToTokenInputValue}
                  triggerPriceInputValue={triggerPriceInputValue}
                  onTriggerPriceInputChange={handleTriggerPriceInputChange}
                  maxAvailableAmount={maxAvailableAmount}
                  maxActions={maxActions}
                  onKeepGasClick={onKeepGasClick}
                  onMarkPriceClick={setMarkPriceAsTriggerPrice}
                />
              )}
              {isTrigger && renderDecreaseSizeInput()}
              {isSwap && isLimit && renderTriggerRatioInput()}
              {isTrigger && renderTriggerPriceInput()}
            </div>

            {isSwap && paxosRoute.routes.isPaxosOffered && fromToken && toToken && (
              <PaxosRouteSelectorRow paxosRoute={paxosRoute} fromToken={fromToken} toToken={toToken} />
            )}

            {isTrigger && (
              <SyntheticsInfoRow
                label={t`Market`}
                value={
                  <MarketSelector
                    chainId={chainId}
                    label={t`Market`}
                    selectedIndexName={
                      toToken ? getMarketIndexName({ indexToken: toToken, isSpotOnly: false }) : undefined
                    }
                    markets={sortedAllMarkets ?? EMPTY_ARRAY}
                    isSideMenu
                    onSelectMarket={handleSelectMarket}
                  />
                }
              />
            )}

            {isPosition ? (
              <>
                <TradeboxPoolWarnings />

                {collateralWarnings}
              </>
            ) : null}

            {isTwap && (
              <TwapRows
                duration={duration}
                numberOfParts={numberOfParts}
                setNumberOfParts={setNumberOfParts}
                setDuration={setDuration}
                sizeUsd={isSwap ? payUsd : increaseAmounts?.sizeDeltaUsd}
                marketInfo={marketInfo}
                type={isSwap ? "swap" : "increase"}
                isLong={isLong}
                isSummaryHidden={closedMarketOrderState === "blocked"}
              />
            )}
          </div>
        </div>
        <div className="flex flex-col gap-14 px-12 pt-12">
          {isPosition &&
            isTrigger &&
            marketInfo?.tradeMath !== "gmsol" &&
            selectedPosition &&
            selectedPosition.leverage !== undefined && (
              <ToggleSwitch
                isChecked={keepLeverageChecked}
                setIsChecked={setKeepLeverage}
                disabled={decreaseAmounts?.isFullClose}
              >
                <span className="text-14 text-typography-secondary">
                  <Trans>Keep leverage at {formatLeverage(selectedPosition.leverage)}</Trans>
                </span>
              </ToggleSwitch>
            )}

          {!isTrigger && !isSwap && !isTwap && (!isLimit || networkFeatures.tpSlWithLimitIncrease) && <TPSLGroup />}
          {maxAutoCancelOrdersWarning}

          {isSwap && fromToken && toToken && (
            <PaxosRouteAlerts paxosRoute={paxosRoute} fromToken={fromToken} toToken={toToken} />
          )}

          {priceImpactWarningState.shouldShowWarning && !isPaxosRouteActive && !hideSolanaSwapDetails && (
            <HighPriceImpactOrFeesWarningCard
              priceImpactWarningState={priceImpactWarningState}
              swapPriceImpact={fees?.swapPriceImpact}
              swapProfitFee={fees?.swapProfitFee}
              executionFeeUsd={executionFee?.feeUsd}
              externalSwapFeeItem={fees?.externalSwapFee}
              maxNegativeImpactBps={marketInfo ? getMaxNegativeImpactBps(marketInfo) : undefined}
            />
          )}

          {feeDiscountError && !isSwap && (
            <AlertInfoCard hideClose type="warning">
              <Trans>Could not refresh your fee discount. Fees are estimated without it.</Trans>
            </AlertInfoCard>
          )}

          {isGmxAccountTradingPaused && <GmxAccountTradingPausedNotice />}

          {submitButtonState.bannerErrorContent && (
            <AlertInfoCard type="error" hideClose>
              {submitButtonState.bannerErrorContent}
            </AlertInfoCard>
          )}

          {networkFeatures.express && !isPaxosRouteActive && (
            <ExpressTradingWarningCard
              expressParams={submitButtonState.expressParams}
              payTokenAddress={!tradeFlags.isTrigger ? fromTokenAddress : undefined}
              isWrapOrUnwrap={!tradeFlags.isTrigger && isWrapOrUnwrap}
              disabled={shouldShowDepositButton}
              isGmxAccount={isFromTokenGmxAccount}
              // the instant-limit banner already offers the way out, so a second red card would only compete
              showExternalSwapWarnings={(tradeFlags.isSwap || tradeFlags.isIncrease) && !isUsdgConversionTooLarge}
              canFallBackToClassic={submitButtonState.canFallBackToClassic}
            />
          )}
          {twapRecommendation && !twapRecommendationDismissed && closedMarketOrderState !== "blocked" && (
            <AlertInfoCard onClose={() => setTwapRecommendationDismissed(true)}>
              <span>
                <span
                  className="cursor-pointer font-medium text-blue-text"
                  onClick={() => onSelectTradeMode(TradeMode.Twap)}
                >
                  <Trans>Use a TWAP order</Trans>
                </span>{" "}
                <Trans> for lower net price impact</Trans>
              </span>
            </AlertInfoCard>
          )}
          {isSwap && isLimit && !isTwap && !limitPriceWarningHidden && (
            <AlertInfoCard onClose={() => setLimitPriceWarningHidden(true)}>
              <Trans>
                Execution price may differ from limit price due to fees and price impact. You'll receive at least the
                minimum amount shown.{" "}
                <ExternalLink href="https://docs.gmx.io/docs/trading/order-types/#limit-orders" newTab>
                  Read more
                </ExternalLink>
                .
              </Trans>
            </AlertInfoCard>
          )}
          {increaseMaxLeverageAlert && <ResultingMarginAlertCard level={increaseMaxLeverageAlert} isTwap={isTwap} />}
          {!marginDepositSuggestionHidden && networkFeatures.collateralDepositAtPrice && (
            <MarginDepositSuggestionCard onClose={() => setMarginDepositSuggestionHidden(true)} />
          )}
          {showIncreaseLiquidationRiskWarning && (
            <LiquidatableIncreaseWarningCard positionKey={selectedPosition?.key} />
          )}
          {showIncreaseFreshPositionWarning && <FreshPositionIncreaseWarningCard isTpSlUnavailable />}
          {gasPaymentTokenWarningContent && !isPaxosRouteActive && (
            <AlertInfoCard hideClose type="warning">
              {gasPaymentTokenWarningContent}
            </AlertInfoCard>
          )}
          {showOffHoursWarning && (
            <AlertInfoCard hideClose type="warning">
              <div className="flex flex-col gap-8">
                <div>
                  <Trans>
                    Off-hours risk: when this market moves to off-hours mode, this position may be close to liquidation.
                    Consider lowering leverage or adding margin.
                  </Trans>
                </div>
                <div>
                  <Trans>
                    Off-hours: daily 17:00–18:15 New York time (weekends Fri 17:00 → Sun 18:15 New York time).
                  </Trans>
                </div>
                <ExternalLink href={OFF_HOURS_DOCS_URL} newTab>
                  <Trans>Read more</Trans>
                </ExternalLink>
              </div>
            </AlertInfoCard>
          )}

          {usdgConversion.tooLargeAlert && (
            <AlertInfoCard hideClose type="error">
              {usdgConversion.tooLargeAlert}
            </AlertInfoCard>
          )}
          {usdgConversion.convertFirstNote && (
            <AlertInfoCard hideClose type="info">
              {usdgConversion.convertFirstNote}
            </AlertInfoCard>
          )}
          {closedMarketOrderState && (
            <MarketClosedBanner
              state={closedMarketOrderState}
              onSwitchToLimit={() => onSelectTradeMode(TradeMode.Limit)}
            />
          )}

          <div>{button}</div>
        </div>
      </div>

      {!hideSolanaSwapDetails && (
        <div className={cx("flex flex-col gap-14 rounded-8 bg-slate-900", isTwap ? "p-4" : "p-12 pb-16")}>
          {isPaxosRouteActive && fromToken && toToken && (
            <PaxosRouteDetailsRows paxosRoute={paxosRoute} fromToken={fromToken} toToken={toToken} />
          )}
          {((isSwap && !isTwap && !isPaxosRouteActive) || (isIncrease && marketInfo?.tradeMath === "gmsol")) && (
            <MinReceiveRow allowedSlippage={allowedSlippage} />
          )}
          {usdgConversion.isConvertFirst && (
            <SyntheticsInfoRow
              label={
                <StandardTooltip
                  handle={t`Steps`}
                  content={
                    <Trans>
                      Your USDC converts to USDG first, then the order asks for a second signature. If you reject it or
                      leave, the USDG stays in your account.
                    </Trans>
                  }
                />
              }
              value={<Trans>Convert, then place order</Trans>}
            />
          )}
          {isTrigger && selectedPosition && decreaseAmounts?.receiveUsd !== undefined && (
            <SyntheticsInfoRow
              label={t`Receive`}
              value={
                <NumericValue
                  parts={formatTokenAmountWithUsdParts(
                    decreaseAmounts.receiveTokenAmount,
                    decreaseAmounts.receiveUsd,
                    collateralToken?.symbol,
                    collateralToken?.decimals
                  )}
                />
              }
              valueClassName="numbers"
            />
          )}

          {(isIncrease || isTrigger) && (
            <FundingPayoutRow
              fundingPayout={isIncrease ? increaseAmounts?.fundingPayout : decreaseAmounts?.fundingPayout}
              marketInfo={marketInfo}
            />
          )}

          {isTrigger && (
            <SyntheticsInfoRow
              label={t`PnL`}
              value={
                <ValueTransition
                  from={numberParts(
                    formatDeltaUsdParts(decreaseAmounts?.estimatedPnl),
                    " (",
                    formatPercentage(decreaseAmounts?.estimatedPnlPercentage, { signed: true }),
                    ")"
                  )}
                  to={
                    decreaseAmounts?.sizeDeltaUsd && decreaseAmounts.sizeDeltaUsd > 0
                      ? numberParts(
                          formatDeltaUsdParts(nextPositionValues?.nextPnl),
                          " (",
                          formatPercentage(nextPositionValues?.nextPnlPercentage, { signed: true }),
                          ")"
                        )
                      : undefined
                  }
                />
              }
            />
          )}
          {!(isTrigger && !selectedPosition) && !isSwap && !isTwap && (
            <SyntheticsInfoRow
              label={t`Liquidation price`}
              value={
                <ValueTransition
                  from={
                    existingPositionForPreview
                      ? formatLiquidationPriceParts(existingPositionForPreview.liquidationPrice, {
                          visualMultiplier: toToken?.visualMultiplier,
                        })
                      : undefined
                  }
                  to={nextLiqPriceFormatted}
                />
              }
            />
          )}
          {!isTwap && !isPaxosRouteActive && <PriceImpactFeesRow />}
          {!isPaxosRouteActive && (
            <TradeBoxAdvancedGroups
              slippageInputId={submitButtonState.slippageInputId}
              gasPaymentParams={getNetworkFeeGasPaymentParams({
                expressParams: submitButtonState.expressParams,
                tokensData,
                canFallBackToClassic: submitButtonState.canFallBackToClassic,
              })}
              totalExecutionFee={submitButtonState.totalExecutionFee}
              feeSource={getNetworkFeeSource({ isGmxAccount: isFromTokenGmxAccount })}
              nativeNetworkFee={nativeNetworkFee}
            />
          )}
        </div>
      )}
    </form>
  );
}

function getPaxosReceiveAmountOut(paxosRoute: TradeboxPaxosRoute): bigint | undefined {
  if (!paxosRoute.activePaxosRoute) {
    return undefined;
  }

  return paxosRoute.activeOption?.amountOut ?? 0n;
}
