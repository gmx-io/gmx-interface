import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { USD_DECIMALS } from "config/factors";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { calculateDisplayDecimals, expandDecimals, formatAmount, formatAmountFree, parseValue } from "lib/numbers";
import { getTokenVisualMultiplier } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import type { Token } from "sdk/utils/tokens/types";

/** Manual text, a live percentage (including Max), or an exact stored order size before editing. */
export type CloseSizeInputValue =
  | { kind: "manual"; text: string; inTokens: boolean }
  | { kind: "percentage"; percent: number }
  | { kind: "usd"; usd: bigint };

interface UseCloseSizeInputParams {
  positionSizeInUsd: bigint | undefined;
  positionSizeInTokens: bigint | undefined;
  indexToken: Token | undefined;
  initialPercentage?: number;
  forceUsd?: boolean;
  onCloseSizeUsdChange?: (usdString: string) => void;
  inputState?: { value: CloseSizeInputValue | undefined; onChange: (value: CloseSizeInputValue) => void };
}

interface UseCloseSizeInputReturn {
  closeSizeInput: string;
  closeSizeUsd: bigint;
  closePercentage: number;
  showSizeInTokens: boolean;
  tokenLabel: string;
  inputDecimals: number;
  formattedMaxCloseSize: string;
  handleInputChange: (e: ChangeEvent<HTMLInputElement>) => void;
  handleSliderChange: (percent: number) => void;
  handleSizeToggle: () => void;
  setMaxCloseSize: () => void;
  setFromUsd: (usd: bigint) => void;
  reset: () => void;
}

const USD_DISPLAY_DECIMALS = 2;

