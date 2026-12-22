import { msg, t, Trans } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { useCallback, useEffect, useMemo } from "react";
import { useKey } from "react-use";

import { getChainName, isSolanaNetwork } from "config/chains";
import { DEFAULT_ALLOWED_SWAP_SLIPPAGE_BPS, USD_DECIMALS } from "config/factors";
import { getNetworkFeatures } from "config/features";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  usePositionsConstants,
  useProDiscountFactor,
  useFeeDiscountFactor,
  useUserReferralInfo,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import { useMarketInfo } from "context/SyntheticsStateContext/hooks/marketHooks";
import {
  useEditingOrderState,
  useOrderEditorIsReceiveSeparatedState,
  useOrderEditorIsSubmittingState,
  useOrderEditorOrderBatch,
  useOrderEditorSizeInputValueState,
  useOrderEditorTriggerPriceInputValueState,
  useOrderEditorTriggerRatioInputValueState,
} from "context/SyntheticsStateContext/hooks/orderEditorHooks";
import {
  usePositionEditorOpenAtPrice,
  usePositionEditorPosition,
} from "context/SyntheticsStateContext/hooks/positionEditorHooks";
import {
  selectIsGmxAccountTradingPaused,
  selectIsSwitchToSettlementChainRequired,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectClosedMarkets,
  selectMarketsInfoData,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectOrderChangeConfig } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import {
  selectOrderEditorAcceptablePrice,
  selectOrderEditorAcceptablePriceImpactBps,
  selectOrderEditorAdditionalExecutionFee,
  selectOrderEditorReceiveTokens,
  selectOrderEditorDecreaseAmounts,
  selectOrderEditorDefaultAllowedSwapSlippageBps,
  selectOrderEditorCloseSizeInputState,
  selectOrderEditorExistingPosition,
  selectOrderEditorFindSwapPath,
  selectOrderEditorFromToken,
  selectOrderEditorIncreaseAmounts,
  selectOrderEditorInitialAcceptablePriceImpactBps,
  selectOrderEditorIsRatioInverted,
  selectOrderEditorIsRemainingPositionAboveMaxLeverage,
  selectOrderEditorStoredWithdrawalWarning,
  selectOrderEditorMarginDepositProjections,
  selectOrderEditorMarkRatio,
  selectOrderEditorMarkRatioInputValue,
  selectOrderEditorMaxAllowedLeverage,
  selectOrderEditorMinOutputAmount,
  selectOrderEditorNextPositionValuesForIncrease,
  selectOrderEditorIncreaseResultingPositionMarginState,
  selectOrderEditorIsIncreaseExecutableNow,
  selectOrderEditorNextPositionValuesWithoutPnlForIncrease,
  selectOrderEditorPositionKey,
  selectOrderEditorPositionOrderError,
  selectOrderEditorIsWaitingForPosition,
  selectOrderEditorTpSlEstimatedPnl,
  selectOrderEditorTpSlLiqPriceWarning,
  selectOrderEditorPriceImpactFeeBps,
  selectOrderEditorReceiveOutputs,
  selectOrderEditorSelectedAllowedSwapSlippageBps,
  selectOrderEditorSetAcceptablePriceImpactBps,
  selectOrderEditorSetDefaultAllowedSwapSlippageBps,
  selectOrderEditorSetSelectedAllowedSwapSlippageBps,
  selectOrderEditorSizeDeltaUsd,
  selectOrderEditorUpdateSizeDeltaUsd,
  selectOrderEditorTotalSwapImpactBps,
  selectOrderEditorTriggerPrice,
  selectOrderEditorTriggerRatio,
} from "context/SyntheticsStateContext/selectors/orderEditorSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { switchToSettlementChain } from "domain/multichain/switchToSettlementChain";
import { isBoundaryAcceptablePrice } from "domain/prices";
import { getIsGmxAccountOrder } from "domain/synthetics/express/feeBalance";
import { useOrdersActionExpressParams } from "domain/synthetics/express/useOrdersActionExpressParams";
import {
  getExpressParamsForSubmit,
  getNetworkFeeGasPaymentParams,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { getNetworkFeeSource } from "domain/synthetics/fees/networkFeeSource";
import useUiFeeFactorRequest from "domain/synthetics/fees/utils/useUiFeeFactor";
import { getIsMarketClosed } from "domain/synthetics/markets/utils";
import { formatOrderChangeDelay, getOrderChangeFillRiskMessage } from "domain/synthetics/orderChanges/orderChangeTexts";
import {
  EditingOrderSource,
  OrderInfo,
  PositionOrderInfo,
  SwapOrderInfo,
  isIncreaseOrderType,
  isLimitDecreaseOrderType,
  isLimitIncreaseOrderType,
  isLimitSwapOrderType,
  isStopIncreaseOrderType,
  isStopLossOrderType,
  isSwapOrderType,
  isTriggerDecreaseOrderType,
} from "domain/synthetics/orders";
import { getMarginDepositRiskLevel, isMarginDepositOrder } from "domain/synthetics/orders/marginDeposit";
import { getIsOrderBatchSent, OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import { getOrderTxnButtonOverride } from "domain/synthetics/orders/orderTxnSender";
import { formatTriggerPriceInputValue, usesStoredTriggerPrice } from "domain/synthetics/orders/triggerPriceInput";
import { useIsCurrentOrderTxnTarget, useOrderTxnSender } from "domain/synthetics/orders/useOrderTxnSender";
import { useWalletOrderTxnNativeFee } from "domain/synthetics/orders/useWalletOrderTxnNativeFee";
import {
  formatAcceptablePriceParts,
  formatLeverage,
  formatLeverageParts,
  formatLiquidationPriceParts,
  getNameByOrderType,
  substractMaxLeverageSlippage,
} from "domain/synthetics/positions";
import { convertToTokenAmount, convertToUsd, getTokenData } from "domain/synthetics/tokens";
import { getMarkPrice } from "domain/synthetics/trade";
import { useCloseSizeInput } from "domain/synthetics/trade/useCloseSizeInput";
import {
  findMaxLeverageIncrease,
  type MaxLeverageIncreaseParams,
} from "domain/synthetics/trade/utils/maxLeverageSearch";
import {
  getConditionalDepositWarning,
  getCommonError,
  getExpressError,
  getIsMaxLeverageExceeded,
  takeValidationResult,
} from "domain/synthetics/trade/utils/validation";
import {
  getIsIncreaseResultingPositionLiquidatable,
  getIsPositionLiquidatedBeforeTrigger,
} from "domain/synthetics/trade/utils/warnings";
import { getIsHighSwapProfitFee } from "domain/synthetics/trade/utils/warnings";
import { TokensRatioAndSlippage } from "domain/tokens";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { useChainId } from "lib/chains";
import { useMultipleWalletExtensionsChainError } from "lib/chains/getMultipleWalletExtensionsChainError";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import {
  calculateDisplayDecimals,
  formatAmount,
  formatAmountFree,
  formatBalanceAmount,
  parseValue,
  trimZeroDecimals,
} from "lib/numbers";
import { getByKey } from "lib/objects";
import { useHasOutdatedUi } from "lib/useHasOutdatedUi";
import { sendEditOrderEvent } from "lib/userAnalytics";
import { getPositiveOrNegativeClass } from "lib/utils";
import { bigMath } from "sdk/utils/bigmath";
import { getFeeItem } from "sdk/utils/fees";
import { getIsOrderChangeEnabled, isDelayedOrderType } from "sdk/utils/orderChanges/utils";
import { OrderType } from "sdk/utils/orders/types";
import { getIsMaxLeverageMarginReason } from "sdk/utils/trade/increaseMarginCheck";

import { AcceptablePriceImpactInputRow } from "components/AcceptablePriceImpactInputRow/AcceptablePriceImpactInputRow";
import { useActiveForm } from "components/ActiveFormScope/ActiveFormScope";
import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import Button from "components/Button/Button";
import BuyInputSection from "components/BuyInputSection/BuyInputSection";
import { ColorfulButtonLink } from "components/ColorfulBanner/ColorfulBanner";
import {
  DecreaseReceiveOutputDisplay,
  SplitReceiveTokensLabel,
} from "components/DecreaseReceiveOutput/DecreaseReceiveOutput";
import { ValidationBannerErrorContent } from "components/Errors/gasErrors";
import { GmxAccountTradingPausedNotice } from "components/GmxAccountTradingPausedNotice/GmxAccountTradingPausedNotice";
import { MarginDepositInsufficientMessage } from "components/MarginRemediation/MarginRemediationActions";
import { MarketClosedBanner } from "components/MarketClosedBanner/MarketClosedBanner";
import Modal from "components/Modal/Modal";
import { NetworkFeeValue } from "components/NetworkFeeRow/NetworkFeeValue";
import { DeltaUsdValue } from "components/NumericValue/DeltaUsdValue";
import { LiquidationPriceValue } from "components/NumericValue/LiquidationPriceValue";
import { NumericValue } from "components/NumericValue/NumericValue";
import { UsdPriceValue } from "components/NumericValue/UsdPriceValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import { getSplitReceiveSwapProfitFeeWarning } from "components/PositionSeller/SplitReceiveSwapProfitFeeWarning";
import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import {
  TooltipAction,
  TooltipContent,
  TooltipReadMore,
  TooltipRow,
  TooltipText,
} from "components/Tooltip/TooltipBlocks";
import { MarginPercentageSlider } from "components/TradeboxMarginFields/MarginPercentageSlider";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

import SpinnerIcon from "img/ic_spinner.svg?react";

import { AllowedSwapSlippageInputRow } from "../AllowedSwapSlippageInputRowImpl/AllowedSwapSlippageInputRowImpl";
import { SyntheticsInfoRow } from "../SyntheticsInfoRow";
import { ExpressTradingWarningCard } from "../TradeBox/ExpressTradingWarningCard";
import { FreshPositionIncreaseWarningCard } from "../TradeBox/FreshPositionIncreaseWarningCard";
import { LiquidatableIncreaseWarningCard } from "../TradeBox/LiquidatableIncreaseWarningCard";
import { ResultingMarginAlertCard } from "../TradeBox/ResultingMarginWarningCard";

import "./OrderEditor.scss";

type Props = {
  order: OrderInfo;
  source: EditingOrderSource;
  onClose: () => void;
  onBack?: () => void;
};

export function OrderEditor(p: Props) {
  const { _ } = useLingui();
  const { chainId, srcChainId, networkId } = useChainId();
  const { express: supportsExpress } = getNetworkFeatures(networkId);
  const isEvmNetwork = !isSolanaNetwork(networkId);
  const sender = useOrderTxnSender();
  const tokensData = useSelector(selectTokensData);
  const hasOutdatedUi = useHasOutdatedUi();
  const multipleWalletExtensionsChainError = useMultipleWalletExtensionsChainError();
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const closedMarkets = useSelector(selectClosedMarkets);
  // the order waits for the reopen; the note matches the one shown when the order is created
  const isMarketClosed = !isSwapOrderType(p.order.orderType) && getIsMarketClosed(closedMarkets, p.order.marketAddress);
  const orderChangeConfig = useSelector(selectOrderChangeConfig);
  const isDelayedEdit = getIsOrderChangeEnabled(orderChangeConfig) && isDelayedOrderType(p.order.orderType);
  const [isSubmitting, acquireSubmission] = useOrderEditorIsSubmittingState();
  const isCurrentDraft = useSelector((s) => s.orderEditor.isCurrentDraft);
  const beginInitialization = useSelector((s) => s.orderEditor.beginInitialization);
  const closeSizeInputState = useSelector(selectOrderEditorCloseSizeInputState);
  const openedTriggerPrice = useSelector((s) => s.orderEditor.openedInitial?.triggerPrice);

  const [sizeInputValue, setSizeInputValue] = useOrderEditorSizeInputValueState();
  const [triggerPriceInputValue, setTriggerPriceInputValue] = useOrderEditorTriggerPriceInputValueState();
  const [triggerRatioInputValue, setTriggerRatioInputValue] = useOrderEditorTriggerRatioInputValueState();

  const isMarginDeposit = isMarginDepositOrder(p.order);

  const sizeDeltaUsd = useSelector(selectOrderEditorSizeDeltaUsd);
  const updateSizeDeltaUsd = useSelector(selectOrderEditorUpdateSizeDeltaUsd);
  const positionOrderError = useSelector(selectOrderEditorPositionOrderError);
  const triggerPrice = useSelector(selectOrderEditorTriggerPrice);
  const liqPriceWarning = useSelector(selectOrderEditorTpSlLiqPriceWarning);
  const tpSlEstimatedPnl = useSelector(selectOrderEditorTpSlEstimatedPnl);
  const isRemainingPositionAboveMaxLeverage = useSelector(selectOrderEditorIsRemainingPositionAboveMaxLeverage);
  const storedWithdrawalWarning = useSelector(selectOrderEditorStoredWithdrawalWarning);
  const storedWithdrawalText =
    storedWithdrawalWarning &&
    formatBalanceAmount(
      storedWithdrawalWarning.withdrawalAmount,
      storedWithdrawalWarning.collateralToken.decimals,
      storedWithdrawalWarning.collateralToken.symbol,
      { isStable: storedWithdrawalWarning.collateralToken.isStable }
    );
  const storedWithdrawalLeverageText = formatLeverage(storedWithdrawalWarning?.nextLeverage) ?? "-";
  const fromToken = useSelector(selectOrderEditorFromToken);
  const markRatio = useSelector(selectOrderEditorMarkRatio);
  const markRatioInputValue = useSelector(selectOrderEditorMarkRatioInputValue);
  const isRatioInverted = useSelector(selectOrderEditorIsRatioInverted);
  const triggerRatio = useSelector(selectOrderEditorTriggerRatio);
  const minOutputAmount = useSelector(selectOrderEditorMinOutputAmount);

  const market = useMarketInfo(p.order.marketAddress);
  const indexToken = getTokenData(tokensData, market?.indexTokenAddress);
  const markPrice = indexToken?.prices
    ? getMarkPrice({
        prices: indexToken.prices,
        isIncrease: isIncreaseOrderType(p.order.orderType),
        isLong: p.order.isLong,
      })
    : undefined;
  const existingPosition = useSelector(selectOrderEditorExistingPosition);
  const editingPosition = usePositionEditorPosition();

  const additionalExecutionFee = useSelector(selectOrderEditorAdditionalExecutionFee);

  const positionOrder = p.order as PositionOrderInfo | undefined;
  const positionIndexToken = positionOrder?.indexToken;
  const indexTokenAmount = useMemo(
    () =>
      positionIndexToken ? convertToTokenAmount(sizeDeltaUsd, positionIndexToken.decimals, triggerPrice) : undefined,
    [positionIndexToken, sizeDeltaUsd, triggerPrice]
  );
  const isPositionLiquidatedBeforeTrigger = useMemo(() => {
    if (!positionOrder || !isLimitIncreaseOrderType(positionOrder.orderType)) {
      return false;
    }

    // a margin deposit never becomes a fresh position
    if (isMarginDeposit) {
      return false;
    }

    return getIsPositionLiquidatedBeforeTrigger({
      liqPrice: existingPosition?.liquidationPrice,
      triggerPrice,
      isLong: positionOrder.isLong,
    });
  }, [existingPosition?.liquidationPrice, isMarginDeposit, positionOrder, triggerPrice]);

  const existingPositionForPreview = isPositionLiquidatedBeforeTrigger ? undefined : existingPosition;

  const nextPositionValuesForIncrease = useSelector(selectOrderEditorNextPositionValuesForIncrease);
  const nextPositionValuesWithoutPnlForIncrease = useSelector(selectOrderEditorNextPositionValuesWithoutPnlForIncrease);
  const marginDepositProjections = useSelector(selectOrderEditorMarginDepositProjections);

  const marginDepositRisk = useMemo(() => {
    if (!isMarginDeposit) {
      return undefined;
    }

    const riskParams = {
      isLong: p.order.isLong,
      triggerPrice,
      currentLiqPrice: existingPosition?.liquidationPrice,
      nextLiqPrice: marginDepositProjections?.nextLiqPrice,
    };

    return {
      level: getMarginDepositRiskLevel(riskParams),
      warning: getConditionalDepositWarning(riskParams),
    };
  }, [
    existingPosition?.liquidationPrice,
    isMarginDeposit,
    marginDepositProjections?.nextLiqPrice,
    p.order.isLong,
    triggerPrice,
  ]);

  const marginDepositAmountText = formatBalanceAmount(
    p.order.initialCollateralDeltaAmount,
    p.order.initialCollateralToken.decimals,
    p.order.initialCollateralToken.symbol,
    { isStable: p.order.initialCollateralToken.isStable }
  );

  const positionKey = useSelector(selectOrderEditorPositionKey);
  const openPositionEditorAtPrice = usePositionEditorOpenAtPrice();
  const [, setEditingOrderState] = useEditingOrderState();

  // the deposited amount cannot be updated in place, only replaced
  const handleReplaceMarginDeposit = useCallback(() => {
    if (!positionKey) {
      return;
    }

    setEditingOrderState(undefined);
    openPositionEditorAtPrice({ positionKey, replacingOrderKey: p.order.key });
  }, [openPositionEditorAtPrice, p.order.key, positionKey, setEditingOrderState]);

  const isTriggerDecrease = isTriggerDecreaseOrderType(p.order.orderType);

  const isFullCloseWithoutPosition =
    isTriggerDecrease && !existingPosition && p.order.sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD;

  const isWaitingForPosition = useSelector(selectOrderEditorIsWaitingForPosition);

  const closeSize = useCloseSizeInput({
    forceUsd: !existingPosition,
    positionSizeInUsd: existingPosition?.sizeInUsd,
    positionSizeInTokens: existingPosition?.sizeInTokens,
    indexToken: positionIndexToken,
    inputState: closeSizeInputState,
    onCloseSizeUsdChange: isTriggerDecrease ? setSizeInputValue : undefined,
  });

  const findSwapPath = useSelector(selectOrderEditorFindSwapPath);

  const userReferralInfo = useUserReferralInfo();
  const proDiscountFactor = useProDiscountFactor();
  const feeDiscountFactor = useFeeDiscountFactor();
  const { uiFeeFactor } = useUiFeeFactorRequest(chainId);

  const acceptablePrice = useSelector(selectOrderEditorAcceptablePrice);
  const acceptablePriceImpactBps = useSelector(selectOrderEditorAcceptablePriceImpactBps);
  const initialAcceptablePriceImpactBps = useSelector(selectOrderEditorInitialAcceptablePriceImpactBps);
  const setAcceptablePriceImpactBps = useSelector(selectOrderEditorSetAcceptablePriceImpactBps);
  const increaseAmounts = useSelector(selectOrderEditorIncreaseAmounts);
  const maxAllowedLeverage = useSelector(selectOrderEditorMaxAllowedLeverage);

  const defaultAllowedSwapSlippageBps = useSelector(selectOrderEditorDefaultAllowedSwapSlippageBps);
  const setDefaultAllowedSwapSlippageBps = useSelector(selectOrderEditorSetDefaultAllowedSwapSlippageBps);
  const selectedAllowedSwapSlippageBps = useSelector(selectOrderEditorSelectedAllowedSwapSlippageBps);
  const setSelectedAllowedSwapSlippageBps = useSelector(selectOrderEditorSetSelectedAllowedSwapSlippageBps);
  const swapImpactBps = useSelector(selectOrderEditorTotalSwapImpactBps);

  const decreaseAmounts = useSelector(selectOrderEditorDecreaseAmounts);
  const { minCollateralUsd } = usePositionsConstants(p.order.marketAddress);

  const receiveTokens = useSelector(selectOrderEditorReceiveTokens);
  const [isReceiveSeparated, setIsReceiveSeparated] = useOrderEditorIsReceiveSeparatedState();
  const receiveOutputs = useSelector(selectOrderEditorReceiveOutputs);

  const swapProfitFee =
    decreaseAmounts && getFeeItem(-decreaseAmounts.swapProfitFeeUsd, decreaseAmounts.swapProfitUsdIn);
  const swapFeeWarning = getSplitReceiveSwapProfitFeeWarning({
    shouldShow: Boolean(
      existingPosition && receiveTokens?.canSwitchMode && !isReceiveSeparated && getIsHighSwapProfitFee(swapProfitFee)
    ),
    receiveTokenSymbol: receiveOutputs[0]?.token.symbol,
    profitToken: receiveTokens?.pnlToken,
    collateralToken: receiveTokens?.collateralToken,
    swapProfitFee,
  });

  const recommendedAcceptablePriceImpactBps =
    isLimitIncreaseOrderType(p.order.orderType) && increaseAmounts?.acceptablePrice !== undefined
      ? increaseAmounts.recommendedAcceptablePriceDeltaBps
      : decreaseAmounts?.recommendedAcceptablePriceDeltaBps !== undefined
        ? bigMath.abs(decreaseAmounts?.recommendedAcceptablePriceDeltaBps)
        : undefined;

  const priceImpactFeeBps = useSelector(selectOrderEditorPriceImpactFeeBps);

  const resultingPositionMarginState = useSelector(selectOrderEditorIncreaseResultingPositionMarginState);
  const isIncreaseExecutableNow = useSelector(selectOrderEditorIsIncreaseExecutableNow);

  const isResultingPositionMaxLeverageError = getIsMaxLeverageMarginReason(resultingPositionMarginState?.reason);

  const isResultingPositionBlocking = isIncreaseExecutableNow && resultingPositionMarginState?.isLiquidatable === true;

  const isMaxLeverageError = useMemo(() => {
    if (isLimitIncreaseOrderType(p.order.orderType) && sizeDeltaUsd !== undefined) {
      if (nextPositionValuesWithoutPnlForIncrease?.nextLeverage === undefined) {
        return false;
      }

      const positionOrder = p.order as PositionOrderInfo;
      return getIsMaxLeverageExceeded(
        nextPositionValuesWithoutPnlForIncrease?.nextLeverage,
        positionOrder.marketInfo,
        positionOrder.isLong,
        sizeDeltaUsd
      );
    }
    return false;
  }, [p.order, sizeDeltaUsd, nextPositionValuesWithoutPnlForIncrease?.nextLeverage]);

  const isMaxLeverageActionOffered =
    isMaxLeverageError || (isResultingPositionBlocking && isResultingPositionMaxLeverageError);

  const { savedAcceptablePriceImpactBuffer, isSetAcceptablePriceImpactEnabled, expressOrdersEnabled } = useSettings();

  const maxLeverageSearchParams = useMemo((): MaxLeverageIncreaseParams | undefined => {
    const positionOrder = p.order as PositionOrderInfo;

    if (!isMaxLeverageActionOffered || !positionIndexToken || !fromToken || minCollateralUsd === undefined) {
      return undefined;
    }

    return {
      collateralToken: positionOrder.targetCollateralToken,
      findSwapPath,
      indexToken: positionIndexToken,
      indexTokenAmount,
      initialCollateralAmount: positionOrder.initialCollateralDeltaAmount,
      initialCollateralToken: fromToken,
      isLong: positionOrder.isLong,
      marketInfo: positionOrder.marketInfo,
      position: existingPositionForPreview,
      uiFeeFactor: positionOrder.uiFeeFactor ?? uiFeeFactor,
      userReferralInfo,
      proDiscountFactor,
      feeDiscountFactor,
      acceptablePriceImpactBuffer: savedAcceptablePriceImpactBuffer,
      fixedAcceptablePriceImpactBps: acceptablePriceImpactBps,
      externalSwapQuote: undefined,
      triggerPrice,
      limitOrderType: isLimitIncreaseOrderType(positionOrder.orderType)
        ? OrderType.LimitIncrease
        : isStopIncreaseOrderType(positionOrder.orderType)
          ? OrderType.StopIncrease
          : undefined,
      marketsInfoData,
      chainId,
      externalSwapQuoteParams: undefined,
      isSetAcceptablePriceImpactEnabled,
      maxAllowedLeverage,
      minCollateralUsd,
    };
  }, [
    isMaxLeverageActionOffered,
    p.order,
    positionIndexToken,
    fromToken,
    minCollateralUsd,
    maxAllowedLeverage,
    indexTokenAmount,
    findSwapPath,
    existingPositionForPreview,
    uiFeeFactor,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    savedAcceptablePriceImpactBuffer,
    acceptablePriceImpactBps,
    triggerPrice,
    marketsInfoData,
    chainId,
    isSetAcceptablePriceImpactEnabled,
  ]);

  const maxLeverageIncrease = useMemo(
    () => (maxLeverageSearchParams === undefined ? undefined : findMaxLeverageIncrease(maxLeverageSearchParams)),
    [maxLeverageSearchParams]
  );

  const hasAvailableMaxLeverage = maxLeverageIncrease !== undefined;

  const detectAndSetAvailableMaxLeverage = useCallback(() => {
    if (!maxLeverageIncrease) {
      return;
    }

    setSizeInputValue(
      formatAmountFree(substractMaxLeverageSlippage(maxLeverageIncrease.increaseAmounts.sizeDeltaUsd), USD_DECIMALS, 2)
    );
  }, [maxLeverageIncrease, setSizeInputValue]);

  const target = useMemo(() => ({ positionKey: undefined, orderKey: p.order.key }), [p.order.key]);
  const isCurrentForm = useIsCurrentOrderTxnTarget({ origin: OrderTxnOrigin.Update, target, isOpen: true });
  const isCurrentTarget = useCallback(() => isCurrentDraft() && isCurrentForm(), [isCurrentDraft, isCurrentForm]);
  const orderBatch = useOrderEditorOrderBatch(p.order, closeSize.closeSizeUsd, isEvmNetwork, sender.isWalletReady);
  const expressOrderParams = supportsExpress ? orderBatch?.evmTxnParams : undefined;

  const { formId, isActiveForm } = useActiveForm();

  const orderFeeBalanceOrders = useMemo(() => [p.order], [p.order]);

  const {
    expressParams,
    expressParamsPromise,
    isLoading: isExpressLoading,
    isMultichainSubmitDisabled,
    isGmxAccount,
  } = useOrdersActionExpressParams({
    orders: orderFeeBalanceOrders,
    orderParams: expressOrderParams,
    label: "Order Editor",
    canSwitchGasPaymentToken: isActiveForm,
  });

  const expressError = useMemo(() => getExpressError({ expressParams, tokensData }), [expressParams, tokensData]);
  const isSwitchToSettlementChainRequired = useSelector(selectIsSwitchToSettlementChainRequired);
  // an update the user could have sent from the GMX Account is sent from the wallet instead, paid in ETH
  const isWalletUpdateWhilePaused =
    useSelector(selectIsGmxAccountTradingPaused) &&
    srcChainId === undefined &&
    expressOrdersEnabled &&
    getIsGmxAccountOrder(p.order);
  const { nativeGasError, isPending: isWalletTxnCostPending } = useWalletOrderTxnNativeFee({
    isEnabled: isWalletUpdateWhilePaused,
    isVisible: true,
    batchParams: orderBatch?.evmTxnParams,
  });

  const networkFee = useMemo(() => {
    if (isMultichainSubmitDisabled) {
      return undefined;
    }

    const gasPaymentParams = getNetworkFeeGasPaymentParams({
      expressParams,
      tokensData,
      canApproveGasPaymentToken: false,
    });
    const gasPaymentToken = getByKey(tokensData, gasPaymentParams?.gasPaymentTokenAddress);

    if (gasPaymentToken && gasPaymentParams?.gasPaymentTokenAmount !== undefined) {
      return {
        feeToken: gasPaymentToken,
        feeTokenAmount: gasPaymentParams.gasPaymentTokenAmount,
        feeUsd: convertToUsd(
          gasPaymentParams.gasPaymentTokenAmount,
          gasPaymentToken.decimals,
          gasPaymentToken.prices.minPrice
        ),
      };
    }

    return additionalExecutionFee;
  }, [additionalExecutionFee, expressParams, isMultichainSubmitDisabled, tokensData]);

  const error = useMemo(() => {
    if (isSubmitting) {
      return t`Updating order...`;
    }

    if (isSwapOrderType(p.order.orderType)) {
      // gmsol cannot edit a stored swap: show the sender's refusal, not ask for a different ratio.
      if (!isEvmNetwork) return undefined;
      if (triggerRatio?.ratio === undefined || triggerRatio?.ratio < 0 || minOutputAmount <= 0) {
        return t`Enter a ratio`;
      }

      if (minOutputAmount === p.order.minOutputAmount) {
        return t`Enter a new ratio or allowed slippage`;
      }

      if (triggerRatio && !isRatioInverted && markRatio && markRatio.ratio < triggerRatio.ratio) {
        return t`Set limit price below mark price`;
      }

      if (triggerRatio && isRatioInverted && markRatio && markRatio.ratio > triggerRatio.ratio) {
        return t`Set limit price above mark price`;
      }

      return expressError.buttonErrorMessage;
    }

    return positionOrderError ?? nativeGasError.buttonErrorMessage ?? expressError.buttonErrorMessage;
  }, [
    isSubmitting,
    p.order.orderType,
    p.order.minOutputAmount,
    positionOrderError,
    triggerRatio,
    minOutputAmount,
    isRatioInverted,
    markRatio,
    isEvmNetwork,
    expressError,
    nativeGasError.buttonErrorMessage,
  ]);

  const showResultingPositionMaxLeverageWarning =
    !error && !isIncreaseExecutableNow && !isMaxLeverageError && isResultingPositionMaxLeverageError;

  const showLiquidationRiskWarning = useMemo(() => {
    if (error || !positionOrder || isMarginDeposit) {
      return false;
    }

    const isIncreaseLimitOrStop =
      isLimitIncreaseOrderType(positionOrder.orderType) || isStopIncreaseOrderType(positionOrder.orderType);

    if (!isIncreaseLimitOrStop) {
      return false;
    }

    if (resultingPositionMarginState?.isLiquidatable) {
      return !isIncreaseExecutableNow && !isResultingPositionMaxLeverageError;
    }

    return getIsIncreaseResultingPositionLiquidatable({
      currentLiqPrice: existingPosition?.liquidationPrice,
      nextLiqPrice: nextPositionValuesForIncrease?.nextLiqPrice,
      triggerPrice,
      isLong: positionOrder.isLong,
    });
  }, [
    error,
    positionOrder,
    isMarginDeposit,
    existingPosition,
    nextPositionValuesForIncrease,
    triggerPrice,
    resultingPositionMarginState,
    isIncreaseExecutableNow,
    isResultingPositionMaxLeverageError,
  ]);

  const buttonOverride = useMemo(
    () =>
      getOrderTxnButtonOverride({
        sender,
        origin: OrderTxnOrigin.Update,
        target,
        isSubmitting,
        isCurrentTarget,
        onChecked: p.onClose,
      }),
    [sender, target, isSubmitting, isCurrentTarget, p.onClose]
  );

  const onSubmit = useCallback(async () => {
    // Keep the action that was rendered: a stale status click must never fall through to a new edit.
    if (buttonOverride) {
      if (!buttonOverride.disabled) {
        await buttonOverride.onClick?.().catch(reportHandledRejection("orderEditor.check"));
      }
      return;
    }

    if (isSubmitting || isWaitingForPosition || !orderBatch || !sender.getIsOrderBatchSendable(orderBatch)) return;

    const releaseSubmission = acquireSubmission();
    if (!releaseSubmission) return;
    try {
      const fulfilledExpressParams = expressOrderParams ? await expressParamsPromise : undefined;
      if (!isCurrentTarget() || !sender.isWalletOwner(p.order.account)) return;
      if (
        reportMultichainExpressSubmitError({
          isGmxAccount,
          expressParams: fulfilledExpressParams,
          tokensData,
          actionName: "Update Order",
          collateral: p.order.initialCollateralToken.symbol,
        })
      ) {
        return;
      }

      const submitExpressParams = getExpressParamsForSubmit(fulfilledExpressParams);
      const submission = sender.sendOrderTxn({
        orderBatch,
        isGmxAccount,
        expressParams: submitExpressParams,
        simulationParams: undefined,
        tokenPermits: undefined,
        walletCallsBatch: undefined,
        callback: sender.makeOrderTxnCallback({
          actionName: "Update Order",
          collateralSymbol: p.order.initialCollateralToken.symbol,
        }),
      });

      if (orderBatch.evmTxnParams && submitExpressParams?.subaccount) {
        // The authorized one-click subaccount owns the relay now; no wallet prompt remains in this editor.
        void submission.catch(reportHandledRejection("orderEditor.submit"));
      } else if (!getIsOrderBatchSent({ orderBatch, result: await submission })) {
        return;
      }

      // After dispatch, the logical draft owns the result even if the responsive OrderList remounted.
      if (isCurrentDraft()) p.onClose();
      if (market) sendEditOrderEvent({ order: p.order, source: p.source, marketInfo: market });
    } catch (error) {
      reportHandledRejection("orderEditor.submit")(error);
    } finally {
      releaseSubmission();
    }
  }, [
    buttonOverride,
    isSubmitting,
    isCurrentTarget,
    isCurrentDraft,
    isWaitingForPosition,
    orderBatch,
    sender,
    acquireSubmission,
    expressOrderParams,
    expressParamsPromise,
    isGmxAccount,
    tokensData,
    p,
    market,
  ]);

  const submitButtonState = useMemo(() => {
    const setMaxLeverageAction = hasAvailableMaxLeverage ? (
      <TooltipAction onClick={detectAndSetAvailableMaxLeverage}>
        <Trans>Set max leverage</Trans>
      </TooltipAction>
    ) : null;

    if (buttonOverride) return { text: buttonOverride.text, disabled: buttonOverride.disabled, onClick: onSubmit };
    if (isSubmitting) return { text: t`Updating order...`, disabled: true };
    if (isSwitchToSettlementChainRequired) {
      return {
        text: t`Switch to ${getChainName(chainId)}`,
        disabled: false,
        onClick: () => switchToSettlementChain(chainId, "orderEditor.switchToSettlementChain"),
      };
    }

    const readiness = takeValidationResult(
      getCommonError({ chainId: networkId, isConnected: sender.isWalletReady, hasOutdatedUi }),
      sender.blockingError,
      multipleWalletExtensionsChainError
    );
    if (readiness.buttonErrorMessage) {
      return { text: readiness.buttonErrorMessage, tooltip: readiness.buttonTooltipMessage, disabled: true };
    }

    if (isWaitingForPosition) {
      return {
        text: t`Loading position...`,
        disabled: true,
      };
    }

    const orderBatchError = sender.getOrderBatchError({ orderBatch, isGmxAccount, requiresSettledTradeData: false });
    if (orderBatchError.phase === "prerequisite" && orderBatchError.buttonErrorMessage) {
      return {
        text: orderBatchError.buttonErrorMessage,
        tooltip: orderBatchError.buttonTooltipMessage,
        disabled: true,
      };
    }

    if (isMaxLeverageError) {
      return {
        text: t`Max leverage exceeded`,
        tooltip: (
          <TooltipContent>
            <TooltipText>
              {hasAvailableMaxLeverage ? (
                <Trans>Order exceeds max leverage. Click to auto-adjust.</Trans>
              ) : (
                <Trans>Order exceeds max leverage. Reduce the size.</Trans>
              )}
            </TooltipText>
            {setMaxLeverageAction}
            <TooltipReadMore href="https://docs.gmx.io/docs/trading/order-types/#max-leverage" />
          </TooltipContent>
        ),
        disabled: true,
      };
    }

    if (isResultingPositionBlocking) {
      return {
        text: isResultingPositionMaxLeverageError ? t`Max leverage exceeded` : t`Invalid liquidation price`,
        tooltip: isResultingPositionMaxLeverageError ? (
          <TooltipContent>
            <TooltipText>
              <Trans>
                The resulting position would exceed the maximum allowed leverage. Increase margin or reduce size.
              </Trans>
            </TooltipText>
            {setMaxLeverageAction}
          </TooltipContent>
        ) : (
          _(msg`Position would be liquidated immediately upon execution. Reduce the size.`)
        ),
        disabled: true,
      };
    }

    if ((expressOrderParams && (isExpressLoading || isMultichainSubmitDisabled)) || isWalletTxnCostPending) {
      return {
        text: (
          <>
            {t`Loading network fees…`}
            <SpinnerIcon className="ml-4 animate-spin" />
          </>
        ),
        disabled: true,
      };
    }

    if (error) {
      return {
        text: error,
        disabled: true,
      };
    }

    if (orderBatchError.buttonErrorMessage) {
      return {
        text: orderBatchError.buttonErrorMessage,
        tooltip: orderBatchError.buttonTooltipMessage,
        disabled: true,
      };
    }

    if (!orderBatch || !sender.getIsOrderBatchSendable(orderBatch)) {
      return { text: t`Loading...`, disabled: true };
    }

    const orderTypeName = isMarginDeposit ? t`margin deposit` : getNameByOrderType(p.order.orderType, p.order.isTwap);

    return {
      text: isDelayedEdit ? t`Request edit` : t`Update ${orderTypeName}`,
      disabled: false,
      onClick: onSubmit,
    };
  }, [
    _,
    error,
    multipleWalletExtensionsChainError,
    hasOutdatedUi,
    isDelayedEdit,
    isMarginDeposit,
    isMaxLeverageError,
    isResultingPositionBlocking,
    isResultingPositionMaxLeverageError,
    p.order,
    onSubmit,
    detectAndSetAvailableMaxLeverage,
    hasAvailableMaxLeverage,
    buttonOverride,
    networkId,
    sender,
    isWaitingForPosition,
    expressOrderParams,
    isExpressLoading,
    isMultichainSubmitDisabled,
    isWalletTxnCostPending,
    isGmxAccount,
    isSwitchToSettlementChainRequired,
    chainId,
    orderBatch,
    isSubmitting,
  ]);

  useKey(
    "Enter",
    () => {
      // modals listen for Enter globally; the position editor can stack on top of this one
      if (!submitButtonState.disabled && !editingPosition) {
        submitButtonState.onClick?.();
      }
    },
    {},
    [submitButtonState, editingPosition]
  );

  useEffect(
    function initValues() {
      if (!beginInitialization()) return;

      if (isSwapOrderType(p.order.orderType)) {
        const ratio = (p.order as SwapOrderInfo).triggerRatio as TokensRatioAndSlippage;

        if (ratio) {
          setTriggerRatioInputValue(formatAmountFree(ratio.ratio, USD_DECIMALS));
        }

        if (isLimitSwapOrderType(p.order.orderType)) {
          const totalSwapImpactBps = swapImpactBps >= 0n ? 0n : bigMath.abs(swapImpactBps);
          const defaultSwapImpactBuffer = DEFAULT_ALLOWED_SWAP_SLIPPAGE_BPS + totalSwapImpactBps;

          setDefaultAllowedSwapSlippageBps(bigMath.abs(defaultSwapImpactBuffer));
          setSelectedAllowedSwapSlippageBps(ratio?.allowedSwapSlippageBps, false);
        }
      } else {
        const positionOrder = p.order as PositionOrderInfo;

        if (
          !isTriggerDecrease &&
          (!isLimitIncreaseOrderType(positionOrder.orderType) || positionOrder.marketInfo.tradeMath !== "gmsol")
        ) {
          setSizeInputValue(formatAmountFree(positionOrder.sizeDeltaUsd ?? 0n, USD_DECIMALS));
        }
        if (triggerPriceInputValue === "") {
          const price = openedTriggerPrice ?? positionOrder.triggerPrice ?? 0n;
          const multiplier = positionOrder.indexToken?.visualMultiplier;
          const input = formatTriggerPriceInputValue(price, multiplier);
          const isExactDraftTrigger =
            isTriggerDecrease &&
            openedTriggerPrice !== undefined &&
            parseValue(input, USD_DECIMALS) === price * BigInt(multiplier ?? 1);
          setTriggerPriceInputValue(
            isExactDraftTrigger ? trimZeroDecimals(input) : input,
            usesStoredTriggerPrice(positionOrder) ? price : undefined
          );
        }
      }
    },
    [
      beginInitialization,
      isTriggerDecrease,
      openedTriggerPrice,
      p.order,
      setDefaultAllowedSwapSlippageBps,
      setSelectedAllowedSwapSlippageBps,
      setSizeInputValue,
      setTriggerPriceInputValue,
      setTriggerRatioInputValue,
      swapImpactBps,
      triggerPriceInputValue,
    ]
  );

  const buttonContent = (
    <Button
      className="w-full"
      variant="primary-action"
      onClick={submitButtonState.onClick}
      disabled={submitButtonState.disabled}
    >
      {submitButtonState.text}
    </Button>
  );

  const button = submitButtonState.tooltip ? (
    <StandardTooltip
      position="bottom"
      variant="none"
      handleClassName="w-full"
      handle={buttonContent}
      isHandlerDisabled
      content={submitButtonState.tooltip}
    />
  ) : (
    buttonContent
  );

  const priceLabel = isMarginDeposit
    ? t`Trigger price`
    : isLimitDecreaseOrderType(p.order.orderType)
      ? t`Take-Profit price`
      : isStopLossOrderType(p.order.orderType)
        ? t`Stop-Loss price`
        : isStopIncreaseOrderType(p.order.orderType)
          ? t`Stop price`
          : t`Limit price`;

  const positionSize = existingPosition?.sizeInUsd;

  const sizeUsd = parseValue(sizeInputValue || "0", USD_DECIMALS) ?? 0n;

  const handleBack = () => {
    if (p.onBack) {
      p.onBack();
      return;
    }

    p.onClose();
  };

  const editorTitle = useMemo(() => {
    if (isSwapOrderType(p.order.orderType)) {
      const fromSymbol = p.order.initialCollateralToken.symbol;
      const toSymbol = p.order.targetCollateralToken.symbol;
      return t`Edit Limit Swap: ${fromSymbol} to ${toSymbol}`;
    }

    const longShortText = p.order.isLong ? t`Long` : t`Short`;
    const tokenSymbol = indexToken?.symbol ?? "";
    const suffix = `${tokenSymbol} ${longShortText}`;

    if (isLimitDecreaseOrderType(p.order.orderType)) {
      return t`Edit Take-Profit: ${suffix}`;
    }
    if (isStopLossOrderType(p.order.orderType)) {
      return t`Edit Stop-Loss: ${suffix}`;
    }
    if (isStopIncreaseOrderType(p.order.orderType)) {
      return t`Edit Stop Market: ${suffix}`;
    }
    if (isMarginDeposit) {
      return t`Edit margin deposit: ${suffix}`;
    }
    if (isLimitIncreaseOrderType(p.order.orderType)) {
      return t`Edit Limit Increase: ${suffix}`;
    }

    return t`Edit ${p.order.title}`;
  }, [
    isMarginDeposit,
    p.order.orderType,
    p.order.isLong,
    p.order.title,
    p.order.initialCollateralToken?.symbol,
    p.order.targetCollateralToken?.symbol,
    indexToken?.symbol,
  ]);

  return (
    <div className="PositionEditor">
      <Modal
        activeFormId={formId}
        className="PositionSeller-modal"
        isVisible={true}
        setIsVisible={p.onClose}
        label={editorTitle}
        contentPadding={false}
        onBack={p.onBack ? handleBack : undefined}
      >
        <div className="flex flex-col gap-4 px-20 py-16">
          {!isSwapOrderType(p.order.orderType) && (
            <>
              {isMarginDeposit ? (
                <div className="mb-8 flex flex-col">
                  <SyntheticsInfoRow label={t`Deposit amount`} value={marginDepositAmountText} />
                  <ColorfulButtonLink onClick={handleReplaceMarginDeposit}>
                    <Trans>Replace margin deposit</Trans>
                  </ColorfulButtonLink>
                </div>
              ) : isFullCloseWithoutPosition ? (
                <SyntheticsInfoRow label={t`Close`} value="100%" />
              ) : (
                <BuyInputSection
                  qa="amount-input"
                  topLeftLabel={isTriggerDecrease ? t`Close` : t`Size`}
                  inputValue={isTriggerDecrease ? closeSize.closeSizeInput : sizeInputValue}
                  onInputValueChange={
                    isTriggerDecrease ? closeSize.handleInputChange : (e) => setSizeInputValue(e.target.value)
                  }
                  bottomLeftValue={isTriggerDecrease ? <UsdValue usd={sizeUsd} /> : undefined}
                  bottomRightLabel={isTriggerDecrease && positionSize !== undefined ? t`Max` : undefined}
                  bottomRightValue={isTriggerDecrease ? <UsdPriceValue price={positionSize} /> : undefined}
                  onClickMax={
                    isTriggerDecrease && positionSize !== undefined && positionSize > 0
                      ? closeSize.setMaxCloseSize
                      : undefined
                  }
                  isMaxSelected={
                    isTriggerDecrease && isEvmNetwork
                      ? updateSizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD
                      : sizeUsd === positionSize
                  }
                  maxDecimals={isTriggerDecrease ? closeSize.inputDecimals : USD_DECIMALS}
                >
                  {isTriggerDecrease && existingPosition ? (
                    <span className="cursor-pointer select-none" onClick={closeSize.handleSizeToggle}>
                      {closeSize.showSizeInTokens ? closeSize.tokenLabel : t`USD`}
                    </span>
                  ) : (
                    t`USD`
                  )}
                </BuyInputSection>
              )}

              <BuyInputSection
                qa="trigger-price-input"
                topLeftLabel={priceLabel}
                topRightLabel={t`Mark`}
                topRightValue={<UsdPriceValue price={markPrice} visualMultiplier={indexToken?.visualMultiplier} />}
                onClickTopRightLabel={() =>
                  setTriggerPriceInputValue(
                    formatAmount(
                      markPrice,
                      USD_DECIMALS,
                      calculateDisplayDecimals(markPrice, USD_DECIMALS, indexToken?.visualMultiplier),
                      undefined,
                      undefined,
                      indexToken?.visualMultiplier
                    )
                  )
                }
                inputValue={triggerPriceInputValue}
                onInputValueChange={(e) => setTriggerPriceInputValue(e.target.value)}
                maxDecimals={USD_DECIMALS}
              >
                {t`USD`}
              </BuyInputSection>

              {isTriggerDecrease && positionSize !== undefined && positionSize > 0n && (
                <MarginPercentageSlider value={closeSize.closePercentage} onChange={closeSize.handleSliderChange} />
              )}
            </>
          )}

          {isSwapOrderType(p.order.orderType) && (
            <>
              {markRatio && (
                <BuyInputSection
                  topLeftLabel={t`Limit price`}
                  topRightLabel={t`Mark`}
                  topRightValue={formatAmount(markRatio.ratio, USD_DECIMALS, 4)}
                  onClickTopRightLabel={() => {
                    if (markRatioInputValue !== undefined) {
                      setTriggerRatioInputValue(markRatioInputValue);
                    }
                  }}
                  inputValue={triggerRatioInputValue}
                  onInputValueChange={(e) => {
                    setTriggerRatioInputValue(e.target.value);
                  }}
                  maxDecimals={USD_DECIMALS}
                >
                  <Trans>
                    {markRatio.smallestToken.symbol} per {markRatio.largestToken.symbol}
                  </Trans>
                </BuyInputSection>
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-14 px-20 pb-16">
          {isTriggerDecrease && (
            <SyntheticsInfoRow
              label={t`Est. PnL`}
              value={
                <DeltaUsdValue
                  deltaUsd={tpSlEstimatedPnl?.pnlUsd}
                  percentage={tpSlEstimatedPnl?.pnlPercentage}
                  fallback="-"
                  className={getPositiveOrNegativeClass(tpSlEstimatedPnl?.pnlUsd)}
                />
              }
            />
          )}

          {receiveTokens?.canSwitchMode && (
            <ToggleSwitch
              textClassName="text-typography-secondary"
              isChecked={isReceiveSeparated}
              setIsChecked={setIsReceiveSeparated}
            >
              <SplitReceiveTokensLabel
                profitToken={receiveTokens.pnlToken}
                collateralToken={receiveTokens.collateralToken}
              />
            </ToggleSwitch>
          )}
          {receiveOutputs.length > 0 && (
            <SyntheticsInfoRow
              label={t`Receive`}
              value={<DecreaseReceiveOutputDisplay outputs={receiveOutputs} layout="stacked" />}
            />
          )}
          {swapFeeWarning && (
            <AlertInfoCard type="warning" hideClose>
              {swapFeeWarning}
            </AlertInfoCard>
          )}

          {(isLimitIncreaseOrderType(p.order.orderType) || isStopIncreaseOrderType(p.order.orderType)) && (
            <SyntheticsInfoRow
              label={t`Leverage`}
              value={
                <ValueTransition
                  from={formatLeverageParts(existingPositionForPreview?.leverage)}
                  to={
                    formatLeverageParts(
                      isMarginDeposit
                        ? marginDepositProjections?.nextLeverage
                        : nextPositionValuesForIncrease?.nextLeverage
                    ) ?? "-"
                  }
                />
              }
            />
          )}

          {!isSwapOrderType(p.order.orderType) &&
            !isStopLossOrderType(p.order.orderType) &&
            !isStopIncreaseOrderType(p.order.orderType) &&
            !isMarginDeposit &&
            isSetAcceptablePriceImpactEnabled && (
              <AcceptablePriceImpactInputRow
                acceptablePriceImpactBps={acceptablePriceImpactBps}
                initialPriceImpactFeeBps={initialAcceptablePriceImpactBps}
                recommendedAcceptablePriceImpactBps={recommendedAcceptablePriceImpactBps}
                setAcceptablePriceImpactBps={setAcceptablePriceImpactBps}
                priceImpactFeeBps={priceImpactFeeBps}
              />
            )}
          {!isSwapOrderType(p.order.orderType) && (
            <>
              {(isSetAcceptablePriceImpactEnabled || !isBoundaryAcceptablePrice(acceptablePrice)) &&
                !isMarginDeposit && (
                  <SyntheticsInfoRow
                    label={t`Acceptable price`}
                    value={
                      <NumericValue
                        parts={formatAcceptablePriceParts(acceptablePrice, {
                          visualMultiplier: indexToken?.visualMultiplier,
                        })}
                      />
                    }
                  />
                )}

              {existingPositionForPreview && (
                <SyntheticsInfoRow
                  label={t`Liquidation price`}
                  value={
                    isMarginDeposit ? (
                      <ValueTransition
                        from={formatLiquidationPriceParts(existingPositionForPreview.liquidationPrice, {
                          visualMultiplier: indexToken?.visualMultiplier,
                        })}
                        to={
                          formatLiquidationPriceParts(marginDepositProjections?.nextLiqPrice, {
                            visualMultiplier: indexToken?.visualMultiplier,
                          }) ?? "-"
                        }
                      />
                    ) : (
                      <LiquidationPriceValue
                        liquidationPrice={existingPositionForPreview.liquidationPrice}
                        visualMultiplier={indexToken?.visualMultiplier}
                      />
                    )
                  }
                />
              )}
            </>
          )}

          {networkFee && (
            <SyntheticsInfoRow
              label={t`Fees`}
              value={
                <StandardTooltip
                  position="bottom-end"
                  handle={
                    <DeltaUsdValue deltaUsd={networkFee.feeUsd === undefined ? undefined : networkFee.feeUsd * -1n} />
                  }
                  renderContent={() => (
                    <TooltipContent>
                      {additionalExecutionFee && (
                        <TooltipText>
                          {isDelayedEdit ? (
                            <Trans>
                              Max network fee includes the fee to apply this edit. Unused fees refunded on execution.
                            </Trans>
                          ) : (
                            <Trans>Network fees increased. Additional fee required.</Trans>
                          )}
                        </TooltipText>
                      )}
                      <TooltipRow
                        label={t`Network fee`}
                        value={
                          <NetworkFeeValue
                            amount={networkFee.feeTokenAmount}
                            usd={networkFee.feeUsd}
                            decimals={networkFee.feeToken.decimals}
                            symbol={networkFee.feeToken.symbol}
                            isStable={networkFee.feeToken.isStable}
                            source={getNetworkFeeSource({ isGmxAccount })}
                          />
                        }
                      />
                    </TooltipContent>
                  )}
                />
              }
            />
          )}

          {isDelayedEdit && orderChangeConfig && (
            <>
              <SyntheticsInfoRow
                label={t`Takes effect`}
                value={t`After ${formatOrderChangeDelay(orderChangeConfig.delay)}`}
              />
              <div className="text-12 text-yellow-300">{getOrderChangeFillRiskMessage(p.order)}</div>
            </>
          )}

          {isSwapOrderType(p.order.orderType) && (
            <>
              <AllowedSwapSlippageInputRow
                notAvailable={false}
                totalSwapImpactBps={swapImpactBps}
                allowedSwapSlippageBps={selectedAllowedSwapSlippageBps}
                recommendedAllowedSwapSlippageBps={defaultAllowedSwapSlippageBps}
                setAllowedSwapSlippageBps={setSelectedAllowedSwapSlippageBps}
              />
              <div className="h-1 bg-slate-600" />
              <SyntheticsInfoRow
                label={t`Min receive`}
                value={formatBalanceAmount(
                  minOutputAmount,
                  p.order.targetCollateralToken.decimals,
                  p.order.targetCollateralToken.symbol,
                  { isStable: p.order.targetCollateralToken.isStable }
                )}
              />
            </>
          )}

          {showResultingPositionMaxLeverageWarning && <ResultingMarginAlertCard level="warning" />}
          {showLiquidationRiskWarning && <LiquidatableIncreaseWarningCard positionKey={existingPosition?.key} />}
          {isPositionLiquidatedBeforeTrigger && <FreshPositionIncreaseWarningCard />}

          {marginDepositRisk?.level === "insufficient" && (
            <AlertInfoCard type="error" hideClose>
              <MarginDepositInsufficientMessage positionKey={existingPosition?.key} orderKey={p.order.key} />
            </AlertInfoCard>
          )}

          {marginDepositRisk?.warning !== undefined && (
            <AlertInfoCard type="warning" hideClose>
              {marginDepositRisk.warning}
            </AlertInfoCard>
          )}

          {isSwitchToSettlementChainRequired && <GmxAccountTradingPausedNotice onBeforeNavigation={p.onClose} />}

          {isWalletUpdateWhilePaused && (
            <AlertInfoCard hideClose>
              <Trans>GMX Account trading is paused, so this update is sent from your wallet.</Trans>
            </AlertInfoCard>
          )}

          {nativeGasError.bannerErrorName && (
            <AlertInfoCard type="error" hideClose>
              <ValidationBannerErrorContent
                validationBannerErrorName={nativeGasError.bannerErrorName}
                chainId={chainId}
                srcChainId={srcChainId}
                onBeforeNavigation={p.onClose}
              />
            </AlertInfoCard>
          )}

          {expressError.bannerErrorName && (
            <AlertInfoCard type="error" hideClose>
              <ValidationBannerErrorContent
                validationBannerErrorName={expressError.bannerErrorName}
                chainId={chainId}
                srcChainId={srcChainId}
                gasPaymentTokenAddress={expressParams?.gasPaymentParams.gasPaymentTokenAddress}
                onBeforeNavigation={p.onClose}
              />
            </AlertInfoCard>
          )}

          <ExpressTradingWarningCard
            expressParams={expressParams}
            payTokenAddress={undefined}
            isWrapOrUnwrap={false}
            isGmxAccount={isGmxAccount}
            onAfterAction={p.onClose}
          />

          {liqPriceWarning && (
            <AlertInfoCard type="warning" hideClose>
              {liqPriceWarning}
            </AlertInfoCard>
          )}

          {storedWithdrawalWarning && (
            <AlertInfoCard type="warning" hideClose>
              <Trans>
                This order also withdraws {storedWithdrawalText} of collateral, set when it was created. An edit can't
                change this amount: after execution, leverage will be {storedWithdrawalLeverageText}. To withdraw a
                different amount, cancel the order and create a new one.
              </Trans>
            </AlertInfoCard>
          )}

          {isRemainingPositionAboveMaxLeverage && (
            <AlertInfoCard type="warning" hideClose>
              <div className="flex flex-col gap-8">
                <div>
                  <Trans>
                    At this trigger price, the remaining position would exceed max leverage and the order may not
                    execute.
                  </Trans>
                </div>
                <div>
                  <Trans>Close the full position, change the trigger price, or add margin.</Trans>
                </div>
              </div>
            </AlertInfoCard>
          )}

          {isMarketClosed && (
            <MarketClosedBanner
              state={
                isTriggerDecreaseOrderType(p.order.orderType)
                  ? "tpslWaits"
                  : isStopIncreaseOrderType(p.order.orderType)
                    ? "stopWaits"
                    : "limitWaits"
              }
            />
          )}

          {button}
        </div>
      </Modal>
    </div>
  );
}
