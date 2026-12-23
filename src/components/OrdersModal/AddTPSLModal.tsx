import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import { type FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useLatest } from "react-use";

import { getChainName } from "config/chains";
import { BASIS_POINTS_DIVISOR_BIGINT, USD_DECIMALS } from "config/factors";
import { getNetworkFeatures } from "config/features";
import { isSettlementChain } from "config/multichain";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  usePositionsConstants,
  useProDiscountFactor,
  useFeeDiscountFactor,
  useTokensData,
  useUiFeeFactor,
  useUserReferralInfo,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import {
  selectIsExpressTransactionAvailable,
  selectIsGmxAccountTradingPaused,
  selectIsSwitchToSettlementChainRequired,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccount,
  selectBlockTimestampData,
  selectChainId,
  selectClosedMarkets,
  selectGasLimits,
  selectGasPrice,
  selectIsOrdersLoading,
  selectMarketsInfoData,
  selectSrcChainId,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectOrderChangeApplyFee,
  selectOrderChangeConfig,
} from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { makeSelectOrdersByPositionKey } from "context/SyntheticsStateContext/selectors/orderSelectors";
import {
  selectBreakdownNetPriceImpactEnabled,
  selectIsPnlInLeverage,
  selectIsSetAcceptablePriceImpactEnabled,
} from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { switchToSettlementChain } from "domain/multichain/switchToSettlementChain";
import { getIsGmxAccountPosition, getIsPositionActionGmxAccount } from "domain/synthetics/express/feeBalance";
import { useExpressOrdersParams } from "domain/synthetics/express/useRelayerFeeHandler";
import {
  getExpressParamsForSubmit,
  getNetworkFeeGasPaymentParams,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { estimateExecuteDecreaseOrderGasLimit, estimateOrderOraclePriceCount } from "domain/synthetics/fees";
import { getNetworkFeeSource } from "domain/synthetics/fees/networkFeeSource";
import { getIsMarketClosed } from "domain/synthetics/markets/utils";
import { formatOrderChangeDelay } from "domain/synthetics/orderChanges/orderChangeTexts";
import {
  DecreasePositionSwapType,
  isLimitDecreaseOrderType,
  isStopLossOrderType,
  isTwapOrder,
  OrderType,
} from "domain/synthetics/orders";
import { getIsOrderBatchSent, OrderTxnOrigin, type OrderBatchEntryRef } from "domain/synthetics/orders/orderBatch";
import { getOrderTxnButtonOverride, type PartiallyConfirmedOrder } from "domain/synthetics/orders/orderTxnSender";
import { buildTriggerOrdersBatch } from "domain/synthetics/orders/positionOrderBatches";
import { useIsCurrentOrderTxnTarget, useOrderTxnSender } from "domain/synthetics/orders/useOrderTxnSender";
import { useWalletOrderTxnNativeFee } from "domain/synthetics/orders/useWalletOrderTxnNativeFee";
import {
  PositionInfo,
  formatCloseSizeInTokens,
  formatLeverage,
  formatLeverageParts,
  formatLiquidationPriceParts,
  getIsPositionInfoLoaded,
} from "domain/synthetics/positions";
import { SidecarSlTpOrderEntry } from "domain/synthetics/sidecarOrders/types";
import {
  MAX_PERCENTAGE,
  PERCENTAGE_DECIMALS,
  getDefaultEntryField,
  handleEntryError,
} from "domain/synthetics/sidecarOrders/utils";
import {
  DecreasePositionAmounts,
  getDecreaseReceiveOutputs,
  getIsSplitReceiveAvailable,
  getMarkPrice,
  getNextPositionValuesForDecreaseTrade,
  getTradeFees,
  getTriggerDecreaseOrderType,
} from "domain/synthetics/trade";
import { useCloseSizeInput } from "domain/synthetics/trade/useCloseSizeInput";
import {
  MaxAutoCancelOrdersWarning,
  useMaxAutoCancelOrdersState,
} from "domain/synthetics/trade/useMaxAutoCancelOrdersState";
import { getExpressError, ValidationBannerErrorName } from "domain/synthetics/trade/utils/validation";
import { getIsHighSwapProfitFee } from "domain/synthetics/trade/utils/warnings";
import { buildTpSlInputPositionData, getTpSlDecreaseAmounts, getTpSlOrderAmounts } from "domain/tpsl/sidecar";
import {
  FULL_POSITION_CLOSE_SIZE_DELTA_USD,
  getIsTpSlCostUnpayable,
  getTpSlRemainingPositionWarning,
  isFullClosePositionOrder,
  isTriggerBeyondLiquidation,
  TpSlRemainingPositionWarning,
} from "domain/tpsl/utils";
import { useChainId } from "lib/chains";
import { DUST_USD } from "lib/legacy";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import {
  calculateDisplayDecimals,
  formatDeltaUsdParts,
  formatPercentage,
  formatUsdParts,
  parseValue,
} from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";
import { getCappedPriceImpactPercentageFromFees } from "sdk/utils/fees";
import { getExecutionFee } from "sdk/utils/fees/executionFee";
import { OrderChangeBatchRoute } from "sdk/utils/orderChanges/types";
import { getIsOrderChangeEnabled, getOrderChangeBatchRoute } from "sdk/utils/orderChanges/utils";
import { getBatchTotalExecutionFee } from "sdk/utils/orderTransactions";

import { useActiveForm } from "components/ActiveFormScope/ActiveFormScope";
import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import Button from "components/Button/Button";
import {
  DecreaseReceiveOutputDisplay,
  getTokenDisplaySymbol,
  SplitReceiveTokensLabel,
} from "components/DecreaseReceiveOutput/DecreaseReceiveOutput";
import { InsufficientGmxAccountTokenBalanceMessage, ValidationBannerErrorContent } from "components/Errors/gasErrors";
import { ExitPriceRow } from "components/ExitPriceRow/ExitPriceRow";
import { ExpandableRow } from "components/ExpandableRow";
import { GmxAccountTradingPausedNotice } from "components/GmxAccountTradingPausedNotice/GmxAccountTradingPausedNotice";
import { MarketClosedBanner } from "components/MarketClosedBanner/MarketClosedBanner";
import Modal from "components/Modal/Modal";
import { NetworkFeeRow } from "components/NetworkFeeRow/NetworkFeeRow";
import { DeltaUsdValue } from "components/NumericValue/DeltaUsdValue";
import { NumericValue } from "components/NumericValue/NumericValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import { getSplitReceiveSwapProfitFeeWarning } from "components/PositionSeller/SplitReceiveSwapProfitFeeWarning";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import Tabs from "components/Tabs/Tabs";
import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { ExpressTradingWarningCard } from "components/TradeBox/ExpressTradingWarningCard";
import { MarginPercentageSlider } from "components/TradeboxMarginFields/MarginPercentageSlider";
import { TradeInputField, DisplayMode } from "components/TradeboxMarginFields/TradeInputField";
import { TradeFeesRow } from "components/TradeFeesRow/TradeFeesRow";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

import SpinnerIcon from "img/ic_spinner.svg?react";

import { TPSLInputRow } from "./TPSLInputRow";

type Props = {
  isVisible: boolean;
  isCreationPending?: boolean;
  setIsVisible: (visible: boolean) => void;
  position: PositionInfo;
  onSuccess?: () => void;
  onBack?: () => void;
  initialTpPriceInput?: string;
  initialSlPriceInput?: string;
};

type PriceInput = { input: string; error?: string };

const EMPTY_PRICE_INPUT: PriceInput = { input: "" };

export function AddTPSLModal({
  isVisible,
  isCreationPending = false,
  setIsVisible,
  position,
  onSuccess,
  onBack,
  initialTpPriceInput,
  initialSlPriceInput,
}: Props) {
  const [tpPrice, setTpPrice] = useState<PriceInput>(EMPTY_PRICE_INPUT);
  const [slPrice, setSlPrice] = useState<PriceInput>(EMPTY_PRICE_INPUT);
  const [tpRowKey, setTpRowKey] = useState(0);
  const [slRowKey, setSlRowKey] = useState(0);
  const [keepLeverageSelected, setKeepLeverageSelected] = useState(true);
  const keepLeverage = position.marketInfo?.tradeMath === "gmsol" ? false : keepLeverageSelected;
  const [editTPSLSize, setEditTPSLSize] = useState(false);
  const [submittingTarget, setSubmittingTarget] = useState<() => boolean>();
  const [isReceiveSeparated, setIsReceiveSeparated] = useState(false);
  const [executionDetailsOpen, setExecutionDetailsOpen] = useLocalStorageSerializeKey(
    "add-tpsl-execution-details-open",
    false
  );
  const [previewTab, setPreviewTab] = useState<"tp" | "sl">("tp");

  const chainId = useSelector(selectChainId);
  const srcChainId = useSelector(selectSrcChainId);
  const account = useSelector(selectAccount);
  const { networkId } = useChainId();
  const features = getNetworkFeatures(networkId);
  const sender = useOrderTxnSender();
  const target = { positionKey: position.key, orderKey: undefined };
  const isCurrentTarget = useIsCurrentOrderTxnTarget({ origin: OrderTxnOrigin.Triggers, target, isOpen: isVisible });
  const isSubmitting = submittingTarget === isCurrentTarget;
  const userReferralInfo = useUserReferralInfo();
  const proDiscountFactor = useProDiscountFactor();
  const feeDiscountFactor = useFeeDiscountFactor();
  const { minCollateralUsd, minPositionSizeUsd } = usePositionsConstants(position.marketAddress);
  const uiFeeFactor = useUiFeeFactor();
  const { autoCancelOrdersLimit, allowedAutoCancelOrdersNumber } = useMaxAutoCancelOrdersState({
    positionKey: position.key,
  });
  const tokensData = useTokensData();
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const gasLimits = useSelector(selectGasLimits);
  const closedMarkets = useSelector(selectClosedMarkets);
  const isMarketClosed = getIsMarketClosed(closedMarkets, position.marketAddress);
  const gasPrice = useSelector(selectGasPrice);
  const blockTimestampData = useSelector(selectBlockTimestampData);
  const isSetAcceptablePriceImpactEnabled = useSelector(selectIsSetAcceptablePriceImpactEnabled);
  const isPnlInLeverage = useSelector(selectIsPnlInLeverage);
  const breakdownNetPriceImpactEnabled = useSelector(selectBreakdownNetPriceImpactEnabled);
  const { shouldDisableValidationForTesting, expressOrdersEnabled } = useSettings();

  const marketInfo = position.marketInfo;
  const collateralToken = position.collateralToken;
  const indexToken = position.indexToken;
  const isLong = position.isLong;

  const visualMultiplier = indexToken?.visualMultiplier ?? 1;
  const priceDecimals = calculateDisplayDecimals(position.markPrice, USD_DECIMALS, visualMultiplier);

  const markPrice = useMemo(() => {
    return getMarkPrice({ prices: position.indexToken.prices, isLong: position.isLong, isIncrease: false });
  }, [position.indexToken.prices, position.isLong]);

  const tpPriceEntry = useMemo(
    () => getDefaultEntryField(USD_DECIMALS, tpPrice, visualMultiplier),
    [tpPrice, visualMultiplier]
  );

  const slPriceEntry = useMemo(
    () => getDefaultEntryField(USD_DECIMALS, slPrice, visualMultiplier),
    [slPrice, visualMultiplier]
  );

  const tpTriggerPrice = useMemo(
    () => (tpPriceEntry.value === null ? undefined : tpPriceEntry.value),
    [tpPriceEntry.value]
  );

  const slTriggerPrice = useMemo(
    () => (slPriceEntry.value === null ? undefined : slPriceEntry.value),
    [slPriceEntry.value]
  );

  const closeSize = useCloseSizeInput({
    positionSizeInUsd: position.sizeInUsd,
    positionSizeInTokens: position.sizeInTokens,
    indexToken,
    initialPercentage: 100,
  });

  const { closeSizeInput, closePercentage } = closeSize;

  const closeSizeUsd = editTPSLSize ? closeSize.closeSizeUsd : position.sizeInUsd;

  const positionData = useMemo(
    () =>
      buildTpSlInputPositionData({
        position,
        closeSizeUsd,
        collateralUsd: position.collateralUsd,
        collateralToken,
        indexToken,
        indexTokenDecimals: indexToken?.decimals ?? 18,
        visualMultiplier,
        referencePrice: markPrice,
      })!,
    [position, closeSizeUsd, collateralToken, indexToken, visualMultiplier, markPrice]
  );

  const sizeUsdEntry = useMemo(() => getDefaultEntryField(USD_DECIMALS, { value: closeSizeUsd }), [closeSizeUsd]);

  const percentageEntry = useMemo(() => getDefaultEntryField(PERCENTAGE_DECIMALS, { value: MAX_PERCENTAGE }), []);

  const tpTriggerOrderType = useMemo(() => {
    if (tpTriggerPrice === undefined || markPrice === undefined) return undefined;
    return getTriggerDecreaseOrderType({
      triggerPrice: tpTriggerPrice,
      markPrice,
      isLong,
    });
  }, [tpTriggerPrice, markPrice, isLong]);

  const slTriggerOrderType = useMemo(() => {
    if (slTriggerPrice === undefined || markPrice === undefined) return undefined;
    return getTriggerDecreaseOrderType({
      triggerPrice: slTriggerPrice,
      markPrice,
      isLong,
    });
  }, [slTriggerPrice, markPrice, isLong]);

  const getDecreaseAmountsForTrigger = useCallback(
    ({
      triggerPrice,
      triggerOrderType,
      forceDecreaseSwapType,
      isKeepLeverage = keepLeverage,
    }: {
      triggerPrice: bigint | undefined;
      triggerOrderType: OrderType.LimitDecrease | OrderType.StopLossDecrease | undefined;
      forceDecreaseSwapType: DecreasePositionSwapType | undefined;
      isKeepLeverage?: boolean;
    }): DecreasePositionAmounts | undefined => {
      if (closeSizeUsd <= 0n || triggerPrice === undefined || !getIsPositionInfoLoaded(position)) {
        return undefined;
      }
      return getTpSlDecreaseAmounts({
        position,
        closeSizeUsd,
        triggerPrice,
        triggerOrderType,
        keepLeverage: isKeepLeverage,
        isLimit: false,
        limitPrice: undefined,
        minCollateralUsd,
        minPositionSizeUsd,
        uiFeeFactor,
        userReferralInfo,
        isSetAcceptablePriceImpactEnabled,
        forceDecreaseSwapType,
        proDiscountFactor,
        feeDiscountFactor,
      });
    },
    [
      closeSizeUsd,
      isSetAcceptablePriceImpactEnabled,
      keepLeverage,
      minCollateralUsd,
      minPositionSizeUsd,
      position,
      proDiscountFactor,
      feeDiscountFactor,
      uiFeeFactor,
      userReferralInfo,
    ]
  );

  const receiveSwapType = isReceiveSeparated ? DecreasePositionSwapType.NoSwap : undefined;

  const tpDecreaseAmounts = useMemo(
    () =>
      getDecreaseAmountsForTrigger({
        triggerPrice: tpTriggerPrice,
        triggerOrderType: tpTriggerOrderType,
        forceDecreaseSwapType: receiveSwapType,
      }),
    [getDecreaseAmountsForTrigger, receiveSwapType, tpTriggerOrderType, tpTriggerPrice]
  );
  const slDecreaseAmounts = useMemo(
    () =>
      getDecreaseAmountsForTrigger({
        triggerPrice: slTriggerPrice,
        triggerOrderType: slTriggerOrderType,
        forceDecreaseSwapType: receiveSwapType,
      }),
    [getDecreaseAmountsForTrigger, receiveSwapType, slTriggerOrderType, slTriggerPrice]
  );
  const tpSplitReceiveDecreaseAmounts = useMemo(
    () =>
      getDecreaseAmountsForTrigger({
        triggerPrice: tpTriggerPrice,
        triggerOrderType: tpTriggerOrderType,
        forceDecreaseSwapType: DecreasePositionSwapType.NoSwap,
      }),
    [getDecreaseAmountsForTrigger, tpTriggerOrderType, tpTriggerPrice]
  );
  const slSplitReceiveDecreaseAmounts = useMemo(
    () =>
      getDecreaseAmountsForTrigger({
        triggerPrice: slTriggerPrice,
        triggerOrderType: slTriggerOrderType,
        forceDecreaseSwapType: DecreasePositionSwapType.NoSwap,
      }),
    [getDecreaseAmountsForTrigger, slTriggerOrderType, slTriggerPrice]
  );

  const isGmsolMarket = marketInfo?.tradeMath === "gmsol";
  const getSidecarExecutionFee = useCallback(
    (decreaseSwapType: DecreasePositionSwapType | undefined) => {
      if (isGmsolMarket || !gasLimits || !tokensData || gasPrice === undefined) {
        return undefined;
      }

      const estimatedGas = estimateExecuteDecreaseOrderGasLimit(gasLimits, {
        swapsCount: 0,
        decreaseSwapType: decreaseSwapType ?? DecreasePositionSwapType.NoSwap,
      });

      const oraclePriceCount = estimateOrderOraclePriceCount(0);

      return getExecutionFee(chainId, gasLimits, tokensData, estimatedGas, gasPrice, oraclePriceCount);
    },
    [chainId, isGmsolMarket, gasLimits, gasPrice, tokensData]
  );

  const tpExecutionFee = useMemo(() => {
    if (!tpDecreaseAmounts) return undefined;
    return getSidecarExecutionFee(tpDecreaseAmounts.decreaseSwapType);
  }, [getSidecarExecutionFee, tpDecreaseAmounts]);

  const slExecutionFee = useMemo(() => {
    if (!slDecreaseAmounts) return undefined;
    return getSidecarExecutionFee(slDecreaseAmounts.decreaseSwapType);
  }, [getSidecarExecutionFee, slDecreaseAmounts]);

  const getFeesForDecreaseAmounts = useCallback(
    (decreaseAmounts: DecreasePositionAmounts | undefined) => {
      if (!decreaseAmounts || !position) {
        return undefined;
      }

      const sizeReductionBps = bigMath.mulDiv(
        decreaseAmounts.sizeDeltaUsd,
        BASIS_POINTS_DIVISOR_BIGINT,
        position.sizeInUsd
      );
      const collateralDeltaUsd = bigMath.mulDiv(position.collateralUsd, sizeReductionBps, BASIS_POINTS_DIVISOR_BIGINT);

      return getTradeFees({
        tradeMath: position.marketInfo?.tradeMath,
        initialCollateralUsd: position.collateralUsd,
        sizeInUsd: position.sizeInUsd,
        collateralDeltaUsd,
        sizeDeltaUsd: decreaseAmounts.sizeDeltaUsd,
        swapSteps: [],
        externalSwapQuote: undefined,
        positionFeeUsd: decreaseAmounts.positionFeeUsd,
        swapPriceImpactDeltaUsd: 0n,
        totalPendingImpactDeltaUsd: decreaseAmounts.totalPendingImpactDeltaUsd,
        increasePositionPriceImpactDeltaUsd: 0n,
        priceImpactDiffUsd: decreaseAmounts.priceImpactDiffUsd,
        proportionalPendingImpactDeltaUsd: decreaseAmounts.proportionalPendingImpactDeltaUsd,
        decreasePositionPriceImpactDeltaUsd: decreaseAmounts.closePriceImpactDeltaUsd,
        borrowingFeeUsd: decreaseAmounts.borrowingFeeUsd,
        fundingFeeUsd: decreaseAmounts.fundingFeeUsd,
        feeDiscountUsd: decreaseAmounts.feeDiscountUsd,
        swapProfitFeeUsd: decreaseAmounts.swapProfitFeeUsd,
        swapProfitUsdIn: decreaseAmounts.swapProfitUsdIn,
        uiFeeFactor,
        type: "decrease",
      });
    },
    [position, uiFeeFactor]
  );

  const tpFees = useMemo(
    () => getFeesForDecreaseAmounts(tpDecreaseAmounts),
    [getFeesForDecreaseAmounts, tpDecreaseAmounts]
  );
  const slFees = useMemo(
    () => getFeesForDecreaseAmounts(slDecreaseAmounts),
    [getFeesForDecreaseAmounts, slDecreaseAmounts]
  );

  const getNextPositionValuesForAmounts = useCallback(
    (decreaseAmounts: DecreasePositionAmounts | undefined) => {
      if (
        !decreaseAmounts ||
        decreaseAmounts.acceptablePrice === undefined ||
        !marketInfo ||
        minCollateralUsd === undefined
      ) {
        return undefined;
      }

      return getNextPositionValuesForDecreaseTrade({
        existingPosition: position,
        marketInfo,
        collateralToken,
        sizeDeltaUsd: decreaseAmounts.sizeDeltaUsd,
        sizeDeltaInTokens: decreaseAmounts.sizeDeltaInTokens,
        estimatedPnl: decreaseAmounts.estimatedPnl,
        realizedPnl: decreaseAmounts.realizedPnl,
        collateralDeltaUsd: decreaseAmounts.collateralDeltaUsd,
        collateralDeltaAmount: decreaseAmounts.collateralDeltaAmount,
        payedRemainingCollateralUsd: decreaseAmounts.payedRemainingCollateralUsd,
        payedRemainingCollateralAmount: decreaseAmounts.payedRemainingCollateralAmount,
        proportionalPendingImpactDeltaUsd: decreaseAmounts.proportionalPendingImpactDeltaUsd,
        showPnlInLeverage: isPnlInLeverage,
        isLong,
        minCollateralUsd,
        userReferralInfo,
        proDiscountFactor,
        feeDiscountFactor,
        priceImpactDiffUsd: decreaseAmounts.priceImpactDiffUsd,
        collateralPrice: decreaseAmounts.collateralPrice,
      });
    },
    [
      marketInfo,
      collateralToken,
      isLong,
      minCollateralUsd,
      position,
      userReferralInfo,
      proDiscountFactor,
      feeDiscountFactor,
      isPnlInLeverage,
    ]
  );

  const tpNextPositionValues = useMemo(
    () => getNextPositionValuesForAmounts(tpDecreaseAmounts),
    [getNextPositionValuesForAmounts, tpDecreaseAmounts]
  );
  const slNextPositionValues = useMemo(
    () => getNextPositionValuesForAmounts(slDecreaseAmounts),
    [getNextPositionValuesForAmounts, slDecreaseAmounts]
  );

  const getEstimatedPnlFromAmounts = useCallback((decreaseAmounts: DecreasePositionAmounts | undefined) => {
    if (!decreaseAmounts) return undefined;

    return {
      pnlUsd: decreaseAmounts.realizedPnl,
      pnlPercentage: decreaseAmounts.realizedPnlPercentage,
    };
  }, []);

  const tpEstimatedPnl = useMemo(
    () => getEstimatedPnlFromAmounts(tpDecreaseAmounts),
    [getEstimatedPnlFromAmounts, tpDecreaseAmounts]
  );

  const slEstimatedPnl = useMemo(
    () => getEstimatedPnlFromAmounts(slDecreaseAmounts),
    [getEstimatedPnlFromAmounts, slDecreaseAmounts]
  );

  const tpReceiveOutputs = useMemo(
    () => getDecreaseReceiveOutputs({ decreaseAmounts: tpDecreaseAmounts, tokensData }),
    [tokensData, tpDecreaseAmounts]
  );
  const slReceiveOutputs = useMemo(
    () => getDecreaseReceiveOutputs({ decreaseAmounts: slDecreaseAmounts, tokensData }),
    [tokensData, slDecreaseAmounts]
  );
  const tpSplitReceiveOutputs = useMemo(
    () => getDecreaseReceiveOutputs({ decreaseAmounts: tpSplitReceiveDecreaseAmounts, tokensData }),
    [tokensData, tpSplitReceiveDecreaseAmounts]
  );
  const slSplitReceiveOutputs = useMemo(
    () => getDecreaseReceiveOutputs({ decreaseAmounts: slSplitReceiveDecreaseAmounts, tokensData }),
    [tokensData, slSplitReceiveDecreaseAmounts]
  );
  const isSplitReceiveAvailable =
    getIsSplitReceiveAvailable(position, tpSplitReceiveOutputs, { isTrigger: true }) ||
    getIsSplitReceiveAvailable(position, slSplitReceiveOutputs, { isTrigger: true });

  useEffect(() => {
    if (!isSplitReceiveAvailable && isReceiveSeparated) {
      setIsReceiveSeparated(false);
    }
  }, [isSplitReceiveAvailable, isReceiveSeparated]);

  const tpPreview = useMemo(
    () => ({
      decreaseAmounts: tpDecreaseAmounts,
      nextPositionValues: tpNextPositionValues,
      fees: tpFees,
      receiveOutputs: tpReceiveOutputs,
      triggerPrice: tpTriggerPrice,
    }),
    [tpDecreaseAmounts, tpNextPositionValues, tpFees, tpReceiveOutputs, tpTriggerPrice]
  );

  const slPreview = useMemo(
    () => ({
      decreaseAmounts: slDecreaseAmounts,
      nextPositionValues: slNextPositionValues,
      fees: slFees,
      receiveOutputs: slReceiveOutputs,
      triggerPrice: slTriggerPrice,
    }),
    [slDecreaseAmounts, slNextPositionValues, slFees, slReceiveOutputs, slTriggerPrice]
  );

  const activePreview = previewTab === "tp" ? tpPreview : slPreview;
  const activeDecreaseAmounts = activePreview.decreaseAmounts;
  const activeNextPositionValues = activePreview.nextPositionValues;
  const activeFees = activePreview.fees;
  const activeReceiveOutputs = activePreview.receiveOutputs;
  const activeTriggerPrice = activeDecreaseAmounts?.triggerPrice ?? activePreview.triggerPrice;
  const hasPreviewData = Boolean(tpDecreaseAmounts || slDecreaseAmounts);

  const splitReceiveSwapProfitFeeWarning = getSplitReceiveSwapProfitFeeWarning({
    shouldShow: isSplitReceiveAvailable && !isReceiveSeparated && getIsHighSwapProfitFee(activeFees?.swapProfitFee),
    receiveTokenSymbol: getTokenDisplaySymbol(position.collateralToken),
    profitToken: position.pnlToken,
    collateralToken: position.collateralToken,
    swapProfitFee: activeFees?.swapProfitFee,
  });

  // Beyond the liquidation price you'll be liquidated and lose your whole margin, so show -100%.
  const activeIsBeyondLiquidation = isTriggerBeyondLiquidation({
    triggerPrice: activeTriggerPrice,
    liquidationPrice: position.liquidationPrice,
    isLong,
  });
  const { activeEstimatedPnl, activeEstimatedPnlPercentage } = useMemo(() => {
    if (!activeDecreaseAmounts) {
      return { activeEstimatedPnl: undefined, activeEstimatedPnlPercentage: undefined };
    }

    const showFullLoss = activeIsBeyondLiquidation && activeDecreaseAmounts.estimatedPnlPercentage !== 0n;
    if (!showFullLoss) {
      return {
        activeEstimatedPnl: activeDecreaseAmounts.estimatedPnl,
        activeEstimatedPnlPercentage: activeDecreaseAmounts.estimatedPnlPercentage,
      };
    }

    return {
      activeEstimatedPnl: bigMath.mulDiv(
        activeDecreaseAmounts.estimatedPnl,
        -BASIS_POINTS_DIVISOR_BIGINT,
        activeDecreaseAmounts.estimatedPnlPercentage
      ),
      activeEstimatedPnlPercentage: -BASIS_POINTS_DIVISOR_BIGINT,
    };
  }, [activeDecreaseAmounts, activeIsBeyondLiquidation]);

  const netPriceImpactAndFeesDisplay = useMemo(() => {
    if (!activeFees) {
      return {
        formattedPriceImpactPercentage: "-",
        formattedTotalFeePercentage: "-",
        isPriceImpactPositive: false,
        isTotalFeePositive: false,
      };
    }

    const priceImpactPercentage = getCappedPriceImpactPercentageFromFees({ fees: activeFees, isSwap: false });
    const formattedPriceImpactPercentage =
      priceImpactPercentage === undefined
        ? "..."
        : formatPercentage(priceImpactPercentage, { bps: false, signed: true, displayDecimals: 3 });
    const isPriceImpactPositive = priceImpactPercentage !== undefined && priceImpactPercentage > 0n;

    const feesPercentage = activeFees.positionFee?.precisePercentage ?? 0n;
    const formattedTotalFeePercentage = formatPercentage(feesPercentage, {
      bps: false,
      signed: true,
      displayDecimals: 3,
    });
    const isTotalFeePositive = feesPercentage > 0n;

    return {
      formattedPriceImpactPercentage,
      formattedTotalFeePercentage,
      isPriceImpactPositive,
      isTotalFeePositive,
    };
  }, [activeFees]);

  const handleEditTPSLSizeToggle = useCallback(
    (value: boolean) => {
      setEditTPSLSize(value);
      closeSize.handleSliderChange(100);
    },
    [closeSize]
  );

  const tpPriceField = useMemo(() => {
    if (markPrice === undefined) return undefined;

    const entry: SidecarSlTpOrderEntry = {
      id: "tp",
      price: tpPriceEntry,
      sizeUsd: sizeUsdEntry,
      percentage: percentageEntry,
      mode: "keepPercentage",
      order: null,
      txnType: tpPriceEntry.value ? "create" : null,
      decreaseAmounts: undefined,
      increaseAmounts: undefined,
    };

    return handleEntryError(entry, "tp", {
      liqPrice: position.liquidationPrice,
      entryPrice: position.entryPrice,
      markPrice,
      isLong,
      isLimit: false,
      isExistingPosition: true,
    }).price;
  }, [markPrice, tpPriceEntry, sizeUsdEntry, percentageEntry, position.liquidationPrice, position.entryPrice, isLong]);
  const tpPriceError = tpPriceField?.error ?? undefined;
  const tpPriceWarning = tpPriceField?.warning ?? undefined;

  const slPriceField = useMemo(() => {
    if (markPrice === undefined) return undefined;

    const entry: SidecarSlTpOrderEntry = {
      id: "sl",
      price: slPriceEntry,
      sizeUsd: sizeUsdEntry,
      percentage: percentageEntry,
      mode: "keepPercentage",
      order: null,
      txnType: slPriceEntry.value ? "create" : null,
      decreaseAmounts: undefined,
      increaseAmounts: undefined,
    };

    return handleEntryError(entry, "sl", {
      liqPrice: position.liquidationPrice,
      entryPrice: position.entryPrice,
      markPrice,
      isLong,
      isLimit: false,
      isExistingPosition: true,
    }).price;
  }, [markPrice, slPriceEntry, sizeUsdEntry, percentageEntry, position.liquidationPrice, position.entryPrice, isLong]);
  const slPriceError = slPriceField?.error ?? undefined;
  const slPriceWarning = slPriceField?.warning ?? undefined;

  const remainingPositionWarning = useMemo(
    () =>
      getTpSlRemainingPositionWarning({
        position,
        takeProfit: tpPriceError
          ? undefined
          : {
              decreaseAmounts: tpDecreaseAmounts,
              getDecreaseAmountsWithoutKeepLeverage: () =>
                getDecreaseAmountsForTrigger({
                  triggerPrice: tpTriggerPrice,
                  triggerOrderType: tpTriggerOrderType,
                  forceDecreaseSwapType: receiveSwapType,
                  isKeepLeverage: false,
                }),
            },
        stopLoss: slPriceError
          ? undefined
          : {
              decreaseAmounts: slDecreaseAmounts,
              getDecreaseAmountsWithoutKeepLeverage: () =>
                getDecreaseAmountsForTrigger({
                  triggerPrice: slTriggerPrice,
                  triggerOrderType: slTriggerOrderType,
                  forceDecreaseSwapType: receiveSwapType,
                  isKeepLeverage: false,
                }),
            },
        keepLeverage,
        minCollateralUsd,
        minPositionSizeUsd,
        userReferralInfo,
        proDiscountFactor,
        feeDiscountFactor,
      }),
    [
      getDecreaseAmountsForTrigger,
      keepLeverage,
      minCollateralUsd,
      minPositionSizeUsd,
      position,
      proDiscountFactor,
      feeDiscountFactor,
      receiveSwapType,
      slDecreaseAmounts,
      slPriceError,
      slTriggerOrderType,
      slTriggerPrice,
      tpDecreaseAmounts,
      tpPriceError,
      tpTriggerOrderType,
      tpTriggerPrice,
      userReferralInfo,
    ]
  );

  const positionOrders = useSelector(makeSelectOrdersByPositionKey(position.key));
  const isOrdersLoading = useSelector(selectIsOrdersLoading);
  // Cached orders may omit the very trigger we would otherwise recreate.
  const triggerOrdersError = sender.getTriggerOrdersError(position.marketAddress);

  const existingFullCloseTp = useMemo(() => {
    return positionOrders.find(
      (order) =>
        !isTwapOrder(order) &&
        isLimitDecreaseOrderType(order.orderType) &&
        isFullClosePositionOrder(order, position.sizeInUsd)
    );
  }, [positionOrders, position.sizeInUsd]);

  const existingFullCloseSl = useMemo(() => {
    return positionOrders.find(
      (order) =>
        !isTwapOrder(order) &&
        isStopLossOrderType(order.orderType) &&
        isFullClosePositionOrder(order, position.sizeInUsd)
    );
  }, [positionOrders, position.sizeInUsd]);

  const isGmxAccountTradingPaused = useSelector(selectIsGmxAccountTradingPaused);
  const isGmxAccount =
    features.gmxAccount &&
    getIsPositionActionGmxAccount({
      srcChainId,
      // on Arbitrum a paused GMX Account falls back to a wallet transaction, as with Express turned off
      isExpressEnabled: expressOrdersEnabled && !isGmxAccountTradingPaused,
      positionLastSrcChainId: position.lastSrcChainId,
    });
  const isPositionBalanceLoading =
    features.gmxAccount && isSettlementChain(chainId) && position.lastSrcChainId === undefined;
  const isGmxAccountPosition = isPositionBalanceLoading ? undefined : getIsGmxAccountPosition(position.lastSrcChainId);
  const isExpressAvailable = useSelector(selectIsExpressTransactionAvailable);
  const isGmxAccountExpressUnavailable = isGmxAccount && !isExpressAvailable;
  const isSwitchToSettlementChainRequired = useSelector(selectIsSwitchToSettlementChainRequired);
  // TP/SL the user could have sent from the GMX Account is sent from the wallet instead, paid in ETH
  const isWalletTpSlWhilePaused =
    isGmxAccountTradingPaused &&
    !isGmxAccount &&
    features.gmxAccount &&
    getIsPositionActionGmxAccount({
      srcChainId,
      isExpressEnabled: expressOrdersEnabled,
      positionLastSrcChainId: position.lastSrcChainId,
    });

  const orderChangeApplyFee = useSelector(selectOrderChangeApplyFee);
  const triggerBatch = useMemo(() => {
    if (
      !account ||
      !marketInfo ||
      !collateralToken ||
      isOrdersLoading ||
      triggerOrdersError ||
      isGmxAccountPosition === undefined
    ) {
      return undefined;
    }

    const tpCreateAmounts = tpPriceError
      ? undefined
      : getTpSlOrderAmounts({
          amounts: tpDecreaseAmounts,
          position,
          closeSizeUsd,
        });
    const slCreateAmounts = slPriceError
      ? undefined
      : getTpSlOrderAmounts({
          amounts: slDecreaseAmounts,
          position,
          closeSizeUsd,
        });

    if (!tpCreateAmounts && !slCreateAmounts) {
      return undefined;
    }

    if (!isGmsolMarket && ((tpCreateAmounts && !tpExecutionFee) || (slCreateAmounts && !slExecutionFee))) {
      return undefined;
    }

    const autoCancelOrdersLimitForModal = Math.min(2, autoCancelOrdersLimit);
    const tpSizeDeltaUsd = tpCreateAmounts?.isFullClose ? FULL_POSITION_CLOSE_SIZE_DELTA_USD : undefined;
    const slSizeDeltaUsd = slCreateAmounts?.isFullClose ? FULL_POSITION_CLOSE_SIZE_DELTA_USD : undefined;

    return buildTriggerOrdersBatch({
      position,
      autoCancelOrdersLimit: autoCancelOrdersLimitForModal,
      chainId,
      account,
      marketAddress: marketInfo.marketTokenAddress,
      indexTokenAddress: marketInfo.indexTokenAddress,
      collateralTokenAddress: collateralToken.address,
      isLong,
      isGmxAccount,
      isGmxAccountPosition,
      isOrdersLoading,
      entries: [
        {
          amounts: tpCreateAmounts,
          executionFeeAmount: tpExecutionFee?.feeTokenAmount,
          executionGasLimit: tpExecutionFee?.gasLimit,
          sizeDeltaUsd: tpSizeDeltaUsd,
          existingFullCloseOrder: existingFullCloseTp,
        },
        {
          amounts: slCreateAmounts,
          executionFeeAmount: slExecutionFee?.feeTokenAmount,
          executionGasLimit: slExecutionFee?.gasLimit,
          sizeDeltaUsd: slSizeDeltaUsd,
          existingFullCloseOrder: existingFullCloseSl,
        },
      ],
      userReferralCode: userReferralInfo?.referralCodeForTxn,
      orderChangeApplyFee,
    });
  }, [
    position,
    closeSizeUsd,
    isGmsolMarket,
    triggerOrdersError,
    tpDecreaseAmounts,
    slDecreaseAmounts,
    account,
    marketInfo,
    chainId,
    collateralToken,
    userReferralInfo?.referralCodeForTxn,
    autoCancelOrdersLimit,
    isLong,
    tpPriceError,
    slPriceError,
    tpExecutionFee,
    slExecutionFee,
    existingFullCloseTp,
    existingFullCloseSl,
    isGmxAccount,
    isGmxAccountPosition,
    isOrdersLoading,
    orderChangeApplyFee,
  ]);

  const orderBatch = triggerBatch?.orderBatch;
  const batchParams = orderBatch?.evmTxnParams;

  const isAutoCancelOrdersLimitExceeded =
    allowedAutoCancelOrdersNumber !== undefined && (batchParams?.createOrderParams.length ?? 0) > autoCancelOrdersLimit;

  const totalExecutionFee = useMemo(() => {
    if (!batchParams || !tokensData) return undefined;

    return getBatchTotalExecutionFee({ batchParams, chainId, tokensData });
  }, [batchParams, chainId, tokensData]);

  const { formId, isActiveForm } = useActiveForm();

  const {
    expressParams,
    expressParamsPromise,
    isLoading: isExpressLoading,
    isMultichainSubmitDisabled,
  } = useExpressOrdersParams({
    orderParams: batchParams,
    label: "Add TP/SL",
    isGmxAccount,
    canSwitchGasPaymentToken: features.gmxAccount && isActiveForm,
    gasPaymentTokenFallback: "approvedToken",
  });

  const isGmxAccountBalanceLoading =
    isGmxAccount && expressParams !== undefined && !expressParams.gasPaymentValidations.isGasPaymentTokenBalanceLoaded;
  const expressError = useMemo(
    () => (isGmxAccountBalanceLoading ? {} : getExpressError({ expressParams, tokensData })),
    [expressParams, isGmxAccountBalanceLoading, tokensData]
  );
  const feeSource = getNetworkFeeSource({ isGmxAccount });
  const { nativeGasError, isPending: isWalletTxnCostPending } = useWalletOrderTxnNativeFee({
    isEnabled: Boolean(isWalletTpSlWhilePaused),
    isVisible,
    batchParams,
  });

  const orderChangeConfig = useSelector(selectOrderChangeConfig);
  // an edit or cancel of an existing TP/SL in this batch waits for the delay
  const orderChangeDelay =
    orderBatch?.evmTxnParams &&
    getOrderChangeBatchRoute({
      batchParams: orderBatch.evmTxnParams,
      isOrderChangeEnabled: getIsOrderChangeEnabled(orderChangeConfig),
      canCreateOrders: true,
    }) !== OrderChangeBatchRoute.Default
      ? orderChangeConfig?.delay
      : undefined;

  const submitError = useMemo(() => {
    if (sender.blockingError.buttonErrorMessage) return sender.blockingError.buttonErrorMessage;
    if (triggerOrdersError) return triggerOrdersError;
    if (isOrdersLoading) return t`Loading...`;
    const isEmpty = !tpPrice.input && !slPrice.input && !tpPriceError && !slPriceError;
    if (isEmpty || closeSizeUsd <= 0n) {
      return t`Enter an amount`;
    }
    if (editTPSLSize && closeSizeInput) {
      const decimals = closeSize.inputDecimals;
      const parsedInput = parseValue(closeSizeInput, decimals);
      const parsedMax = parseValue(closeSize.formattedMaxCloseSize, decimals);
      if (parsedInput !== undefined && parsedMax !== undefined && parsedInput > parsedMax) {
        return t`Max close amount exceeded`;
      }
    }
    if (tpPriceError) {
      return tpPriceError;
    }
    if (slPriceError) {
      return slPriceError;
    }
    if (getIsTpSlCostUnpayable(tpDecreaseAmounts) || getIsTpSlCostUnpayable(slDecreaseAmounts)) {
      return t`Insufficient collateral to cover order costs`;
    }
    if (!orderBatch?.createOrderParams.length && !orderBatch?.updateOrderParams.length) {
      return t`Unable to calculate order`;
    }
    if (nativeGasError.buttonErrorMessage) return nativeGasError.buttonErrorMessage;
    return sender.getOrderBatchError({ orderBatch, isGmxAccount, requiresSettledTradeData: false }).buttonErrorMessage;
  }, [
    tpPrice.input,
    slPrice.input,
    tpPriceError,
    slPriceError,
    tpDecreaseAmounts,
    slDecreaseAmounts,
    orderBatch,
    isGmxAccount,
    editTPSLSize,
    closeSizeUsd,
    closeSizeInput,
    closeSize.inputDecimals,
    closeSize.formattedMaxCloseSize,
    sender,
    isOrdersLoading,
    triggerOrdersError,
    nativeGasError.buttonErrorMessage,
  ]);

  const latestTriggerPrices = useLatest({ tp: tpTriggerPrice, sl: slTriggerPrice });

  const clearRows = useCallback((rows: { tp: boolean; sl: boolean }) => {
    if (rows.tp) {
      setTpPrice(EMPTY_PRICE_INPUT);
      setTpRowKey((key) => key + 1);
    }
    if (rows.sl) {
      setSlPrice(EMPTY_PRICE_INPUT);
      setSlRowKey((key) => key + 1);
    }
  }, []);

  const clearSentRows = useCallback(
    (sentEntries: OrderBatchEntryRef[]) => {
      if (!triggerBatch) return;
      // A confirmed create/update clears its row even if the replacement's later cancel or sibling order failed.
      const [tp, sl] = triggerBatch.rowEntries.map((entry) =>
        Boolean(entry && sentEntries.some((sent) => sent.list === entry.list && sent.index === entry.index))
      );
      clearRows({ tp, sl });
    },
    [clearRows, triggerBatch]
  );

  // A status check can run after the form changed, so match both order type and the signed trigger price.
  const clearConfirmedRows = useCallback(
    (confirmedOrders: PartiallyConfirmedOrder[]) => {
      const current = latestTriggerPrices.current;
      const matches = (orderType: OrderType, triggerPrice: bigint | undefined) =>
        triggerPrice !== undefined &&
        confirmedOrders.some(
          (order) =>
            order.orderType === orderType && (order.triggerPrice === undefined || order.triggerPrice === triggerPrice)
        );
      clearRows({
        tp: matches(OrderType.LimitDecrease, current.tp),
        sl: matches(OrderType.StopLossDecrease, current.sl),
      });
    },
    [clearRows, latestTriggerPrices]
  );

  const buttonOverride = getOrderTxnButtonOverride({
    sender,
    origin: OrderTxnOrigin.Triggers,
    target,
    isCurrentTarget,
    isSubmitting,
    onChecked: () => setIsVisible(false),
    onPartialConfirm: clearConfirmedRows,
  });

  const closeSizeReset = closeSize.reset;
  useEffect(() => {
    if (isVisible) {
      setTpPrice({ input: initialTpPriceInput ?? "" });
      setSlPrice({ input: initialSlPriceInput ?? "" });
    } else {
      setTpPrice(EMPTY_PRICE_INPUT);
      setSlPrice(EMPTY_PRICE_INPUT);
      setEditTPSLSize(false);
      setIsReceiveSeparated(false);
      closeSizeReset();
      setPreviewTab("tp");
    }
  }, [isVisible, initialTpPriceInput, initialSlPriceInput, closeSizeReset]);

  useEffect(() => {
    if (tpDecreaseAmounts && !slDecreaseAmounts) {
      setPreviewTab("tp");
    } else if (!tpDecreaseAmounts && slDecreaseAmounts) {
      setPreviewTab("sl");
    }
  }, [tpDecreaseAmounts, slDecreaseAmounts]);

  const isFullClose = closeSizeUsd >= position.sizeInUsd || position.sizeInUsd - closeSizeUsd < DUST_USD;
  const actionLabel = isFullClose ? t`Close` : t`Decrease`;
  const directionLabel = position.isLong ? t`Long` : t`Short`;
  const marketPairLabel = `${closeSize.tokenLabel}/USD`;
  const hasTP = Boolean(tpPrice.input);
  const hasSL = Boolean(slPrice.input);
  const modePrefix = hasTP && hasSL ? "TP/SL" : hasTP ? "TP" : hasSL ? "SL" : "TP/SL";

  const submitButtonState = useMemo(() => {
    if (buttonOverride) return buttonOverride;
    if (isSwitchToSettlementChainRequired) {
      return {
        text: t`Switch to ${getChainName(chainId)}`,
        disabled: false,
      };
    }
    if (
      isExpressLoading ||
      isMultichainSubmitDisabled ||
      isPositionBalanceLoading ||
      (isOrdersLoading && !isGmsolMarket) ||
      isGmxAccountBalanceLoading ||
      isWalletTxnCostPending
    ) {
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

    if (isSubmitting || isCreationPending) {
      return {
        text: t`Creating...`,
        disabled: true,
      };
    }

    if (submitError) {
      return {
        text: submitError,
        disabled: true,
      };
    }

    if (isGmxAccountExpressUnavailable) {
      return {
        text: t`Network fee unavailable`,
        disabled: true,
      };
    }

    if (expressError.buttonErrorMessage) {
      return {
        text: expressError.buttonErrorMessage,
        disabled: true,
      };
    }

    return {
      text: `${modePrefix}: ${actionLabel} ${marketPairLabel} ${directionLabel}`,
      disabled: false,
    };
  }, [
    actionLabel,
    directionLabel,
    expressError.buttonErrorMessage,
    isExpressLoading,
    isMultichainSubmitDisabled,
    isPositionBalanceLoading,
    isOrdersLoading,
    isGmsolMarket,
    isGmxAccountBalanceLoading,
    isWalletTxnCostPending,
    isSwitchToSettlementChainRequired,
    chainId,
    isGmxAccountExpressUnavailable,
    isSubmitting,
    isCreationPending,
    marketPairLabel,
    modePrefix,
    submitError,
    buttonOverride,
  ]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (buttonOverride) {
      if (!buttonOverride.disabled) await buttonOverride.onClick?.();
      return;
    }
    if (isSwitchToSettlementChainRequired) {
      switchToSettlementChain(chainId, "addTpsl.switchToSettlementChain");
      return;
    }
    if (
      submitButtonState.disabled ||
      !sender.isWalletReady ||
      !triggerBatch ||
      !orderBatch ||
      !sender.getIsOrderBatchSendable(orderBatch) ||
      !tokensData ||
      !marketsInfoData
    ) {
      return;
    }

    setSubmittingTarget(() => isCurrentTarget);
    try {
      const fulfilledExpressParams = await expressParamsPromise;
      if (!isCurrentTarget() || sender.getTriggerOrdersError(position.marketAddress)) return;
      if (
        reportMultichainExpressSubmitError({
          isGmxAccount,
          expressParams: fulfilledExpressParams,
          tokensData,
          actionName: "Add TP/SL",
          collateral: position.collateralToken.symbol,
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
          actionName: "Add TP/SL",
          collateralSymbol: position.collateralToken.symbol,
        }),
      });
      if (!isCurrentTarget()) return;
      if (getIsOrderBatchSent({ orderBatch, result })) {
        setIsVisible(false);
        onSuccess?.();
      } else {
        clearSentRows(result.sentEntries);
      }
    } catch (error) {
      reportHandledRejection("addTPSLModal.submit")(error);
    } finally {
      setSubmittingTarget((pending) => (pending === isCurrentTarget ? undefined : pending));
    }
  }

  const currentLeverage = formatLeverage(position.leverage);
  const currentLeverageParts = useMemo(() => formatLeverageParts(position.leverage), [position.leverage]);
  const nextLeverage = activeNextPositionValues?.nextLeverage;

  const leverageValue: ReactNode = useMemo(() => {
    if (activeDecreaseAmounts?.isFullClose) {
      return t`N/A`;
    }

    if (activeDecreaseAmounts?.sizeDeltaUsd === position.sizeInUsd) {
      return "-";
    }

    if (activeDecreaseAmounts?.sizeDeltaUsd && activeDecreaseAmounts.sizeDeltaUsd > 0n) {
      return <ValueTransition from={currentLeverageParts} to={formatLeverageParts(nextLeverage)} />;
    }

    return <NumericValue parts={currentLeverageParts} />;
  }, [
    activeDecreaseAmounts?.isFullClose,
    activeDecreaseAmounts?.sizeDeltaUsd,
    currentLeverageParts,
    nextLeverage,
    position.sizeInUsd,
  ]);

  const tpSlOptions = useMemo(() => {
    const options: { value: "tp" | "sl"; label: React.ReactNode }[] = [];
    if (tpDecreaseAmounts) {
      options.push({ value: "tp", label: <Trans>Take-Profit</Trans> });
    }
    if (slDecreaseAmounts) {
      options.push({ value: "sl", label: <Trans>Stop-Loss</Trans> });
    }
    return options;
  }, [tpDecreaseAmounts, slDecreaseAmounts]);

  const handleBack = useCallback(() => {
    if (onBack) {
      onBack();
      return;
    }

    setIsVisible(false);
  }, [onBack, setIsVisible]);

  const handleTpPriceChange = useCallback(
    (input: string, error?: string) => {
      setTpPrice({ input, error });
      if (input) {
        setPreviewTab("tp");
      }
    },
    [setTpPrice, setPreviewTab]
  );

  const handleSlPriceChange = useCallback(
    (input: string, error?: string) => {
      setSlPrice({ input, error });
      if (input) {
        setPreviewTab("sl");
      }
    },
    [setSlPrice, setPreviewTab]
  );

  return (
    <Modal
      activeFormId={formId}
      isVisible={isVisible}
      setIsVisible={setIsVisible}
      label={`${modePrefix}: ${actionLabel} ${marketPairLabel} ${directionLabel}`}
      onBack={onBack ? handleBack : undefined}
      withMobileBottomPosition
      contentPadding={false}
    >
      <form className="flex max-w-[464px] flex-col gap-16 px-20 py-16 max-md:max-w-none" onSubmit={handleSubmit}>
        <fieldset className="contents" disabled={isSubmitting} {...(isSubmitting && { inert: "" })}>
          <div className="flex flex-col gap-4">
            <TPSLInputRow
              key={tpRowKey}
              type="takeProfit"
              priceValue={tpPrice.input}
              onPriceChange={handleTpPriceChange}
              positionData={positionData}
              priceError={tpPriceError}
              priceWarning={tpPriceWarning}
              variant="full"
              defaultDisplayMode="percentage"
              estimatedPnl={tpEstimatedPnl}
            />
          </div>

          <div className="flex flex-col gap-4">
            <TPSLInputRow
              key={slRowKey}
              type="stopLoss"
              priceValue={slPrice.input}
              onPriceChange={handleSlPriceChange}
              positionData={positionData}
              priceError={slPriceError}
              priceWarning={slPriceWarning}
              variant="full"
              defaultDisplayMode="percentage"
              estimatedPnl={slEstimatedPnl}
            />
          </div>

          <div className="flex flex-col gap-8">
            {!isGmsolMarket && (
              <ToggleSwitch isChecked={keepLeverage} setIsChecked={setKeepLeverageSelected}>
                <Trans>Keep leverage at {currentLeverage}</Trans>
              </ToggleSwitch>
            )}
            <ToggleSwitch isChecked={editTPSLSize} setIsChecked={handleEditTPSLSizeToggle}>
              <Trans>Edit TP/SL size</Trans>
            </ToggleSwitch>
            {isSplitReceiveAvailable && (
              <ToggleSwitch isChecked={isReceiveSeparated} setIsChecked={setIsReceiveSeparated}>
                <SplitReceiveTokensLabel profitToken={position.pnlToken} collateralToken={position.collateralToken} />
              </ToggleSwitch>
            )}
          </div>

          {editTPSLSize && (
            <div className="flex flex-col gap-12">
              <TradeInputField
                label={t`Close`}
                inputValue={closeSizeInput}
                onInputValueChange={closeSize.handleInputChange}
                displayMode={closeSize.showSizeInTokens ? ("token" as DisplayMode) : ("usd" as DisplayMode)}
                onDisplayModeChange={(mode: DisplayMode) => {
                  if ((mode === "token") !== closeSize.showSizeInTokens) {
                    closeSize.handleSizeToggle();
                  }
                }}
                tokenSymbol={indexToken.symbol}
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
                maxDecimals={closeSize.inputDecimals}
                qa="close-size"
              />
              <MarginPercentageSlider value={closePercentage} onChange={closeSize.handleSliderChange} />
            </div>
          )}
        </fieldset>

        {isSwitchToSettlementChainRequired && (
          <GmxAccountTradingPausedNotice onBeforeNavigation={() => setIsVisible(false)} />
        )}

        {isWalletTpSlWhilePaused && (
          <AlertInfoCard hideClose>
            <Trans>
              GMX Account trading is paused, so this TP/SL is sent from your wallet. The funds go to your{" "}
              {getChainName(chainId)} wallet.
            </Trans>
          </AlertInfoCard>
        )}

        {isGmxAccountExpressUnavailable && !isSwitchToSettlementChainRequired && (
          <AlertInfoCard type="error" hideClose>
            {t`Express is unavailable right now, so this GMX Account action can't be sent`}
          </AlertInfoCard>
        )}

        {nativeGasError.bannerErrorName && (
          <AlertInfoCard type="error" hideClose>
            <ValidationBannerErrorContent
              validationBannerErrorName={nativeGasError.bannerErrorName}
              chainId={chainId}
              srcChainId={srcChainId}
              onBeforeNavigation={() => setIsVisible(false)}
            />
          </AlertInfoCard>
        )}

        {expressError.bannerErrorName && (
          <AlertInfoCard type="error" hideClose>
            {expressError.bannerErrorName === ValidationBannerErrorName.insufficientGmxAccountCurrentGasTokenBalance &&
            expressParams ? (
              <InsufficientGmxAccountTokenBalanceMessage
                chainId={chainId}
                tokenAddress={expressParams.gasPaymentParams.gasPaymentTokenAddress}
                onBeforeNavigation={() => setIsVisible(false)}
              />
            ) : (
              <ValidationBannerErrorContent
                validationBannerErrorName={expressError.bannerErrorName}
                chainId={chainId}
                srcChainId={srcChainId}
                gasPaymentTokenAddress={expressParams?.gasPaymentParams.gasPaymentTokenAddress}
                onBeforeNavigation={() => setIsVisible(false)}
              />
            )}
          </AlertInfoCard>
        )}

        <ExpressTradingWarningCard
          expressParams={expressParams}
          payTokenAddress={undefined}
          isWrapOrUnwrap={false}
          isGmxAccount={isGmxAccount}
          onAfterAction={() => setIsVisible(false)}
        />

        {remainingPositionWarning && <RemainingPositionWarningCard warning={remainingPositionWarning} />}
        {isMarketClosed && <MarketClosedBanner state="tpslWaits" />}

        {isAutoCancelOrdersLimitExceeded && (
          <MaxAutoCancelOrdersWarning allowedAutoCancelOrdersNumber={allowedAutoCancelOrdersNumber} />
        )}

        <Button type="submit" variant="primary-action" className="w-full" disabled={submitButtonState.disabled}>
          {submitButtonState.text}
        </Button>

        {hasPreviewData && (
          <div className="flex flex-col gap-12">
            {tpSlOptions.length > 1 && (
              <Tabs options={tpSlOptions} selectedValue={previewTab} onChange={setPreviewTab} type="block" />
            )}

            {activeDecreaseAmounts && (
              <div className="flex flex-col gap-10">
                <SyntheticsInfoRow
                  label={<Trans>Receive</Trans>}
                  value={<DecreaseReceiveOutputDisplay outputs={activeReceiveOutputs} layout="stacked" />}
                />
                {splitReceiveSwapProfitFeeWarning && (
                  <AlertInfoCard type="warning" hideClose>
                    {splitReceiveSwapProfitFeeWarning}
                  </AlertInfoCard>
                )}
                <SyntheticsInfoRow
                  label={<Trans>Liquidation price</Trans>}
                  value={
                    <ValueTransition
                      from={formatLiquidationPriceParts(position.liquidationPrice, {
                        displayDecimals: priceDecimals,
                        visualMultiplier,
                      })}
                      to={
                        activeDecreaseAmounts.isFullClose
                          ? "-"
                          : activeDecreaseAmounts.sizeDeltaUsd > 0n
                            ? formatLiquidationPriceParts(activeNextPositionValues?.nextLiqPrice, {
                                displayDecimals: priceDecimals,
                                visualMultiplier,
                              })
                            : undefined
                      }
                    />
                  }
                />
                <SyntheticsInfoRow
                  label={<Trans>PnL</Trans>}
                  value={
                    <ValueTransition
                      from={formatDeltaUsdParts(activeEstimatedPnl, activeEstimatedPnlPercentage)}
                      to={formatDeltaUsdParts(
                        activeNextPositionValues?.nextPnl,
                        activeNextPositionValues?.nextPnlPercentage
                      )}
                    />
                  }
                />
                <SyntheticsInfoRow
                  label={
                    position.marketInfo?.tradeMath === "gmsol" ? (
                      <Trans>Price impact / fees</Trans>
                    ) : (
                      <Trans>Net price impact / fees</Trans>
                    )
                  }
                  value={
                    activeFees ? (
                      <>
                        <span
                          className={cx({
                            "text-green-text": netPriceImpactAndFeesDisplay.isPriceImpactPositive,
                          })}
                        >
                          {netPriceImpactAndFeesDisplay.formattedPriceImpactPercentage}
                        </span>{" "}
                        /{" "}
                        <span
                          className={cx({
                            "text-green-text": netPriceImpactAndFeesDisplay.isTotalFeePositive,
                          })}
                        >
                          {netPriceImpactAndFeesDisplay.formattedTotalFeePercentage}
                        </span>
                      </>
                    ) : (
                      "-"
                    )
                  }
                />
              </div>
            )}
          </div>
        )}

        <ExpandableRow
          title={t`Execution details`}
          open={executionDetailsOpen}
          onToggle={setExecutionDetailsOpen}
          contentClassName="flex flex-col gap-10"
          wrapped
        >
          <ExitPriceRow
            price={activeTriggerPrice}
            isLong={isLong}
            fees={activeFees}
            sizeDeltaInTokens={activeDecreaseAmounts?.sizeDeltaInTokens}
            indexTokenDecimals={marketInfo?.indexToken.decimals}
            visualMultiplier={visualMultiplier}
          />
          <TradeFeesRow {...(activeFees || {})} feesType="decrease" tradeMath={marketInfo?.tradeMath} />
          <NetworkFeeRow
            executionFee={isGmxAccountExpressUnavailable ? undefined : totalExecutionFee}
            gasPaymentParams={getNetworkFeeGasPaymentParams({
              expressParams,
              tokensData,
              canApproveGasPaymentToken: false,
            })}
            feeSource={feeSource}
          />
          {orderChangeDelay !== undefined && (
            <SyntheticsInfoRow label={t`Takes effect`} value={t`After ${formatOrderChangeDelay(orderChangeDelay)}`} />
          )}
          {breakdownNetPriceImpactEnabled && (
            <SyntheticsInfoRow
              label={t`Stored price impact`}
              value={
                activeNextPositionValues?.nextPendingImpactDeltaUsd !== undefined &&
                position?.pendingImpactUsd !== undefined ? (
                  <ValueTransition
                    from={formatDeltaUsdParts(position?.pendingImpactUsd)}
                    to={formatDeltaUsdParts(activeNextPositionValues?.nextPendingImpactDeltaUsd)}
                  />
                ) : (
                  <DeltaUsdValue deltaUsd={activeNextPositionValues?.nextPendingImpactDeltaUsd} />
                )
              }
              valueClassName="numbers"
            />
          )}
          <SyntheticsInfoRow label={<Trans>Leverage</Trans>} value={leverageValue} />
          <SyntheticsInfoRow
            label={<Trans>Size</Trans>}
            value={
              <ValueTransition
                from={formatUsdParts(position.sizeInUsd)}
                to={formatUsdParts(activeNextPositionValues?.nextSizeUsd)}
              />
            }
          />
          <SyntheticsInfoRow
            label={
              <StandardTooltip
                handle={<Trans>Margin ({collateralToken.symbol})</Trans>}
                content={t`Margin before pending borrow and funding fees`}
              />
            }
            value={
              <ValueTransition
                from={formatUsdParts(position.collateralUsd)}
                to={formatUsdParts(activeNextPositionValues?.nextCollateralUsd)}
              />
            }
          />
        </ExpandableRow>
      </form>
    </Modal>
  );
}

function RemainingPositionWarningCard({ warning }: { warning: TpSlRemainingPositionWarning }) {
  const { isTakeProfitAboveMaxLeverage, isStopLossAboveMaxLeverage, isKeepLeverageFix } = warning;

  return (
    <AlertInfoCard type="warning" hideClose>
      <div className="flex flex-col gap-8">
        <div>
          {isTakeProfitAboveMaxLeverage && isStopLossAboveMaxLeverage ? (
            <Trans>
              At the Take-Profit and Stop-Loss prices, the remaining position would exceed max leverage and the orders
              may not execute.
            </Trans>
          ) : isTakeProfitAboveMaxLeverage ? (
            <Trans>
              At the Take-Profit price, the remaining position would exceed max leverage and the order may not execute.
            </Trans>
          ) : (
            <Trans>
              At the Stop-Loss price, the remaining position would exceed max leverage and the order may not execute.
            </Trans>
          )}
        </div>
        <div>
          {isKeepLeverageFix ? (
            <Trans>Turn off "Keep leverage", close the full position, change the trigger price, or add margin.</Trans>
          ) : (
            <Trans>Close the full position, change the trigger price, or add margin.</Trans>
          )}
        </div>
      </div>
    </AlertInfoCard>
  );
}
