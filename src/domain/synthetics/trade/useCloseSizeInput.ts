import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { USD_DECIMALS } from "config/factors";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { calculateDisplayDecimals, expandDecimals, formatAmount, formatAmountFree, parseValue } from "lib/numbers";
import { getTokenVisualMultiplier } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import type { Token } from "sdk/utils/tokens/types";

interface UseCloseSizeInputParams {
  positionSizeInUsd: bigint | undefined;
  positionSizeInTokens: bigint | undefined;
  indexToken: Token | undefined;
  initialPercentage?: number;
  forceUsd?: boolean;
  onCloseSizeUsdChange?: (usdString: string) => void;
}

interface UseCloseSizeInputReturn {
  closeSizeInput: string;
  closeSizeUsd: bigint;
  closePercentage: number;
  isMaxSelected: boolean;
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
}: UseCloseSizeInputParams): UseCloseSizeInputReturn {
  const { showCloseSizeInTokens, setShowCloseSizeInTokens: setShowSizeInTokens } = useSettings();

  const showSizeInTokens = !forceUsd && showCloseSizeInTokens;

  const [trackedPercentage, setTrackedPercentage] = useState<number | null>(initialPercentage ?? null);
  const [manualInput, setManualInput] = useState<{ value: string; inTokens: boolean }>();
  // The token-denominated display may be rounded. Keep the stored order size until the user edits it.
  const [initialSizeUsd, setInitialSizeUsd] = useState<bigint>();

  const initialPercentageRef = useRef(initialPercentage);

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
      if (safeSizeUsd === undefined || safeSizeUsd === 0n || trackedPercentage <= 0) return 0n;
      if (trackedPercentage >= 100) return safeSizeUsd;
      return bigMath.mulDiv(safeSizeUsd, BigInt(trackedPercentage), 100n);
    }
    if (initialSizeUsd !== undefined) return initialSizeUsd;
    if (!manualInput?.value) return 0n;

    let result: bigint;

    if (manualInput.inTokens) {
      const parsedTokens = parseTokenSize(manualInput.value);
      if (!canShowSizeInTokens || parsedTokens === 0n) return 0n;
      result = bigMath.mulDiv(parsedTokens, safeSizeUsd, safeSizeInTokens);
    } else {
      result = parseValue(manualInput.value, USD_DECIMALS) ?? 0n;
    }

    // Clamp to max position size to handle display-rounding edge cases.
    // e.g. position size is $2.399... but displays as "$2.40" — entering "2.40"
    // would parse to a value slightly above the actual size and trigger
    // "Max close amount exceeded". We only clamp when the input rounds to the
    // same displayed value as the max in the user's current denomination.
    if (result > safeSizeUsd && safeSizeUsd > 0n) {
      let shouldClamp = false;

      if (manualInput.inTokens) {
        const parsedTokens = parseTokenSize(manualInput.value);
        shouldClamp = formatTokenSize(parsedTokens) === formatTokenSize(safeSizeInTokens);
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
    if (manualInput?.inTokens === showSizeInTokens) return manualInput.value;
    if (initialSizeUsd === undefined && (!manualInput?.value || !canShowSizeInTokens)) return "";
    if (showSizeInTokens && safeSizeUsd > 0n) {
      return formatTokenSize(bigMath.mulDiv(closeSizeUsd, safeSizeInTokens, safeSizeUsd));
    }
    return initialSizeUsd === undefined
      ? formatAmount(closeSizeUsd, USD_DECIMALS, USD_DISPLAY_DECIMALS)
      : formatAmountFree(initialSizeUsd, USD_DECIMALS);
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
    (e: ChangeEvent<HTMLInputElement>) => {
      setInitialSizeUsd(undefined);
      setTrackedPercentage(null);
      setManualInput({ value: e.target.value, inTokens: showSizeInTokens });
    },
    [showSizeInTokens]
  );

  const handleSliderChange = useCallback((percent: number) => {
    setTrackedPercentage(percent);
  }, []);

  const handleSizeToggle = useCallback(() => {
    setShowSizeInTokens(!showSizeInTokens);
  }, [setShowSizeInTokens, showSizeInTokens]);

  useEffect(() => {
    if (manualInput?.inTokens && !canShowSizeInTokens) {
      setManualInput(undefined);
    }
  }, [canShowSizeInTokens, manualInput]);

  const setMaxCloseSize = useCallback(() => {
    setTrackedPercentage(100);
  }, []);

  const setFromUsd = useCallback((usd: bigint) => {
    setInitialSizeUsd(usd);
    setTrackedPercentage(null);
    setManualInput(undefined);
  }, []);

  const reset = useCallback(() => {
    setInitialSizeUsd(undefined);
    const ip = initialPercentageRef.current;
    if (ip !== undefined) {
      setTrackedPercentage(ip);
    } else {
      setTrackedPercentage(null);
      setManualInput(undefined);
    }
  }, []);

  return {
    closeSizeInput,
    closeSizeUsd,
    closePercentage,
    isMaxSelected: trackedPercentage === 100,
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
