import { Plural, t, Trans } from "@lingui/macro";
import cx from "classnames";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useKey, useLatest } from "react-use";
import { zeroAddress } from "viem";

import { ARBITRUM, getChainName, GMX_ACCOUNT_PSEUDO_CHAIN_ID } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import { getNetworkFeatures } from "config/features";
import { getCollateralCloseDestinationDialogHiddenKey } from "config/localStorage";
import { getUsdgConversionTokenAddress } from "config/usdgPools";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  useClosingPositionKeyState,
  useTokensData,
  useUserReferralInfo,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import {
  usePositionSeller,
  usePositionSellerKeepLeverage,
  usePositionSellerLeverageDisabledByCollateral,
} from "context/SyntheticsStateContext/hooks/positionSellerHooks";
import { selectIsGmxAccountTradingPaused } from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccount,
  selectBlockTimestampData,
  selectClosedMarkets,
  selectMarketsInfoData,
  selectMaxAutoCancelOrders,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { makeSelectOrdersByPositionKey } from "context/SyntheticsStateContext/selectors/orderSelectors";
import {
  selectPositionSellerAvailableReceiveTokens,
  selectPositionSellerDecreaseAmounts,
  selectPositionSellerDecreaseError,
  selectPositionSellerFees,
  selectPositionSellerIsNotEnoughReceiveTokenLiquidity,
  selectPositionSellerNextPositionValuesForDecrease,
  selectPositionSellerPosition,
  selectPositionSellerReceiveToken,
  selectPositionSellerSetDefaultReceiveToken,
  selectPositionSellerShouldSwap,
  selectPositionSellerSplitReceiveDecreaseAmounts,
  selectPositionSellerSwapAmounts,
} from "context/SyntheticsStateContext/selectors/positionSellerSelectors";
import { selectExecutionFeeBufferBps } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { makeSelectMarketPriceDecimals } from "context/SyntheticsStateContext/selectors/statsSelectors";
import { selectTradeboxAvailableTokensOptions } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useInitCollateralCloseDestination } from "domain/synthetics/express/useInitCollateralCloseDestination";
import { useExpressOrdersParams } from "domain/synthetics/express/useRelayerFeeHandler";
import {
  getExpressParamsForSubmit,
  getExpressTokenPermitBlockReason,
  getGasPaymentTokenToApprove,
  getNetworkFeeGasPaymentParams,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { getNetworkFeeSource, WALLET_NETWORK_FEE_SOURCE } from "domain/synthetics/fees/networkFeeSource";
import { getIsMarketClosed } from "domain/synthetics/markets/utils";
import { getMarginDepositCancelOrderParams } from "domain/synthetics/orders/marginDeposit";
import { getIsOrderBatchSent, OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import { getOrderTxnButtonOverride } from "domain/synthetics/orders/orderTxnSender";
import { buildClosePositionOrderBatch } from "domain/synthetics/orders/positionOrderBatches";
import { estimateWalletBatchOrderTxnCost } from "domain/synthetics/orders/sendBatchOrderTxn";
import { useIsCurrentOrderTxnTarget, useOrderTxnSender } from "domain/synthetics/orders/useOrderTxnSender";
import {
  getTwapCloseOrders,
  getTwapCloseAutoCancelSlots,
  getTwapClosePartsWithoutAutoCancel,
} from "domain/synthetics/orders/utils";
import { formatCloseSizeInTokens, formatLeverage, formatLiquidationPriceParts } from "domain/synthetics/positions";
import {
  getDecreaseReceiveOutputs,
  getIsSplitReceiveAvailable,
  getPositionSellerTradeFlags,
} from "domain/synthetics/trade";
import { getTwapRecommendation } from "domain/synthetics/trade/twapRecommendation";
import { TradeType } from "domain/synthetics/trade/types";
import { useCloseSizeInput } from "domain/synthetics/trade/useCloseSizeInput";
import { useDebugExecutionPrice } from "domain/synthetics/trade/useExecutionPrice";
import { ORDER_OPTION_TO_TRADE_MODE, OrderOption } from "domain/synthetics/trade/usePositionSellerState";
import { usePriceImpactWarningState } from "domain/synthetics/trade/usePriceImpactWarningState";
import {
  getCommonError,
  getExpressError,
  getNativeGasError,
  takeValidationResult,
  ValidationBannerErrorName,
} from "domain/synthetics/trade/utils/validation";
import { getIsHighSwapProfitFee } from "domain/synthetics/trade/utils/warnings";
import { getIsSwapTooLargeToFill } from "domain/synthetics/usdgPools/usdcConversion";
import { Token } from "domain/tokens";
import { getApproveButtonText, getGasPaymentTokenApprovalTooltip } from "domain/tokens/gasPaymentTokenApproval";
import { useTokenApproval } from "domain/tokens/useTokenApproval";
import { getWrappedTokenAddress } from "domain/tokens/utils";
import { useChainId } from "lib/chains";
import { useMultipleWalletExtensionsChainError } from "lib/chains/getMultipleWalletExtensionsChainError";
import { SMART_WALLET_CHAIN_UNAVAILABLE_ERROR } from "lib/errors/customErrors";
import { helperToast } from "lib/helperToast";
import { useLocalizedMap } from "lib/i18n";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { initDecreaseOrderMetricData, sendOrderSubmittedMetric, sendTxnValidationErrorMetric } from "lib/metrics/utils";
import { expandDecimals, formatAmountFree, formatDeltaUsdParts, formatPercentage, parseValue } from "lib/numbers";
import { EMPTY_ARRAY, getByKey } from "lib/objects";
import { useHasOutdatedUi } from "lib/useHasOutdatedUi";
import { userAnalytics } from "lib/userAnalytics";
import type { TokenApproveClickEvent, TokenApproveResultEvent } from "lib/userAnalytics/types";
import { useThrottledAsync } from "lib/useThrottledAsync";
import { switchNetwork } from "lib/wallets";
import { getContract } from "sdk/configs/contracts";
import { getNativeToken, getToken, NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { getMaxNegativeImpactBps } from "sdk/utils/fees/priceImpact";
import { DecreasePositionSwapType } from "sdk/utils/orders/types";
import { TradeMode } from "sdk/utils/trade";

import { useActiveForm } from "components/ActiveFormScope/ActiveFormScope";
import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import { AmountWithUsdBalance } from "components/AmountWithUsd/AmountWithUsd";
import Button from "components/Button/Button";
import { EmbeddedActionButton } from "components/Button/EmbeddedActionButton";
import { ColorfulBanner } from "components/ColorfulBanner/ColorfulBanner";
import {
  DecreaseReceiveOutputDisplay,
  getTokenDisplaySymbol,
  SplitReceiveTokensLabel,
} from "components/DecreaseReceiveOutput/DecreaseReceiveOutput";
import { getSmartWalletChainUnavailableToastContent } from "components/Errors/errorToasts";
import { ValidationBannerErrorContent } from "components/Errors/gasErrors";
import { GmxAccountTradingPausedNotice } from "components/GmxAccountTradingPausedNotice/GmxAccountTradingPausedNotice";
import { MarginDestinationSelector } from "components/MarginDestinationSelector/MarginDestinationSelector";
import { MarketClosedPositionBanner } from "components/MarketClosedBanner/MarketClosedBanner";
import Modal from "components/Modal/Modal";
import { NetworkFeeValue } from "components/NetworkFeeRow/NetworkFeeValue";
import { DeltaUsdValue } from "components/NumericValue/DeltaUsdValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import Tabs from "components/Tabs/Tabs";
import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";
import TokenIcon from "components/TokenIcon/TokenIcon";
import TokenSelector from "components/TokenSelector/TokenSelector";
import { ButtonTooltipWrapper } from "components/Tooltip/ButtonTooltipWrapper";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipReadMore, TooltipText } from "components/Tooltip/TooltipBlocks";
import { MarginPercentageSlider } from "components/TradeboxMarginFields/MarginPercentageSlider";
import { TradeInputField, DisplayMode } from "components/TradeboxMarginFields/TradeInputField";
import { FundingPayoutRow } from "components/TradeFeesRow/FundingPayoutRow";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

import InfoCircleIcon from "img/ic_info_circle_stroke.svg?react";
import SpinnerIcon from "img/ic_spinner.svg?react";

import { MarginDestinationDialog } from "./MarginDestinationDialog";
import { PositionSellerAdvancedRows } from "./PositionSellerAdvancedDisplayRows";
import {
  type EstimateRequest,
  GMX_ACCOUNT_CHECK_TIMEOUT_MS,
  useGetIsCurrentRequest,
  useShouldPreselectGmxAccountCloseDestination,
} from "./useShouldPreselectGmxAccountCloseDestination";
import { HighPriceImpactOrFeesWarningCard } from "../HighPriceImpactOrFeesWarningCard/HighPriceImpactOrFeesWarningCard";
import { SyntheticsInfoRow } from "../SyntheticsInfoRow";
import { getSplitReceiveSwapProfitFeeWarning } from "./SplitReceiveSwapProfitFeeWarning";
import { ExpressTradingWarningCard } from "../TradeBox/ExpressTradingWarningCard";
import { tradeModeLabels, tradeTypeLabels } from "../TradeBox/tradeboxConstants";
import TwapRows from "../TwapRows/TwapRows";
import { PositionSellerPriceImpactFeesRow } from "./rows/PositionSellerPriceImpactFeesRow";

import "./PositionSeller.scss";

const PNL_TOOLTIP_THRESHOLD = expandDecimals(10000, USD_DECIMALS);
const ORDER_OPTIONS = [{ value: OrderOption.Market }, { value: OrderOption.Twap }];

export function PositionSeller({ onOpenTpSl }: { onOpenTpSl?: (positionKey: string) => void } = {}) {
  const { networkId, srcChainId } = useChainId();
  const account = useSelector(selectAccount);
  return <PositionSellerForm key={`${networkId}:${srcChainId}:${account}`} onOpenTpSl={onOpenTpSl} />;
}

function PositionSellerForm({ onOpenTpSl }: { onOpenTpSl?: (positionKey: string) => void }) {
  const [closingPositionKey, setClosingPositionKey] = useClosingPositionKeyState();

  const onClose = useCallback(() => {
    setClosingPositionKey(undefined);
  }, [setClosingPositionKey]);
  const availableTokensOptions = useSelector(selectTradeboxAvailableTokensOptions);
  const availableReceiveTokens = useSelector(selectPositionSellerAvailableReceiveTokens);
  const tokensData = useTokensData();
  const { chainId, srcChainId, networkId } = useChainId();
  const account = useSelector(selectAccount);
  const sender = useOrderTxnSender();
  const { isWalletReady } = sender;
  const { gmxAccount, tokenApprovals, twap } = getNetworkFeatures(networkId);
  const orderOptions = useMemo(
    () => (twap ? ORDER_OPTIONS : ORDER_OPTIONS.filter((o) => o.value !== OrderOption.Twap)),
    [twap]
  );
  const { openConnectModal } = useConnectModal();
  const userReferralInfo = useUserReferralInfo();
  const hasOutdatedUi = useHasOutdatedUi();
  const multipleWalletExtensionsChainError = useMultipleWalletExtensionsChainError();
  const position = useSelector(selectPositionSellerPosition);
  const closedMarkets = useSelector(selectClosedMarkets);
  const isMarketClosed = getIsMarketClosed(closedMarkets, position?.marketAddress);
  const toToken = position?.indexToken;
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const settings = useSettings();
  const { shouldDisableValidationForTesting, expressOrdersEnabled } = settings;
  const isDirectArbitrum = networkId === ARBITRUM && srcChainId === undefined;
  const isGmxAccountTradingPaused = useSelector(selectIsGmxAccountTradingPaused);
  // while GMX Account trading is paused, a close on Arbitrum stays available as a wallet transaction paying to the wallet
  const isGmxAccountDestinationAvailable = expressOrdersEnabled && !isGmxAccountTradingPaused;
  const canChooseDestination = isDirectArbitrum && isGmxAccountDestinationAvailable;
  const defaultReceiveToGmxAccount = settings.receiveToGmxAccount ?? false;
  const [chosenReceiveToGmxAccount, setChosenReceiveToGmxAccount] = useState<boolean>();
  const isReceiveToGmxAccount = chosenReceiveToGmxAccount ?? defaultReceiveToGmxAccount;
  const effectiveIsReceiveToGmxAccount = gmxAccount && isReceiveToGmxAccount && isGmxAccountDestinationAvailable;
  const isGmxAccount = gmxAccount && (srcChainId !== undefined || effectiveIsReceiveToGmxAccount);
  const isSwitchToSettlementChainRequired = isGmxAccount && srcChainId !== undefined && isGmxAccountTradingPaused;
  const [isDestinationDialogVisible, setIsDestinationDialogVisible] = useState(false);
  const [isGmxAccountPreselectPending, setIsGmxAccountPreselectPending] = useState(false);

  const handleSetIsReceiveToGmxAccount = useCallback(
    (value: boolean) => {
      setChosenReceiveToGmxAccount(value);
      if (value !== defaultReceiveToGmxAccount) {
        setIsDestinationDialogVisible(true);
      }
    },
    [defaultReceiveToGmxAccount]
  );

  const localizedTradeModeLabels = useLocalizedMap(tradeModeLabels);
  const localizedTradeTypeLabels = useLocalizedMap(tradeTypeLabels);
  const blockTimestampData = useSelector(selectBlockTimestampData);
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const executionFeeBufferBps = useSelector(selectExecutionFeeBufferBps);

  const isVisible = Boolean(position);
  const target = { positionKey: closingPositionKey, orderKey: undefined };
  const isCurrentTarget = useIsCurrentOrderTxnTarget({ origin: OrderTxnOrigin.Close, target, isOpen: isVisible });
  const [submittingTarget, setSubmittingTarget] = useState<() => boolean>();
  const isSubmitting = submittingTarget === isCurrentTarget;

  const setDefaultReceiveToken = useSelector(selectPositionSellerSetDefaultReceiveToken);
  const marketDecimals = useSelector(makeSelectMarketPriceDecimals(position?.market.indexTokenAddress));

  const {
    allowedSlippage,
    closeUsdInputValue,
    defaultTriggerAcceptablePriceImpactBps,
    orderOption,
    handleSetOrderOption,
    receiveTokenAddress,
    setCloseUsdInputValue,
    setDefaultTriggerAcceptablePriceImpactBps,
    setReceiveTokenAddress,
    setSelectedTriggerAcceptablePriceImpactBps,
    triggerPriceInputValue,
    resetPositionSeller,
    setIsReceiveTokenChanged,
    isReceiveSeparated,
    setIsReceiveSeparated,
    setKeepLeverage,
    duration,
    numberOfParts,
    setDuration,
    setNumberOfParts,
  } = usePositionSeller();

  const closeSize = useCloseSizeInput({
    positionSizeInUsd: position?.sizeInUsd,
    positionSizeInTokens: position?.sizeInTokens,
    indexToken: toToken,
    initialPercentage: 100,
  });

  const fieldCloseUsdInputValue = formatAmountFree(closeSize.closeSizeUsd, USD_DECIMALS);

  useEffect(() => {
    if (closeUsdInputValue !== fieldCloseUsdInputValue) {
      setCloseUsdInputValue(fieldCloseUsdInputValue);
    }
  }, [closeUsdInputValue, fieldCloseUsdInputValue, setCloseUsdInputValue]);

  const tradeMode = ORDER_OPTION_TO_TRADE_MODE[orderOption];
  const tradeType = position ? (position.isLong ? TradeType.Long : TradeType.Short) : undefined;

  const [isTwapBannerDismissed, setIsTwapBannerDismissed] = useState(false);

  const isMarket = orderOption === OrderOption.Market;
  const closeSizeUsd = parseValue(closeUsdInputValue || "0", USD_DECIMALS) ?? 0n;

  const closePercentage = closeSize.closePercentage;

  // remembered for the close toast: the trader still wanted USDC and gets a convert link
  const [isUsdgChosenInsteadOfUsdc, setIsUsdgChosenInsteadOfUsdc] = useState(false);

  const setReceiveTokenManually = useCallback(
    (token: Token) => {
      setIsReceiveTokenChanged(true);
      setReceiveTokenAddress(token.address);
      setIsUsdgChosenInsteadOfUsdc(false);
    },
    [setReceiveTokenAddress, setIsReceiveTokenChanged]
  );

  const receiveToken = useSelector(selectPositionSellerReceiveToken);

  const closeSizeReset = closeSize.reset;

  useEffect(() => {
    if (!isVisible) {
      setIsDestinationDialogVisible(false);
      setChosenReceiveToGmxAccount(undefined);
      resetPositionSeller();
      closeSizeReset();
      setIsUsdgChosenInsteadOfUsdc(false);
    }
  }, [isVisible, resetPositionSeller, closeSizeReset]);

  const decreaseAmounts = useSelector(selectPositionSellerDecreaseAmounts);
  const positionOrders = useSelector(makeSelectOrdersByPositionKey(position?.key));

  // only market 100% closes: a TWAP close executes over a window where the deposit still protects the position
  const marginDepositCancelParams = useMemo(
    () => (isMarket && decreaseAmounts?.isFullClose ? getMarginDepositCancelOrderParams(positionOrders) : EMPTY_ARRAY),
    [isMarket, decreaseAmounts?.isFullClose, positionOrders]
  );

  const twapCloseOrders = useMemo(
    () => (isMarket && decreaseAmounts?.isFullClose ? getTwapCloseOrders(positionOrders) : EMPTY_ARRAY),
    [isMarket, decreaseAmounts?.isFullClose, positionOrders]
  );
  const manualTwapCloseParts = useMemo(() => getTwapClosePartsWithoutAutoCancel(twapCloseOrders), [twapCloseOrders]);
  const maxAutoCancelOrders = useSelector(selectMaxAutoCancelOrders);
  const twapCloseAutoCancelSlots = useMemo(
    () => getTwapCloseAutoCancelSlots(positionOrders, maxAutoCancelOrders),
    [positionOrders, maxAutoCancelOrders]
  );

  useDebugExecutionPrice(chainId, {
    skip: true,
    marketInfo: position?.marketInfo,
    sizeInUsd: position?.sizeInUsd,
    sizeInTokens: position?.sizeInTokens,
    sizeDeltaUsd: decreaseAmounts?.sizeDeltaUsd ? decreaseAmounts.sizeDeltaUsd * -1n : undefined,
    isLong: position?.isLong,
  });

  const swapAmounts = useSelector(selectPositionSellerSwapAmounts);

  const receiveUsd = swapAmounts?.usdOut || decreaseAmounts?.receiveUsd;
  const receiveOutputs = useMemo(
    () => getDecreaseReceiveOutputs({ decreaseAmounts, tokensData }),
    [decreaseAmounts, tokensData]
  );
  const splitReceiveDecreaseAmounts = useSelector(selectPositionSellerSplitReceiveDecreaseAmounts);
  const splitReceiveOutputs = useMemo(
    () => getDecreaseReceiveOutputs({ decreaseAmounts: splitReceiveDecreaseAmounts, tokensData }),
    [splitReceiveDecreaseAmounts, tokensData]
  );
  const isTwap = orderOption === OrderOption.Twap;
  const isSplitReceiveAvailable = getIsSplitReceiveAvailable(position, splitReceiveOutputs, { isTwap });

  const receiveTokenAmount = useMemo(() => {
    if (swapAmounts?.amountOut !== undefined) return swapAmounts.amountOut;
    if (!decreaseAmounts) return undefined;
    if (decreaseAmounts.decreaseSwapType === DecreasePositionSwapType.SwapCollateralTokenToPnlToken) {
      return decreaseAmounts.primaryOutput.amount;
    }

    return decreaseAmounts.receiveTokenAmount;
  }, [swapAmounts, decreaseAmounts]);

  const nextPositionValues = useSelector(selectPositionSellerNextPositionValuesForDecrease);
  const decreaseError = useSelector(selectPositionSellerDecreaseError);

  const { fees, executionFee } = useSelector(selectPositionSellerFees);

  const twapRecommendation = getTwapRecommendation({
    enabled: twap && orderOption !== OrderOption.Twap && Boolean(position),
    sizeDeltaUsd: decreaseAmounts?.sizeDeltaUsd,
    priceImpactPrecise: fees?.decreasePositionPriceImpact?.precisePercentage,
  });

  const priceImpactWarningState = usePriceImpactWarningState({
    collateralNetPriceImpact: fees?.collateralNetPriceImpact,
    swapPriceImpact: fees?.swapPriceImpact,
    swapProfitFee: fees?.swapProfitFee,
    executionFeeUsd: executionFee?.feeUsd,
    tradeFlags: getPositionSellerTradeFlags(position?.isLong, orderOption),
    payUsd: closeSizeUsd,
  });

  const shouldSwap = useSelector(selectPositionSellerShouldSwap);
  const usdgConversionTokenAddress = getUsdgConversionTokenAddress(chainId, position?.collateralTokenAddress);
  const isUsdcReceiveOnUsdgPosition =
    usdgConversionTokenAddress !== undefined && receiveToken?.address === usdgConversionTokenAddress;
  // one flag for the banner, the button and submit: an empty swap path would still execute and silently pay USDG
  const isUsdcReceiveUnfillable =
    isUsdcReceiveOnUsdgPosition &&
    shouldSwap &&
    position !== undefined &&
    getIsSwapTooLargeToFill({
      tokenIn: position.collateralToken,
      amountIn: decreaseAmounts?.receiveTokenAmount ?? 0n,
      swapPathStats: swapAmounts?.swapStrategy.swapPathStats,
    });
  const isNotEnoughReceiveTokenLiquidity = useSelector(selectPositionSellerIsNotEnoughReceiveTokenLiquidity);

  const positionCollateralSymbol = position?.collateralToken.symbol;

  const handleReceiveUsdgInstead = useCallback(() => {
    if (!position) return;

    setIsReceiveTokenChanged(true);
    setReceiveTokenAddress(position.collateralTokenAddress);
    setIsUsdgChosenInsteadOfUsdc(true);
  }, [position, setIsReceiveTokenChanged, setReceiveTokenAddress]);
  const setIsDismissedLatestRef = useLatest(priceImpactWarningState.setIsDismissed);

  const slippageInputId = useId();

  const isTwapUnavailable = isTwap && !orderOptions.some((option) => option.value === OrderOption.Twap);
  useEffect(() => {
    if (isTwapUnavailable) {
      handleSetOrderOption(OrderOption.Market);
    }
  }, [handleSetOrderOption, isTwapUnavailable]);

  const splitReceiveSwapProfitFeeWarning = getSplitReceiveSwapProfitFeeWarning({
    shouldShow: !isTwap && isSplitReceiveAvailable && !isReceiveSeparated,
    receiveTokenSymbol: getTokenDisplaySymbol(receiveToken),
    profitToken: position?.pnlToken,
    collateralToken: position?.collateralToken,
    swapProfitFee: fees?.swapProfitFee,
  });

  const twapSplitReceiveSwapProfitFeeWarning = getSplitReceiveSwapProfitFeeWarning({
    shouldShow: isTwap && isSplitReceiveAvailable && !isReceiveSeparated && getIsHighSwapProfitFee(fees?.swapProfitFee),
    receiveTokenSymbol: getTokenDisplaySymbol(position?.collateralToken),
    profitToken: position?.pnlToken,
    collateralToken: position?.collateralToken,
    swapProfitFee: fees?.swapProfitFee,
  });

  useEffect(() => {
    if (!isSplitReceiveAvailable && isReceiveSeparated) {
      setIsReceiveSeparated(false);
    }
  }, [isSplitReceiveAvailable, isReceiveSeparated, setIsReceiveSeparated]);

  useEffect(() => {
    if (isVisible) {
      setIsDismissedLatestRef.current(false);
      setIsTwapBannerDismissed(false);
    }
  }, [setIsDismissedLatestRef, isVisible, orderOption]);

  const swapPath = swapAmounts?.swapStrategy.swapPathStats?.swapPath;
  const referralCode = userReferralInfo?.referralCodeForTxn;
  const orderBatch = useMemo(() => {
    if (!account || !position) return undefined;
    if (position.marketInfo?.tradeMath !== "gmsol" && (!isWalletReady || !tokensData || !marketsInfoData)) {
      return undefined;
    }

    return buildClosePositionOrderBatch({
      chainId,
      account: position.account,
      position,
      decreaseAmounts,
      receiveToken,
      receiveUsd,
      swapPath: swapPath ?? [],
      executionFee,
      allowedSlippage,
      isMarket,
      isTwap,
      duration,
      numberOfParts,
      referralCode,
      marginDepositCancelParams,
      twapCloseAutoCancelSlots,
    });
  }, [
    account,
    allowedSlippage,
    chainId,
    decreaseAmounts,
    duration,
    executionFee,
    isMarket,
    isTwap,
    isWalletReady,
    marginDepositCancelParams,
    twapCloseAutoCancelSlots,
    marketsInfoData,
    numberOfParts,
    position,
    receiveToken,
    receiveUsd,
    referralCode,
    swapPath,
    tokensData,
  ]);
  const batchParams = orderBatch?.evmTxnParams;

  const { formId, isActiveForm } = useActiveForm();

  const destinationQuote = useExpressOrdersParams({
    label: "Position Seller",
    orderParams: batchParams,
    isGmxAccount,
    canSwitchGasPaymentToken: gmxAccount && isActiveForm,
    gasPaymentTokenFallback: "skipApproval",
  });

  const { isMultichainSubmitDisabled, expressParamsPromise, fastExpressParams, asyncExpressParams } = destinationQuote;
  const expressParams = isGmxAccountPreselectPending ? undefined : destinationQuote.expressParams;
  const isExpressLoading = destinationQuote.isLoading || isGmxAccountPreselectPending;

  const walletNativeBalance = getByKey(tokensData, zeroAddress)?.walletBalance;
  // a close the user could have sent from the GMX Account is sent from the wallet instead, paid in ETH
  const isWalletCloseWhilePaused = isDirectArbitrum && gmxAccount && expressOrdersEnabled && isGmxAccountTradingPaused;
  const getIsCurrentCloseTxnCostRequest = useGetIsCurrentRequest({
    isVisible,
    chainId,
    account,
    orderParams: batchParams,
  });
  const { data: closeTxnCostResult } = useThrottledAsync(
    async ({ params: { walletNativeBalance, ...params } }) => {
      const request: EstimateRequest = {
        requestedAt: Date.now(),
        chainId: params.chainId,
        account: params.account,
        batchParams: params.batchParams,
        balance: walletNativeBalance,
      };

      return { estimate: await estimateWalletBatchOrderTxnCost(params), request };
    },
    {
      params:
        isWalletCloseWhilePaused && account && batchParams && walletNativeBalance !== undefined
          ? { chainId, account, batchParams, walletNativeBalance }
          : undefined,
      throttleMs: 5000,
    }
  );
  const isCloseTxnCostCurrent =
    closeTxnCostResult !== undefined &&
    getIsCurrentCloseTxnCostRequest(closeTxnCostResult.request, walletNativeBalance);
  const closeTxnCost = isCloseTxnCostCurrent ? closeTxnCostResult?.estimate : undefined;
  // without a balance or an order there is nothing to estimate, so nothing to wait for
  const isCloseTxnCostPending =
    isWalletCloseWhilePaused &&
    account !== undefined &&
    batchParams !== undefined &&
    walletNativeBalance !== undefined &&
    !isCloseTxnCostCurrent;
  const [isCloseTxnCostTimedOut, setIsCloseTxnCostTimedOut] = useState(false);

  useEffect(() => {
    setIsCloseTxnCostTimedOut(false);
    if (!isCloseTxnCostPending) return;

    // a stalled estimate falls back to the keeper fee check instead of blocking the close
    const timeoutId = setTimeout(() => setIsCloseTxnCostTimedOut(true), GMX_ACCOUNT_CHECK_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, [isCloseTxnCostPending]);

  // the wallet pays the close transaction's gas on top of the keeper fee
  const closeNativeFee =
    executionFee === undefined
      ? undefined
      : executionFee.feeTokenAmount + (closeTxnCost && "gasCost" in closeTxnCost ? closeTxnCost.gasCost : 0n);

  const approvalTokens = useMemo(() => {
    const gasPaymentTokenToApprove = getGasPaymentTokenToApprove(expressParams);
    return gasPaymentTokenToApprove ? [gasPaymentTokenToApprove] : [];
  }, [expressParams]);

  const permitBlockReason = getExpressTokenPermitBlockReason(expressParams);

  const {
    tokensToApprove,
    isAllowanceLoaded: isAllowanceLoadedRaw,
    isApproving,
    handleApprove,
  } = useTokenApproval({
    chainId,
    spenderAddress: tokenApprovals ? getContract(chainId, "SyntheticsRouter") : undefined,
    tokens: approvalTokens,
    allowPermit: permitBlockReason === undefined,
    skip: !tokenApprovals || isGmxAccount,
    metric: {
      flow: "closePosition",
      isExpress: Boolean(expressParams),
      isExpress1CT: Boolean(expressParams?.subaccount),
      gasPaymentTokenAddress: expressParams?.gasPaymentParams?.gasPaymentTokenAddress,
      permitBlockReason,
    },
  });

  const isAllowanceLoaded = !tokenApprovals || (Boolean(orderBatch) && isAllowanceLoadedRaw);
  const buttonOverride = getOrderTxnButtonOverride({
    sender,
    origin: OrderTxnOrigin.Close,
    target,
    isCurrentTarget,
    isSubmitting,
    onChecked: onClose,
  });

  const { error, bannerErrorName, errorDescription } = useMemo(() => {
    if (!position) {
      return {};
    }

    if (isMarketClosed) {
      return { error: t`Market closed` };
    }

    const commonError = getCommonError({
      chainId,
      isConnected: isWalletReady,
      hasOutdatedUi,
    });

    const expressError = getExpressError({
      expressParams,
      tokensData,
    });

    const nativeGasError = isWalletCloseWhilePaused
      ? getNativeGasError({
          chainId,
          networkFee: closeNativeFee,
          // the estimate fails before the gas is known when the balance can't cover the keeper fee plus the gas
          nativeBalance: closeTxnCost && "isInsufficientFunds" in closeTxnCost ? 0n : walletNativeBalance,
        })
      : {};

    const validationResult = takeValidationResult(
      commonError,
      sender.blockingError,
      multipleWalletExtensionsChainError,
      decreaseError,
      nativeGasError,
      sender.getOrderBatchError({ orderBatch, isGmxAccount, requiresSettledTradeData: false }),
      expressError
    );

    if (validationResult.buttonErrorMessage) {
      return {
        error: validationResult.buttonErrorMessage,
        bannerErrorName: validationResult.bannerErrorName,
        errorDescription: validationResult.buttonTooltipMessage,
      };
    }

    // without the gas estimate for this close and balance, the keeper fee alone can't tell that the wallet can pay
    if (isCloseTxnCostPending && !isCloseTxnCostTimedOut) {
      return { error: t`Loading...` };
    }

    if (isUsdcReceiveUnfillable) {
      return { error: t`Too large to receive as USDC` };
    }

    if (isSubmitting) {
      return { error: t`Creating order...` };
    }

    return {};
  }, [
    chainId,
    closeNativeFee,
    closeTxnCost,
    decreaseError,
    expressParams,
    hasOutdatedUi,
    isMarketClosed,
    isGmxAccount,
    isUsdcReceiveUnfillable,
    isWalletCloseWhilePaused,
    isCloseTxnCostPending,
    isCloseTxnCostTimedOut,
    isSubmitting,
    isWalletReady,
    orderBatch,
    position,
    tokensData,
    multipleWalletExtensionsChainError,
    sender,
    walletNativeBalance,
  ]);

  // a wallet short of gas needs the max network fee plus the transaction gas, not the estimate after refund
  const isNetworkFeeRowPinned = bannerErrorName === ValidationBannerErrorName.insufficientNativeTokenBalance;
  const requiredNativeFeeUsd =
    executionFee && closeNativeFee !== undefined && executionFee.feeTokenAmount > 0n
      ? bigMath.mulDiv(executionFee.feeUsd, closeNativeFee, executionFee.feeTokenAmount)
      : undefined;

  async function submitOrder() {
    if (!isWalletReady) {
      openConnectModal?.();
      return;
    }

    if (isSwitchToSettlementChainRequired) {
      switchNetwork(chainId, true, { fallbackToAppSelectionOnError: true }).catch((error) => {
        if (error?.message === SMART_WALLET_CHAIN_UNAVAILABLE_ERROR) {
          helperToast.error(getSmartWalletChainUnavailableToastContent(chainId));
          return;
        }

        reportHandledRejection("positionSeller.switchToSettlementChain")(error);
      });
      return;
    }

    if (isAllowanceLoaded && tokensToApprove.length) {
      if (!chainId || isApproving) return;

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

      return;
    }

    if (isUsdcReceiveUnfillable) {
      return;
    }

    const metricData = initDecreaseOrderMetricData({
      collateralToken: position?.collateralToken,
      decreaseAmounts,
      hasExistingPosition: true,
      executionFee,
      orderType:
        batchParams?.createOrderParams[0]?.orderPayload.orderType ?? orderBatch?.createOrderParams[0]?.orderType,
      hasReferralCode: Boolean(userReferralInfo?.referralCodeForTxn),
      subaccount: expressParams?.subaccount,
      triggerPrice: undefined,
      marketInfo: position?.marketInfo,
      executionFeeBufferBps,
      isTwap,
      allowedSlippage,
      isLong: position?.isLong,
      place: "positionSeller",
      interactionId: undefined,
      priceImpactDeltaUsd: undefined,
      priceImpactPercentage: undefined,
      netRate1h: undefined,
      isExpress: Boolean(expressParams),
      duration,
      partsCount: numberOfParts,
      tradeMode: ORDER_OPTION_TO_TRADE_MODE[orderOption],
      fastExpressParams,
      asyncExpressParams,
      expressParams,
      chainId: srcChainId ?? networkId,
      isCollateralFromMultichain: srcChainId !== undefined,
      orderPayloads: batchParams?.createOrderParams.map((createOrderParams) => createOrderParams.orderPayload),
    });

    sendOrderSubmittedMetric(metricData.metricId);

    if (
      !orderBatch ||
      !sender.getIsOrderBatchSendable(orderBatch) ||
      !tokensData ||
      !marketsInfoData ||
      !position ||
      !receiveToken?.address
    ) {
      helperToast.error(t`Order submission failed`, {
        tradingErrorInfo: {
          actionName: "Close Position",
          collateral: position?.collateralToken?.symbol,
          requestId: metricData.requestId,
        },
      });
      sendTxnValidationErrorMetric(metricData.metricId);
      return;
    }

    setSubmittingTarget(() => isCurrentTarget);

    let awaitingQuote = true;
    try {
      const fulfilledExpressParams = await expressParamsPromise;
      awaitingQuote = false;
      // The signing session can change while the quote is pending, even on a pinned account page.
      if (!isCurrentTarget() || !sender.isWalletOwner(position.account)) {
        sendTxnValidationErrorMetric(metricData.metricId);
        return;
      }

      if (
        reportMultichainExpressSubmitError({
          isGmxAccount,
          expressParams: fulfilledExpressParams,
          tokensData,
          actionName: "Close Position",
          collateral: position.collateralToken.symbol,
          requestId: metricData.requestId,
          metricId: metricData.metricId,
        })
      ) {
        return;
      }

      const result = await sender.sendOrderTxn({
        orderBatch,
        isGmxAccount,
        expressParams: getExpressParamsForSubmit(fulfilledExpressParams),
        simulationParams: shouldDisableValidationForTesting ? undefined : { tokensData, blockTimestampData },
        tokenPermits: undefined,
        walletCallsBatch: undefined,
        callback: sender.makeOrderTxnCallback({
          metricId: metricData.metricId,
          requestId: metricData.requestId,
          slippageInputId,
          twapExitCleanup: manualTwapCloseParts.length
            ? { chainId, orderKeys: manualTwapCloseParts.map((part) => part.key) }
            : undefined,
          actionName: "Close Position",
          collateralSymbol: position.collateralToken.symbol,
          requestedReceiveTokenAddress: isUsdgChosenInsteadOfUsdc ? usdgConversionTokenAddress : receiveToken.address,
        }),
      });

      if (isCurrentTarget() && getIsOrderBatchSent({ orderBatch, result })) {
        // USDG positions always open on USDG; only remember a receive choice the next close will use.
        if (usdgConversionTokenAddress === undefined) setDefaultReceiveToken(receiveToken.address);
        onClose();
      }
    } catch (error) {
      if (awaitingQuote) sendTxnValidationErrorMetric(metricData.metricId);
      reportHandledRejection("positionSeller.submit")(error);
    } finally {
      setSubmittingTarget((pending) => (pending === isCurrentTarget ? undefined : pending));
    }
  }

  useEffect(
    function initReceiveToken() {
      if (!receiveTokenAddress && position?.collateralToken?.address) {
        const nativeToken = tokensData?.[NATIVE_TOKEN_ADDRESS] ?? getNativeToken(networkId);
        const collateralAddress = position.collateralToken.address;
        setReceiveTokenAddress(
          nativeToken && getWrappedTokenAddress(nativeToken) === collateralAddress
            ? nativeToken.address
            : collateralAddress
        );
      }
    },
    [networkId, position?.collateralToken, receiveTokenAddress, setReceiveTokenAddress, tokensData]
  );

  useEffect(() => {
    if (isTwap && decreaseAmounts) {
      if (
        defaultTriggerAcceptablePriceImpactBps === undefined ||
        defaultTriggerAcceptablePriceImpactBps !== bigMath.abs(decreaseAmounts.recommendedAcceptablePriceDeltaBps)
      ) {
        setDefaultTriggerAcceptablePriceImpactBps(bigMath.abs(decreaseAmounts.recommendedAcceptablePriceDeltaBps));
        setSelectedTriggerAcceptablePriceImpactBps(bigMath.abs(decreaseAmounts.recommendedAcceptablePriceDeltaBps));
      }
    }
  }, [
    decreaseAmounts,
    defaultTriggerAcceptablePriceImpactBps,
    isTwap,
    setDefaultTriggerAcceptablePriceImpactBps,
    setSelectedTriggerAcceptablePriceImpactBps,
  ]);

  const liqPriceRow = position && (
    <SyntheticsInfoRow
      label={t`Liquidation price`}
      value={
        <ValueTransition
          from={formatLiquidationPriceParts(position.liquidationPrice, {
            displayDecimals: marketDecimals,
            visualMultiplier: toToken?.visualMultiplier,
          })}
          to={
            decreaseAmounts?.isFullClose
              ? "-"
              : decreaseAmounts?.sizeDeltaUsd
                ? formatLiquidationPriceParts(nextPositionValues?.nextLiqPrice, {
                    displayDecimals: marketDecimals,
                    visualMultiplier: toToken?.visualMultiplier,
                  })
                : undefined
          }
        />
      }
    />
  );

  const receiveTokenRow = (
    <SyntheticsInfoRow
      label={t`Receive`}
      value={
        isReceiveSeparated ? (
          <DecreaseReceiveOutputDisplay
            outputs={receiveOutputs}
            className="max-w-full"
            secondaryValueClassName="!text-14"
          />
        ) : (
          receiveToken && (
            <TokenSelector
              label={t`Receive`}
              className={cx({
                "*:!text-yellow-300 hover:!text-yellow-300":
                  isNotEnoughReceiveTokenLiquidity || isUsdcReceiveUnfillable,
              })}
              chainId={chainId}
              showBalances={false}
              infoTokens={availableTokensOptions?.infoTokens}
              tokenAddress={receiveToken.address}
              tokenInfo={receiveToken}
              onSelectToken={setReceiveTokenManually}
              tokens={availableReceiveTokens}
              showTokenImgInDropdown={true}
              selectedTokenLabel={
                <span className="PositionSelector-selected-receive-token inline-flex items-center">
                  {canChooseDestination && (
                    <TokenIcon
                      className="mr-4"
                      symbol={receiveToken.symbol}
                      displaySize={20}
                      chainIdBadge={effectiveIsReceiveToGmxAccount ? GMX_ACCOUNT_PSEUDO_CHAIN_ID : ARBITRUM}
                    />
                  )}
                  <AmountWithUsdBalance
                    className={cx({
                      "*:!text-yellow-300 hover:!text-yellow-300":
                        isNotEnoughReceiveTokenLiquidity || isUsdcReceiveUnfillable,
                    })}
                    amount={isUsdcReceiveUnfillable ? decreaseAmounts?.receiveTokenAmount : receiveTokenAmount}
                    decimals={receiveToken.decimals}
                    symbol={receiveToken.symbol}
                    usd={receiveUsd}
                    isStable={receiveToken.isStable}
                    secondaryValueClassName="!text-14"
                  />
                </span>
              }
              extendedSortSequence={availableTokensOptions?.sortedLongAndShortTokens}
              topContent={
                canChooseDestination ? (
                  <div className="mb-16">
                    <div className="flex items-center justify-between gap-8">
                      <span className="text-14 text-typography-secondary">
                        <Trans>Send remaining margin to</Trans>
                      </span>
                      <MarginDestinationSelector
                        isReceiveToGmxAccount={isReceiveToGmxAccount}
                        onChangeDestination={handleSetIsReceiveToGmxAccount}
                      />
                    </div>
                  </div>
                ) : undefined
              }
            />
          )
        )
      }
    />
  );

  const twapReceiveRow = (
    <SyntheticsInfoRow
      label={t`Receive`}
      value={
        <DecreaseReceiveOutputDisplay
          outputs={receiveOutputs}
          className="max-w-full"
          secondaryValueClassName="!text-14"
          layout="stacked"
        />
      }
    />
  );

  const leverageCheckboxDisabledByCollateral = usePositionSellerLeverageDisabledByCollateral();
  const keepLeverage = usePositionSellerKeepLeverage();
  const keepLeverageChecked = decreaseAmounts?.isFullClose ? false : keepLeverage ?? false;

  let keepLeverageAtValue: string | undefined = "...";
  if (position?.leverage && !decreaseAmounts?.isFullClose) {
    keepLeverageAtValue = formatLeverage(position.leverage);
  }

  const keepLeverageText = <Trans>Keep leverage at {keepLeverageAtValue}</Trans>;

  const keepLeverageTextElem = leverageCheckboxDisabledByCollateral ? (
    <StandardTooltip
      handle={keepLeverageText}
      content={
        <TooltipContent>
          <TooltipText>
            <Trans>Position exceeds max allowed leverage.</Trans>
          </TooltipText>
          <TooltipReadMore href="https://docs.gmx.io/docs/trading/order-types/#max-leverage" />
        </TooltipContent>
      }
    />
  ) : (
    keepLeverageText
  );

  const shouldHidePnlPercentage = useMemo(() => {
    const fromPnl = position?.pnl;
    const toPnl = nextPositionValues?.nextPnl;

    if (fromPnl === undefined || toPnl === undefined) return false;

    return bigMath.abs(fromPnl) > PNL_TOOLTIP_THRESHOLD && bigMath.abs(toPnl) > PNL_TOOLTIP_THRESHOLD;
  }, [position?.pnl, nextPositionValues?.nextPnl]);

  const pnlRow = position && (
    <SyntheticsInfoRow
      label={t`PnL`}
      value={
        shouldHidePnlPercentage ? (
          <ValueTransition
            from={
              <StandardTooltip
                handle={<DeltaUsdValue deltaUsd={position.pnl} percentage={position.pnlPercentage} hidePercentage />}
                content={
                  <span className={position.pnl > 0n ? "text-green-500" : "text-red-500"}>
                    {formatPercentage(position.pnlPercentage, { signed: true })}
                  </span>
                }
              />
            }
            to={
              <StandardTooltip
                handle={
                  <DeltaUsdValue
                    deltaUsd={nextPositionValues?.nextPnl}
                    percentage={nextPositionValues?.nextPnlPercentage}
                    hidePercentage
                  />
                }
                content={
                  <span
                    className={
                      nextPositionValues?.nextPnl !== undefined && nextPositionValues.nextPnl > 0n
                        ? "text-green-500"
                        : "text-red-500"
                    }
                  >
                    {formatPercentage(nextPositionValues?.nextPnlPercentage, { signed: true })}
                  </span>
                }
              />
            }
          />
        ) : (
          <ValueTransition
            from={formatDeltaUsdParts(position.pnl, position.pnlPercentage)}
            to={formatDeltaUsdParts(nextPositionValues?.nextPnl, nextPositionValues?.nextPnlPercentage)}
          />
        )
      }
    />
  );

  const buttonState = useMemo(() => {
    if (buttonOverride) {
      return { text: buttonOverride.text, disabled: buttonOverride.disabled };
    }

    if (isMarketClosed) {
      return {
        text: t`Market closed`,
        disabled: !shouldDisableValidationForTesting,
      };
    }

    if (isSwitchToSettlementChainRequired) {
      return {
        text: t`Switch to ${getChainName(chainId)} to close`,
        disabled: false,
      };
    }

    if (!isAllowanceLoaded) {
      return {
        text: t`Loading...`,
        disabled: true,
      };
    }

    if (isExpressLoading || isMultichainSubmitDisabled) {
      return {
        text: (
          <>
            {t`Loading Express params...`}
            <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ),
        disabled: true,
      };
    }

    if (multipleWalletExtensionsChainError.buttonErrorMessage) {
      return {
        text: multipleWalletExtensionsChainError.buttonErrorMessage,
        errorDescription: multipleWalletExtensionsChainError.buttonTooltipMessage,
        disabled: true,
      };
    }

    if (tokensToApprove.length) {
      const tokenSymbol = getToken(chainId, tokensToApprove[0]).symbol;
      const approveButtonText = getApproveButtonText({ tokenSymbol, isGasPaymentToken: true });
      return {
        text: isApproving ? (
          <>
            {approveButtonText} <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ) : (
          approveButtonText
        ),
        errorDescription: getGasPaymentTokenApprovalTooltip(tokenSymbol),
        disabled: isApproving,
      };
    }

    let submitButtonText: string;

    if (error) {
      submitButtonText = error;
    } else if (tradeType !== undefined) {
      const directionLabel = localizedTradeTypeLabels[tradeType];
      const isFullClose = decreaseAmounts?.isFullClose ?? false;
      const actionLabel = isFullClose ? t`Close` : t`Decrease`;
      const isMarketMode = tradeMode === TradeMode.Market;

      if (isMarketMode) {
        submitButtonText = `${actionLabel} ${directionLabel}`;
      } else {
        const modeLabel = localizedTradeModeLabels[tradeMode];
        submitButtonText = `${modeLabel}: ${actionLabel} ${directionLabel}`;
      }
    } else {
      submitButtonText = t`Close`;
    }

    return {
      text: submitButtonText,
      errorDescription,
      disabled: Boolean(error) && !shouldDisableValidationForTesting,
    };
  }, [
    chainId,
    decreaseAmounts?.isFullClose,
    error,
    errorDescription,
    isAllowanceLoaded,
    isApproving,
    isExpressLoading,
    buttonOverride,
    isMarketClosed,
    isMultichainSubmitDisabled,
    isSwitchToSettlementChainRequired,
    localizedTradeModeLabels,
    localizedTradeTypeLabels,
    multipleWalletExtensionsChainError,
    shouldDisableValidationForTesting,
    tradeMode,
    tradeType,
    tokensToApprove,
  ]);

  const latestSubmit = useLatest({
    submitOrder,
    buttonOverride,
    isButtonDisabled: buttonState.disabled,
    closeUsdInputValue,
    fieldCloseUsdInputValue,
  });

  const syncCloseSizeWithField = useCallback(() => {
    const { closeUsdInputValue: stateValue, fieldCloseUsdInputValue: fieldValue } = latestSubmit.current;

    if (stateValue !== fieldValue) {
      flushSync(() => setCloseUsdInputValue(fieldValue));
    }
  }, [latestSubmit, setCloseUsdInputValue]);

  const handleSubmit = useCallback(async () => {
    // A check shown at click time must stay a check even if syncing the size would re-render the button.
    const displayedOverride = latestSubmit.current.buttonOverride;
    if (!displayedOverride) syncCloseSizeWithField();

    const current = latestSubmit.current;
    const override = displayedOverride ?? current.buttonOverride;
    if (override) {
      if (!override.disabled) await override.onClick?.();
      return;
    }
    if (!current.isButtonDisabled) await current.submitOrder();
  }, [latestSubmit, syncCloseSizeWithField]);

  useKey(
    "Enter",
    (event) => {
      if (!isVisible || event.defaultPrevented || event.repeat) return;
      event.preventDefault();
      submitButtonRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      void handleSubmit();
    },
    {},
    [isVisible, handleSubmit]
  );

  return (
    <div className="text-body-medium">
      <Modal
        activeFormId={formId}
        isVisible={isVisible}
        setIsVisible={onClose}
        label={(() => {
          if (!position) return t`Close`;
          const directionLabel = position.isLong ? t`Long` : t`Short`;
          const tokenLabel = `${closeSize.tokenLabel}/USD`;
          const isFullClose = decreaseAmounts?.isFullClose ?? false;
          const actionLabel = isFullClose ? t`close` : t`decrease`;
          const isMarketMode = tradeMode === TradeMode.Market;
          if (isMarketMode) {
            return `${directionLabel} ${tokenLabel} ${actionLabel}`;
          }
          const modeLabel = localizedTradeModeLabels[tradeMode];
          return `${modeLabel}: ${directionLabel} ${tokenLabel} ${actionLabel}`;
        })()}
        qa="position-close-modal"
        contentClassName="w-[380px]"
        contentPadding={false}
      >
        <div className="w-full">
          {position && (
            <>
              <div className="px-20 pt-16">
                <Tabs
                  type="inline"
                  options={orderOptions}
                  selectedValue={orderOption}
                  onChange={handleSetOrderOption}
                  qa="close-order-type"
                />
              </div>
              <div className="flex flex-col gap-4 px-20 py-16">
                <div className="flex flex-col gap-8">
                  <TradeInputField
                    label={t`Close`}
                    inputValue={closeSize.closeSizeInput}
                    onInputValueChange={closeSize.handleInputChange}
                    displayMode={closeSize.showSizeInTokens ? ("token" as DisplayMode) : ("usd" as DisplayMode)}
                    onDisplayModeChange={(mode: DisplayMode) => {
                      if ((mode === "token") !== closeSize.showSizeInTokens) {
                        closeSize.handleSizeToggle();
                      }
                    }}
                    tokenSymbol={toToken?.symbol}
                    tokenLabel={closeSize.tokenLabel}
                    alternateValue={
                      closeSize.showSizeInTokens ? (
                        <UsdValue usd={closeSize.closeSizeUsd} />
                      ) : (
                        formatCloseSizeInTokens(position, closeSize.closeSizeUsd)
                      )
                    }
                    rightHeadline={
                      <button
                        type="button"
                        className="flex items-center gap-4 text-typography-secondary hover:text-typography-primary"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeSize.setMaxCloseSize();
                        }}
                      >
                        {t`Max:`} <span className="numbers">{closeSize.formattedMaxCloseSize}</span>
                      </button>
                    }
                    qa="amount-input"
                    maxDecimals={closeSize.inputDecimals}
                  />
                  <MarginPercentageSlider value={closePercentage} onChange={closeSize.handleSliderChange} />
                </div>
              </div>

              {isTwap && (
                <div className="px-20 py-14">
                  <TwapRows
                    duration={duration}
                    numberOfParts={numberOfParts}
                    setNumberOfParts={setNumberOfParts}
                    setDuration={setDuration}
                    isLong={position.isLong}
                    sizeUsd={decreaseAmounts?.sizeDeltaUsd}
                    marketInfo={position.marketInfo}
                    type="decrease"
                    isSummaryHidden={isMarketClosed}
                  />
                </div>
              )}

              <div className="flex w-full flex-col gap-14 px-20 pb-14">
                {!isTwap && (
                  <ToggleSwitch
                    textClassName="text-typography-secondary"
                    isChecked={leverageCheckboxDisabledByCollateral ? false : keepLeverageChecked}
                    setIsChecked={setKeepLeverage}
                    disabled={leverageCheckboxDisabledByCollateral || decreaseAmounts?.isFullClose}
                  >
                    {keepLeverageTextElem}
                  </ToggleSwitch>
                )}

                {isSplitReceiveAvailable && (
                  <ToggleSwitch
                    textClassName="text-typography-secondary"
                    isChecked={isReceiveSeparated}
                    setIsChecked={setIsReceiveSeparated}
                  >
                    <SplitReceiveTokensLabel
                      profitToken={position?.pnlToken}
                      collateralToken={position?.collateralToken}
                    />
                  </ToggleSwitch>
                )}

                {isSwitchToSettlementChainRequired && <GmxAccountTradingPausedNotice onBeforeNavigation={onClose} />}

                {isWalletCloseWhilePaused && !bannerErrorName && (
                  <AlertInfoCard hideClose>
                    <Trans>
                      GMX Account trading is paused, so this close is sent from your wallet. The funds go to your{" "}
                      {getChainName(chainId)} wallet.
                    </Trans>
                  </AlertInfoCard>
                )}

                {bannerErrorName && !isSwitchToSettlementChainRequired && (
                  <AlertInfoCard type="error" hideClose>
                    <ValidationBannerErrorContent
                      validationBannerErrorName={bannerErrorName}
                      chainId={chainId}
                      gasPaymentTokenAddress={expressParams?.gasPaymentParams?.gasPaymentTokenAddress}
                      srcChainId={srcChainId}
                      onBeforeNavigation={onClose}
                    />
                  </AlertInfoCard>
                )}

                <ExpressTradingWarningCard
                  expressParams={expressParams}
                  payTokenAddress={undefined}
                  isWrapOrUnwrap={false}
                  isGmxAccount={isGmxAccount}
                  onAfterAction={onClose}
                />

                <HighPriceImpactOrFeesWarningCard
                  priceImpactWarningState={priceImpactWarningState}
                  swapPriceImpact={fees?.swapPriceImpact}
                  swapProfitFee={fees?.swapProfitFee}
                  executionFeeUsd={executionFee?.feeUsd}
                  maxNegativeImpactBps={position.marketInfo ? getMaxNegativeImpactBps(position.marketInfo) : undefined}
                  swapProfitFeeWarning={splitReceiveSwapProfitFeeWarning}
                />

                {twapSplitReceiveSwapProfitFeeWarning && (
                  <AlertInfoCard type="warning" hideClose>
                    {twapSplitReceiveSwapProfitFeeWarning}
                  </AlertInfoCard>
                )}

                {marginDepositCancelParams.length > 0 && !isMarketClosed && (
                  <AlertInfoCard hideClose>
                    <Plural
                      value={marginDepositCancelParams.length}
                      one="Closing will also cancel your pending margin deposit and return its funds."
                      other="Closing will also cancel your # pending margin deposits and return their funds."
                    />
                  </AlertInfoCard>
                )}

                {twapCloseOrders.length > 0 && (
                  <AlertInfoCard hideClose>
                    {manualTwapCloseParts.length > 0 ? (
                      <Trans>After the position closes, cancel any remaining TWAP parts in Orders.</Trans>
                    ) : (
                      <Plural
                        value={twapCloseOrders.length}
                        one="Closing will also cancel the remaining parts of your TWAP order."
                        other="Closing will also cancel the remaining parts of your # TWAP orders."
                      />
                    )}
                  </AlertInfoCard>
                )}

                {isUsdcReceiveUnfillable && (
                  <AlertInfoCard type="error" hideClose>
                    <Trans>
                      Too large to receive as USDC instantly.{" "}
                      <EmbeddedActionButton tone="link" onClick={handleReceiveUsdgInstead}>
                        Receive {positionCollateralSymbol} instead
                      </EmbeddedActionButton>{" "}
                      and convert it in the Swap tab after closing.
                    </Trans>
                  </AlertInfoCard>
                )}

                {twapRecommendation && !isTwapBannerDismissed && !isMarketClosed && (
                  <ColorfulBanner color="blue" icon={InfoCircleIcon} onClose={() => setIsTwapBannerDismissed(true)}>
                    <div className="flex flex-col gap-8">
                      <span>
                        <span
                          className="cursor-pointer font-medium text-blue-300"
                          onClick={() => {
                            handleSetOrderOption(OrderOption.Twap);
                          }}
                        >
                          <Trans>Use a TWAP order</Trans>
                        </span>{" "}
                        <Trans>for lower net price impact</Trans>
                      </span>
                    </div>
                  </ColorfulBanner>
                )}

                {isMarketClosed && (
                  <MarketClosedPositionBanner
                    action="close"
                    onAction={
                      onOpenTpSl
                        ? () => {
                            onClose();
                            onOpenTpSl(position.key);
                          }
                        : undefined
                    }
                  />
                )}

                <ButtonTooltipWrapper content={buttonState.errorDescription} isHandlerDisabled={buttonState.disabled}>
                  <Button
                    className="w-full"
                    variant="primary-action"
                    disabled={buttonState.disabled}
                    onClick={handleSubmit}
                    buttonRef={submitButtonRef}
                    qa="confirm-button"
                  >
                    {buttonState.text}
                  </Button>
                </ButtonTooltipWrapper>

                {!isTwap ? (
                  <>
                    {receiveTokenRow}
                    {liqPriceRow}
                    {pnlRow}
                  </>
                ) : (
                  twapReceiveRow
                )}

                <PositionSellerPriceImpactFeesRow />

                <FundingPayoutRow fundingPayout={decreaseAmounts?.fundingPayout} marketInfo={position?.marketInfo} />

                {isNetworkFeeRowPinned && executionFee && (
                  <SyntheticsInfoRow
                    label={t`Network fee`}
                    value={
                      <NetworkFeeValue
                        amount={closeNativeFee}
                        usd={requiredNativeFeeUsd}
                        decimals={executionFee.feeToken.decimals}
                        symbol={executionFee.feeToken.symbol}
                        source={WALLET_NETWORK_FEE_SOURCE}
                        isExpress={false}
                      />
                    }
                  />
                )}

                <PositionSellerAdvancedRows
                  triggerPriceInputValue={triggerPriceInputValue}
                  slippageInputId={slippageInputId}
                  gasPaymentParams={getNetworkFeeGasPaymentParams({ expressParams, tokensData })}
                  feeSource={getNetworkFeeSource({ isGmxAccount })}
                  isNetworkFeeRowHidden={isNetworkFeeRowPinned}
                />
              </div>
            </>
          )}
        </div>
      </Modal>

      {isDirectArbitrum && (
        <ArbitrumCloseDestination
          account={account}
          isVisible={isVisible}
          isEnabled={
            canChooseDestination &&
            chosenReceiveToGmxAccount === undefined &&
            !isReceiveToGmxAccount &&
            batchParams !== undefined
          }
          orderParams={batchParams}
          walletExpressOrdersParams={destinationQuote}
          setDestination={setChosenReceiveToGmxAccount}
          setPending={setIsGmxAccountPreselectPending}
          isDialogVisible={isDestinationDialogVisible}
          setIsDialogVisible={setIsDestinationDialogVisible}
          isReceiveToGmxAccount={isReceiveToGmxAccount}
        />
      )}
    </div>
  );
}

function ArbitrumCloseDestination({
  account,
  setDestination,
  setPending,
  isDialogVisible,
  setIsDialogVisible,
  isReceiveToGmxAccount,
  ...preselectParams
}: Parameters<typeof useShouldPreselectGmxAccountCloseDestination>[0] & {
  account: string | undefined;
  setDestination: (value: boolean) => void;
  setPending: (pending: boolean) => void;
  isDialogVisible: boolean;
  setIsDialogVisible: (visible: boolean) => void;
  isReceiveToGmxAccount: boolean;
}) {
  useInitCollateralCloseDestination();
  const [dialogHidden, setDialogHidden] = useLocalStorageSerializeKey(
    getCollateralCloseDestinationDialogHiddenKey(ARBITRUM, account),
    false
  );
  const { shouldPreselect, isPending } = useShouldPreselectGmxAccountCloseDestination(preselectParams);

  useLayoutEffect(() => {
    setPending(isPending);
    if (shouldPreselect) setDestination(true);
  }, [isPending, setPending, setDestination, shouldPreselect]);

  return (
    <MarginDestinationDialog
      isVisible={isDialogVisible && !dialogHidden}
      setIsVisible={setIsDialogVisible}
      chosenReceiveToGmxAccount={isReceiveToGmxAccount}
      setDialogHidden={setDialogHidden}
    />
  );
}
