import { useCallback, useEffect, useMemo, useRef } from "react";

import {
  makeSelectPositionConstants,
  selectProDiscountFactor,
  selectFeeDiscountFactor,
  selectUiFeeFactor,
  selectUserReferralInfo,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectIsLeverageSliderEnabled } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { selectSelectedMarketVisualMultiplier } from "context/SyntheticsStateContext/selectors/statsSelectors";
import {
  selectTradeboxFromToken,
  selectTradeboxFromTokenAmount,
  selectTradeboxIncreasePositionAmounts,
  selectTradeboxLiquidity,
  selectTradeboxExistingPositionForPreview,
  selectTradeboxMarkPrice,
  selectTradeboxToToken,
  selectTradeboxToTokenAmount,
  selectTradeboxTradeFlags,
  selectTradeboxState,
  selectTradeboxTriggerPrice,
  selectTradeboxTwapIncreaseSequenceParams,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import {
  calcMaxSizeDeltaInUsdByLeverage,
  getAvailableTradeQuote,
  calcSizeAmountByPercentage,
  calcSizePercentage,
} from "domain/synthetics/trade";
import { formatAmountFree, removeTrailingZeros } from "lib/numbers";
import { OrderType } from "sdk/utils/orders/types";
import { getIncreaseEvaluationIndexPrice } from "sdk/utils/prices";
import { convertToUsd } from "sdk/utils/tokens";
import { getIncreaseCollateralFeeUsd } from "sdk/utils/trade/increase";

import { SizeDisplayMode } from "./SizeField";
import { TOKEN_INPUT_DISPLAY_DECIMALS } from "./useSizeConversion";

type Params = {
  sizeDisplayMode: SizeDisplayMode;
  canConvert: boolean;
  maxAvailableAmount: bigint;
  tokensToUsd: (tokensValue: string) => string;
  setSizeInputValue: (value: string) => void;
  setToTokenInputValue: (value: string, resetPriceImpact: boolean) => void;
};

export function useTradeboxManualLeverageSizeSlider({
  sizeDisplayMode,
  canConvert,
  maxAvailableAmount,
  tokensToUsd,
  setSizeInputValue,
  setToTokenInputValue,
}: Params) {
  const fromToken = useSelector(selectTradeboxFromToken);
  const toToken = useSelector(selectTradeboxToToken);
  const marketVisualMultiplier = useSelector(selectSelectedMarketVisualMultiplier);
  const tradeFlags = useSelector(selectTradeboxTradeFlags);
  const markPrice = useSelector(selectTradeboxMarkPrice);
  const fromTokenAmount = useSelector(selectTradeboxFromTokenAmount);
  const toTokenAmount = useSelector(selectTradeboxToTokenAmount);
  const isLeverageSliderEnabled = useSelector(selectIsLeverageSliderEnabled);
  const { marketInfo, collateralToken } = useSelector(selectTradeboxState);
  const { longLiquidity, shortLiquidity } = useSelector(selectTradeboxLiquidity);
  const existingPosition = useSelector(selectTradeboxExistingPositionForPreview);
  const triggerPrice = useSelector(selectTradeboxTriggerPrice);
  const increaseAmounts = useSelector(selectTradeboxIncreasePositionAmounts);
  const { minCollateralUsd } = useSelector(makeSelectPositionConstants(marketInfo?.marketTokenAddress));
  const userReferralInfo = useSelector(selectUserReferralInfo);
  const proDiscountFactor = useSelector(selectProDiscountFactor);
  const feeDiscountFactor = useSelector(selectFeeDiscountFactor);
  const uiFeeFactor = useSelector(selectUiFeeFactor);
  const twap = useSelector(selectTradeboxTwapIncreaseSequenceParams);

  const lastInteractionRef = useRef<"slider" | "field">("field");
  const fixedPercentageRef = useRef<number>(0);

  const markFieldInteraction = useCallback(() => {
    lastInteractionRef.current = "field";
  }, []);

  const applySizeByIndexTokenAmount = useCallback(
    (indexTokenAmount: bigint, shouldResetPriceImpact: boolean) => {
      if (!toToken) return;

      const amount = formatAmountFree(
        indexTokenAmount,
        toToken.decimals,
        TOKEN_INPUT_DISPLAY_DECIMALS,
        marketVisualMultiplier ?? undefined
      );
      const formatted = amount === "0" ? "" : String(removeTrailingZeros(amount));

      setToTokenInputValue(formatted, shouldResetPriceImpact);

      if (sizeDisplayMode === "usd") {
        setSizeInputValue(canConvert ? tokensToUsd(formatted) : "");
      } else {
        setSizeInputValue(formatted);
      }
    },
    [canConvert, marketVisualMultiplier, setSizeInputValue, setToTokenInputValue, sizeDisplayMode, toToken, tokensToUsd]
  );

  const maxSizeByMarginInTokens = useMemo(() => {
    if (
      isLeverageSliderEnabled ||
      !tradeFlags.isIncrease ||
      !toToken ||
      !fromToken ||
      !marketInfo ||
      markPrice === undefined ||
      fromTokenAmount <= 0n
    ) {
      return undefined;
    }

    const initialCollateralUsd = convertToUsd(fromTokenAmount, fromToken.decimals, fromToken.prices.minPrice) ?? 0n;

    const baseCollateralUsd =
      increaseAmounts && collateralToken
        ? increaseAmounts.collateralDeltaUsd +
          getIncreaseCollateralFeeUsd({
            marketInfo,
            collateralToken,
            collateralPrice: increaseAmounts.collateralPrice,
            feeUsd: increaseAmounts.positionFeeUsd,
          }) +
          increaseAmounts.uiFeeUsd
        : undefined;

    return getAvailableTradeQuote(marketInfo.tradeMath, () =>
      calcMaxSizeDeltaInUsdByLeverage({
        marketInfo,
        initialCollateralUsd,
        baseCollateralUsd,
        markPrice,
        toTokenDecimals: toToken.decimals,
        isLong: tradeFlags.isLong,
        longLiquidity,
        shortLiquidity,
        existingPosition: existingPosition ?? undefined,
        collateralToken,
        minCollateralUsd,
        userReferralInfo,
        proDiscountFactor,
        feeDiscountFactor,
        uiFeeFactor,
        indexPriceForEvaluation: getIncreaseEvaluationIndexPrice({
          orderType: increaseAmounts?.limitOrderType ?? OrderType.MarketIncrease,
          triggerPrice,
        }),
        twap,
      })
    );
  }, [
    collateralToken,
    existingPosition,
    fromToken,
    fromTokenAmount,
    increaseAmounts,
    isLeverageSliderEnabled,
    longLiquidity,
    markPrice,
    marketInfo,
    minCollateralUsd,
    shortLiquidity,
    toToken,
    tradeFlags.isIncrease,
    tradeFlags.isLong,
    triggerPrice,
    uiFeeFactor,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    twap,
  ]);

  const sizePercentage = useMemo(
    () => calcSizePercentage(toTokenAmount, maxSizeByMarginInTokens),
    [maxSizeByMarginInTokens, toTokenAmount]
  );

  const handleSizePercentageChange = useCallback(
    (percentage: number) => {
      const indexTokenAmount = calcSizeAmountByPercentage(percentage, maxSizeByMarginInTokens);
      if (indexTokenAmount === undefined) return;

      lastInteractionRef.current = "slider";
      fixedPercentageRef.current = percentage;
      applySizeByIndexTokenAmount(indexTokenAmount, true);
    },
    [applySizeByIndexTokenAmount, maxSizeByMarginInTokens]
  );

  // When slider was last used, keep the size field in sync with the fixed percentage
  useEffect(() => {
    if (isLeverageSliderEnabled) return;
    if (lastInteractionRef.current !== "slider") return;

    const indexTokenAmount = calcSizeAmountByPercentage(fixedPercentageRef.current, maxSizeByMarginInTokens);
    if (indexTokenAmount === undefined) return;

    applySizeByIndexTokenAmount(indexTokenAmount, false);
  }, [isLeverageSliderEnabled, maxSizeByMarginInTokens, applySizeByIndexTokenAmount]);

  const isSizeSliderDisabled =
    tradeFlags.isIncrease &&
    (maxAvailableAmount <= 0n || (!isLeverageSliderEnabled && maxSizeByMarginInTokens === undefined));

  return {
    isLeverageSliderEnabled,
    isSizeSliderDisabled,
    sizePercentage,
    handleSizePercentageChange,
    markFieldInteraction,
  };
}