export function useCloseSizeInput({
  positionSizeInUsd,
  positionSizeInTokens,
  indexToken,
  initialPercentage,
  forceUsd = false,
  onCloseSizeUsdChange,
  inputState,
}: UseCloseSizeInputParams): UseCloseSizeInputReturn {
  const { showCloseSizeInTokens, setShowCloseSizeInTokens: setShowSizeInTokens } = useSettings();

  const showSizeInTokens = !forceUsd && showCloseSizeInTokens;

  const initialPercentageRef = useRef(initialPercentage);
  const [localValue, setLocalValue] = useState<CloseSizeInputValue>();
  const value = inputState ? inputState.value : localValue;
  const setValue = inputState?.onChange ?? setLocalValue;
  const trackedPercentage = value
    ? value.kind === "percentage"
      ? value.percent
      : null
    : initialPercentageRef.current ?? null;
  const manualInput = value?.kind === "manual" ? value : undefined;
  const initialSizeUsd = value?.kind === "usd" ? value.usd : undefined;
  const setManualInput = useCallback(
    (text: string, inTokens: boolean) => setValue({ kind: "manual", text, inTokens }),
    [setValue]
  );

  const safeSizeUsd = positionSizeInUsd ?? 0n;
  const safeSizeInTokens = positionSizeInTokens ?? 0n;
  const canShowSizeInTokens = !forceUsd && safeSizeUsd > 0n && safeSizeInTokens > 0n;

  const tokenDecimals = indexToken?.decimals ?? 18;
  const multiplier = indexToken?.visualMultiplier ?? 1;
  const extraDecimals = Math.ceil(Math.log10(multiplier));
  const marketDecimals = tokenDecimals + extraDecimals;
  const inputScale = expandDecimals(1, extraDecimals);
  const inputDecimals = showSizeInTokens ? marketDecimals : USD_DECIMALS;
  const tokenLabel = indexToken ? `${getTokenVisualMultiplier(indexToken)}${indexToken.symbol}` : "";
  const toMarketAmount = useCallback(
    (rawTokens: bigint) => bigMath.mulDiv(rawTokens, inputScale, BigInt(multiplier)),
    [multiplier, inputScale]
  );
  const displayDecimals = calculateDisplayDecimals(toMarketAmount(safeSizeInTokens), marketDecimals);

  const formatTokenSize = useCallback(
    (rawTokens: bigint) => formatAmount(toMarketAmount(rawTokens), marketDecimals, displayDecimals),
    [toMarketAmount, marketDecimals, displayDecimals]
  );
  const parseTokenSize = useCallback(
    (input: string) => bigMath.mulDiv(parseValue(input, marketDecimals) ?? 0n, BigInt(multiplier), inputScale),
    [marketDecimals, multiplier, inputScale]
  );

  const closeSizeUsd = useMemo(() => {
    if (trackedPercentage !== null) {
      if (safeSizeUsd === 0n || trackedPercentage <= 0) return 0n;
      if (trackedPercentage >= 100) return safeSizeUsd;
      return bigMath.mulDiv(safeSizeUsd, BigInt(trackedPercentage), 100n);
    }
    if (initialSizeUsd !== undefined) return initialSizeUsd;
    if (!manualInput?.text) return 0n;

    if (manualInput.inTokens) {
      const parsedTokens = parseTokenSize(manualInput.text);
      if (!canShowSizeInTokens || parsedTokens === 0n) return 0n;
      const displayedMax = formatTokenSize(safeSizeInTokens);
      if (parsedTokens === parseTokenSize(displayedMax)) return safeSizeUsd;
      const result = bigMath.mulDiv(parsedTokens, safeSizeUsd, safeSizeInTokens);
      // Only clamp excess input that rounds to the displayed Max in its original denomination.
      if (result > safeSizeUsd && formatTokenSize(parsedTokens) === displayedMax) {
        return safeSizeUsd;
      }
      return result;
    }

    const result = parseValue(manualInput.text, USD_DECIMALS) ?? 0n;
    const displayedMax = formatAmount(safeSizeUsd, USD_DECIMALS, USD_DISPLAY_DECIMALS);
    if (result === parseValue(displayedMax, USD_DECIMALS)) return safeSizeUsd;
    if (
      safeSizeUsd > 0n &&
      result > safeSizeUsd &&
      formatAmount(result, USD_DECIMALS, USD_DISPLAY_DECIMALS) === displayedMax
    ) {
      return safeSizeUsd;
    }
    return result;
  }, [
    initialSizeUsd,
    trackedPercentage,
    manualInput,
    safeSizeUsd,
    safeSizeInTokens,
    formatTokenSize,
    parseTokenSize,
    canShowSizeInTokens,
  ]);

  const closeSizeInput = useMemo(() => {
    if (trackedPercentage !== null) {
      if (showSizeInTokens) {
        const size =
          trackedPercentage >= 100
            ? safeSizeInTokens
            : bigMath.mulDiv(safeSizeInTokens, BigInt(Math.max(0, trackedPercentage)), 100n);
        return formatTokenSize(size);
      } else {
        const size =
          trackedPercentage >= 100
            ? safeSizeUsd
            : bigMath.mulDiv(safeSizeUsd, BigInt(Math.max(0, trackedPercentage)), 100n);
        return formatAmount(size, USD_DECIMALS, USD_DISPLAY_DECIMALS);
      }
    }
    if (manualInput?.inTokens === showSizeInTokens) return manualInput.text;
    if (initialSizeUsd === undefined && (!manualInput?.text || !canShowSizeInTokens)) return "";
    if (showSizeInTokens && safeSizeUsd > 0n) {
      return formatTokenSize(bigMath.mulDiv(closeSizeUsd, safeSizeInTokens, safeSizeUsd));
    }
    return formatAmount(closeSizeUsd, USD_DECIMALS, USD_DISPLAY_DECIMALS);
  }, [
    trackedPercentage,
    showSizeInTokens,
    safeSizeInTokens,
    safeSizeUsd,
    formatTokenSize,
    manualInput,
    initialSizeUsd,
    canShowSizeInTokens,
    closeSizeUsd,
  ]);

  const closePercentage = useMemo(() => {
    if (trackedPercentage !== null) return trackedPercentage;
    if (safeSizeUsd <= 0n || closeSizeUsd <= 0n) return 0;
    return Math.min(100, Number(bigMath.mulDiv(closeSizeUsd, 100n, safeSizeUsd)));
  }, [trackedPercentage, closeSizeUsd, safeSizeUsd]);

  const formattedMaxCloseSize = useMemo(() => {
    if (showSizeInTokens) {
      return formatTokenSize(safeSizeInTokens);
    }
    return formatAmount(safeSizeUsd, USD_DECIMALS, USD_DISPLAY_DECIMALS);
  }, [showSizeInTokens, safeSizeUsd, safeSizeInTokens, formatTokenSize]);

  const onCloseSizeUsdChangeRef = useRef(onCloseSizeUsdChange);
  onCloseSizeUsdChangeRef.current = onCloseSizeUsdChange;
  useEffect(() => {
    onCloseSizeUsdChangeRef.current?.(formatAmountFree(closeSizeUsd, USD_DECIMALS));
  }, [closeSizeUsd]);

  const handleInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => setManualInput(e.target.value, showSizeInTokens),
    [setManualInput, showSizeInTokens]
  );

  const handleSliderChange = useCallback((percent: number) => setValue({ kind: "percentage", percent }), [setValue]);

  const handleSizeToggle = useCallback(() => {
    setShowSizeInTokens(!showSizeInTokens);
  }, [setShowSizeInTokens, showSizeInTokens]);

  useEffect(() => {
    if (manualInput?.inTokens && !canShowSizeInTokens) {
      setManualInput("", false);
    }
  }, [canShowSizeInTokens, manualInput, setManualInput]);

  const setMaxCloseSize = useCallback(() => handleSliderChange(100), [handleSliderChange]);
  const setFromUsd = useCallback((usd: bigint) => setValue({ kind: "usd", usd }), [setValue]);
  const reset = useCallback(() => {
    const percent = initialPercentageRef.current;
    if (percent !== undefined) handleSliderChange(percent);
    else setManualInput("", false);
  }, [handleSliderChange, setManualInput]);

  return {
    closeSizeInput,
    closeSizeUsd,
    closePercentage,
    showSizeInTokens,
    tokenLabel,
    inputDecimals,
    formattedMaxCloseSize,
    handleInputChange,
    handleSliderChange,
    handleSizeToggle,
    setMaxCloseSize,
    setFromUsd,
    reset,
  };
}
