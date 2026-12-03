import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { USD_DECIMALS } from "config/factors";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { calculateDisplayDecimals, formatAmount, formatAmountFree, parseValue } from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";

/** Manual text, a live percentage (including Max), or an exact stored order size before editing. */
export type CloseSizeInputValue =
  | { kind: "manual"; text: string; inTokens: boolean }
  | { kind: "percentage"; percent: number }
  | { kind: "usd"; usd: bigint };

interface UseCloseSizeInputParams {
  positionSizeInUsd: bigint | undefined;
  positionSizeInTokens: bigint | undefined;
  indexTokenDecimals: number;
  indexTokenSymbol: string;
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
  closeSizeLabel: string;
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
  indexTokenDecimals,
  indexTokenSymbol,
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
  const manualInput = value?.kind === "manual" ? value.text : "";
  const initialSizeUsd = value?.kind === "usd" ? value.usd : undefined;
  const localDenominationRef = useRef(value?.kind === "manual" ? value.inTokens : showSizeInTokens);
  const setManualInput = useCallback(
    (text: string, inTokens: boolean) => setValue({ kind: "manual", text, inTokens }),
    [setValue]
  );

  const safeSizeUsd = positionSizeInUsd ?? 0n;
  const safeSizeInTokens = positionSizeInTokens ?? 0n;
  const canShowSizeInTokens = !forceUsd && safeSizeUsd > 0n && safeSizeInTokens > 0n;

  const tokenDisplayDecimals = useMemo(
    () => calculateDisplayDecimals(safeSizeInTokens, indexTokenDecimals),
    [safeSizeInTokens, indexTokenDecimals]
  );

  const closeSizeInput = useMemo(() => {
    if (trackedPercentage !== null) {
      if (showSizeInTokens) {
        const size =
          trackedPercentage >= 100
            ? safeSizeInTokens
            : bigMath.mulDiv(safeSizeInTokens, BigInt(Math.max(0, trackedPercentage)), 100n);
        return formatAmount(size, indexTokenDecimals, tokenDisplayDecimals);
      } else {
        const size =
          trackedPercentage >= 100
            ? safeSizeUsd
            : bigMath.mulDiv(safeSizeUsd, BigInt(Math.max(0, trackedPercentage)), 100n);
        return formatAmount(size, USD_DECIMALS, USD_DISPLAY_DECIMALS);
      }
    }
    if (initialSizeUsd !== undefined) {
      if (showSizeInTokens && safeSizeUsd > 0n) {
        const tokens = bigMath.mulDiv(initialSizeUsd, safeSizeInTokens, safeSizeUsd);
        return formatAmount(tokens, indexTokenDecimals, tokenDisplayDecimals);
      }
      return formatAmountFree(initialSizeUsd, USD_DECIMALS);
    }
    return manualInput;
  }, [
    initialSizeUsd,
    trackedPercentage,
    showSizeInTokens,
    safeSizeUsd,
    safeSizeInTokens,
    indexTokenDecimals,
    tokenDisplayDecimals,
    manualInput,
  ]);

  const closeSizeUsd = useMemo(() => {
    if (trackedPercentage !== null) {
      if (safeSizeUsd === undefined || safeSizeUsd === 0n || trackedPercentage <= 0) return 0n;
      if (trackedPercentage >= 100) return safeSizeUsd;
      return bigMath.mulDiv(safeSizeUsd, BigInt(trackedPercentage), 100n);
    }
    if (initialSizeUsd !== undefined) return initialSizeUsd;
    if (!manualInput) return 0n;

    let result: bigint;

    if (showSizeInTokens) {
      const parsedTokens = parseValue(manualInput, indexTokenDecimals);
      if (parsedTokens === undefined || parsedTokens === 0n || safeSizeInTokens === 0n) return 0n;
      result = bigMath.mulDiv(parsedTokens, safeSizeUsd, safeSizeInTokens);
    } else {
      result = parseValue(manualInput, USD_DECIMALS) ?? 0n;
    }

    // Clamp to max position size to handle display-rounding edge cases.
    // e.g. position size is $2.399... but displays as "$2.40" — entering "2.40"
    // would parse to a value slightly above the actual size and trigger
    // "Max close amount exceeded". We only clamp when the input rounds to the
    // same displayed value as the max in the user's current denomination.
    if (result > safeSizeUsd && safeSizeUsd > 0n) {
      let shouldClamp = false;

      if (showSizeInTokens) {
        const parsedTokens = parseValue(manualInput, indexTokenDecimals);
        if (parsedTokens !== undefined) {
          const formattedMaxTokens = formatAmount(safeSizeInTokens, indexTokenDecimals, tokenDisplayDecimals);
          const formattedInputTokens = formatAmount(parsedTokens, indexTokenDecimals, tokenDisplayDecimals);
          shouldClamp = formattedInputTokens === formattedMaxTokens;
        }
      } else {
        const formattedMax = formatAmount(safeSizeUsd, USD_DECIMALS, USD_DISPLAY_DECIMALS);
        const formattedResult = formatAmount(result, USD_DECIMALS, USD_DISPLAY_DECIMALS);
        shouldClamp = formattedResult === formattedMax;
      }

      if (shouldClamp) {
        result = safeSizeUsd;
      }
    }

    return result;
  }, [
    initialSizeUsd,
    trackedPercentage,
    manualInput,
    showSizeInTokens,
    safeSizeUsd,
    safeSizeInTokens,
    indexTokenDecimals,
    tokenDisplayDecimals,
  ]);

  const closePercentage = useMemo(() => {
    if (trackedPercentage !== null) return trackedPercentage;
    if (!closeSizeInput) return 0;
    const maxSize = showSizeInTokens ? safeSizeInTokens : safeSizeUsd;
    const decimals = showSizeInTokens ? indexTokenDecimals : USD_DECIMALS;
    const parsed = parseValue(closeSizeInput, decimals);
    if (parsed === undefined || parsed <= 0n || maxSize <= 0n) return 0;

    const rawPercentage = Number(bigMath.mulDiv(parsed, 100n, maxSize));
    const clampedPercentage = Math.max(0, rawPercentage);

    return Math.min(100, clampedPercentage);
  }, [trackedPercentage, closeSizeInput, showSizeInTokens, safeSizeUsd, safeSizeInTokens, indexTokenDecimals]);

  const closeSizeLabel = showSizeInTokens ? indexTokenSymbol : "USD";

  const formattedMaxCloseSize = useMemo(() => {
    if (showSizeInTokens) {
      return formatAmount(safeSizeInTokens, indexTokenDecimals, tokenDisplayDecimals);
    }
    return formatAmount(safeSizeUsd, USD_DECIMALS, USD_DISPLAY_DECIMALS);
  }, [showSizeInTokens, safeSizeUsd, safeSizeInTokens, indexTokenDecimals, tokenDisplayDecimals]);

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
    const next = !showSizeInTokens;

    if (initialSizeUsd === undefined && trackedPercentage === null && safeSizeUsd > 0n && safeSizeInTokens > 0n) {
      if (next) {
        const newTokenSize =
          closePercentage >= 100 ? safeSizeInTokens : bigMath.mulDiv(safeSizeInTokens, BigInt(closePercentage), 100n);
        setManualInput(formatAmount(newTokenSize, indexTokenDecimals, tokenDisplayDecimals), true);
      } else {
        const newUsdSize =
          closePercentage >= 100 ? safeSizeUsd : bigMath.mulDiv(safeSizeUsd, BigInt(closePercentage), 100n);
        setManualInput(formatAmount(newUsdSize, USD_DECIMALS, USD_DISPLAY_DECIMALS), false);
      }
    }
    localDenominationRef.current = next;
    setShowSizeInTokens(next);
  }, [
    initialSizeUsd,
    setManualInput,
    showSizeInTokens,
    trackedPercentage,
    closePercentage,
    safeSizeUsd,
    safeSizeInTokens,
    indexTokenDecimals,
    tokenDisplayDecimals,
    setShowSizeInTokens,
  ]);

  // Convert manualInput when denomination changes from another hook instance
  useEffect(() => {
    if (localDenominationRef.current === showSizeInTokens) return;
    localDenominationRef.current = showSizeInTokens;

    if (trackedPercentage !== null || !manualInput) return;

    if (!canShowSizeInTokens) {
      setManualInput("", showSizeInTokens);
      return;
    }

    if (showSizeInTokens) {
      const parsedUsd = parseValue(manualInput, USD_DECIMALS);
      if (parsedUsd !== undefined && parsedUsd > 0n) {
        const tokens = bigMath.mulDiv(parsedUsd, safeSizeInTokens, safeSizeUsd);
        setManualInput(formatAmount(tokens, indexTokenDecimals, tokenDisplayDecimals), true);
      }
    } else {
      const parsedTokens = parseValue(manualInput, indexTokenDecimals);
      if (parsedTokens !== undefined && parsedTokens > 0n) {
        const usd = bigMath.mulDiv(parsedTokens, safeSizeUsd, safeSizeInTokens);
        setManualInput(formatAmount(usd, USD_DECIMALS, USD_DISPLAY_DECIMALS), false);
      }
    }
  }, [
    setManualInput,
    canShowSizeInTokens,
    showSizeInTokens,
    trackedPercentage,
    manualInput,
    safeSizeUsd,
    safeSizeInTokens,
    indexTokenDecimals,
    tokenDisplayDecimals,
  ]);

  const setMaxCloseSize = useCallback(() => handleSliderChange(100), [handleSliderChange]);
  const setFromUsd = useCallback((usd: bigint) => setValue({ kind: "usd", usd }), [setValue]);
  const reset = useCallback(() => {
    const percent = initialPercentageRef.current;
    if (percent !== undefined) handleSliderChange(percent);
    else setManualInput("", localDenominationRef.current);
  }, [handleSliderChange, setManualInput]);

  return {
    closeSizeInput,
    closeSizeUsd,
    closePercentage,
    showSizeInTokens,
    closeSizeLabel,
    formattedMaxCloseSize,
    handleInputChange,
    handleSliderChange,
    handleSizeToggle,
    setMaxCloseSize,
    setFromUsd,
    reset,
  };
}
