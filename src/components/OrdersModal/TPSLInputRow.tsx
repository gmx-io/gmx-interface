import { FloatingPortal, autoUpdate, flip, offset, shift, useFloating } from "@floating-ui/react";
import { Popover } from "@headlessui/react";
import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import { ChangeEvent, RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { USD_DECIMALS } from "config/factors";
import { getCappedTpSlEstimatedPnl, getCappedTpSlLossUsd, getTpSlCollateralUsdAtPrice } from "domain/tpsl/utils";
import { calculateDisplayDecimals, expandDecimals, formatAmount, parseValue, removeTrailingZeros } from "lib/numbers";
import { usePrevious } from "lib/usePrevious";
import { bigMath } from "sdk/utils/bigmath";

import NumberInput from "components/NumberInput/NumberInput";
import { DeltaUsdValue } from "components/NumericValue/DeltaUsdValue";
import { UsdPriceValue } from "components/NumericValue/UsdPriceValue";
import StandardTooltip from "components/Tooltip/StandardTooltip";

import ChevronDownIcon from "img/ic_chevron_down.svg?react";

export type TPSLDisplayMode = "percentage" | "usd";

type PositionData = {
  sizeInTokens: bigint;
  positionSizeInTokens: bigint;
  collateralUsd: bigint;
  collateralAmountInIndexTokens?: bigint;
  entryPrice: bigint;
  referencePrice?: bigint;
  liquidationPrice?: bigint;
  isLong: boolean;
  indexTokenDecimals: number;
  visualMultiplier?: number;
};

type Props = {
  type: "takeProfit" | "stopLoss";
  priceValue: string;
  onPriceChange: (value: string, error?: string) => void;
  positionData: PositionData;
  priceError?: string;
  priceWarning?: string;
  variant?: "compact" | "full";
  defaultDisplayMode?: TPSLDisplayMode;
  estimatedPnl?: {
    pnlUsd: bigint;
    pnlPercentage?: bigint;
  };
  carryOverKey?: string;
  existingOrderKey?: string;
  /** A new value clears the typed Gain/Loss, which would refill the price otherwise */
  clearedEntryId?: string;
  /** Shows an empty row, while the typed values keep following the position */
  isHidden?: boolean;
  /** The trader typed in the row; `onPriceChange` also fires when a kept Gain/Loss refills the price */
  onInput?: () => void;
  isDisabled?: boolean;
};

export function TPSLInputRow({
  type,
  priceValue,
  onPriceChange,
  positionData,
  priceError,
  priceWarning,
  variant = "compact",
  defaultDisplayMode = "percentage",
  estimatedPnl: estimatedPnlProp,
  carryOverKey,
  existingOrderKey,
  clearedEntryId,
  isHidden = false,
  onInput,
  isDisabled = false,
}: Props) {
  const priceInputRef = useRef<HTMLInputElement>(null);
  const secondInputRef = useRef<HTMLInputElement>(null);
  const displayModePopoverReferenceRef = useRef<HTMLDivElement | null>(null);
  const [displayMode, setDisplayMode] = useState<TPSLDisplayMode>(defaultDisplayMode);
  const [lastEditedField, setLastEditedField] = useState<"price" | "gainLoss" | undefined>(undefined);
  const [gainLossInputValue, setGainLossInputValue] = useState<string>("");

  const {
    sizeInTokens,
    positionSizeInTokens,
    collateralUsd,
    collateralAmountInIndexTokens,
    entryPrice,
    referencePrice,
    liquidationPrice,
    isLong,
    indexTokenDecimals,
    visualMultiplier = 1,
  } = positionData;
  const priceReference = referencePrice ?? entryPrice;
  const pnlReferencePrice = entryPrice > 0n ? entryPrice : priceReference;
  const tokenPrecision = expandDecimals(1, indexTokenDecimals);

  const getCollateralUsdForPnl = useCallback(
    (price: bigint | undefined) =>
      getTpSlCollateralUsdAtPrice({ collateralUsd, collateralAmountInIndexTokens, indexTokenDecimals, price }),
    [collateralAmountInIndexTokens, collateralUsd, indexTokenDecimals]
  );

  const isStopLoss = type === "stopLoss";
  const priceLabel = isStopLoss ? t`SL price` : t`TP price`;
  const secondLabel = isStopLoss ? t`Loss` : t`Gain`;

  const effectiveLiquidationPrice = useMemo(() => {
    if (liquidationPrice === undefined || liquidationPrice === 0n) return undefined;
    if (entryPrice === 0n) return undefined;
    const priceRange = isLong ? entryPrice - liquidationPrice : liquidationPrice - entryPrice;
    if (priceRange <= 0n) return undefined;
    const buffer = bigMath.mulDiv(priceRange, 100n, 10000n);
    if (isLong) {
      return liquidationPrice + buffer;
    } else {
      return liquidationPrice - buffer;
    }
  }, [liquidationPrice, entryPrice, isLong]);

  const currentPriceValue = useMemo(() => {
    if (!priceValue) return undefined;
    const parsed = parseValue(priceValue, USD_DECIMALS);
    return parsed === undefined ? undefined : parsed / BigInt(visualMultiplier);
  }, [priceValue, visualMultiplier]);

  const clampPriceForStopLoss = useCallback(
    (price: bigint): bigint => {
      if (!isStopLoss || effectiveLiquidationPrice === undefined) return price;
      const isBeyondLiquidation = isLong ? price <= effectiveLiquidationPrice : price >= effectiveLiquidationPrice;
      return isBeyondLiquidation ? effectiveLiquidationPrice : price;
    },
    [effectiveLiquidationPrice, isLong, isStopLoss]
  );

  const getPriceDiff = useCallback(
    (price: bigint) => (isLong ? price - pnlReferencePrice : pnlReferencePrice - price),
    [isLong, pnlReferencePrice]
  );

  const getPnlUsdForPrice = useCallback(
    (price: bigint) => bigMath.mulDiv(getPriceDiff(price), sizeInTokens, tokenPrecision),
    [getPriceDiff, sizeInTokens, tokenPrecision]
  );

  const calculatePriceFromPnlUsd = useCallback(
    (targetPnlUsd: bigint): bigint | undefined => {
      if (sizeInTokens === 0n || pnlReferencePrice === 0n) return undefined;

      const absPnl = bigMath.abs(targetPnlUsd);
      const positionValueUsd = bigMath.mulDiv(pnlReferencePrice, sizeInTokens, tokenPrecision);
      if (positionValueUsd === 0n) return undefined;

      const targetPositionValueUsd = isLong
        ? isStopLoss
          ? positionValueUsd - absPnl
          : positionValueUsd + absPnl
        : isStopLoss
          ? positionValueUsd + absPnl
          : positionValueUsd - absPnl;

      if (targetPositionValueUsd <= 0n) return 0n;

      return bigMath.mulDiv(targetPositionValueUsd, tokenPrecision, sizeInTokens);
    },
    [isLong, isStopLoss, pnlReferencePrice, sizeInTokens, tokenPrecision]
  );

  const calculatePriceFromPnlPercentage = useCallback(
    (targetPnlPercentage: bigint): bigint | undefined => {
      if (targetPnlPercentage <= 0n) return undefined;

      if (collateralAmountInIndexTokens !== undefined) {
        if (sizeInTokens === 0n || pnlReferencePrice === 0n) return undefined;

        if (collateralAmountInIndexTokens !== 0n) {
          const signedTargetPnlPercentage = isStopLoss ? -targetPnlPercentage : targetPnlPercentage;
          const percentageTerm = bigMath.mulDiv(collateralAmountInIndexTokens, signedTargetPnlPercentage, 10000n);
          const denominator = isLong ? sizeInTokens - percentageTerm : sizeInTokens + percentageTerm;

          if (denominator <= 0n) return 0n;

          const price = bigMath.mulDiv(pnlReferencePrice, sizeInTokens, denominator);
          return clampPriceForStopLoss(price);
        }
      }

      const pnlCollateralUsd = getCollateralUsdForPnl(undefined);
      if (pnlCollateralUsd === 0n) return undefined;

      const targetPnlUsd = bigMath.mulDiv(pnlCollateralUsd, targetPnlPercentage, 10000n);
      const price = calculatePriceFromPnlUsd(targetPnlUsd);
      if (price === undefined || price === 0n) return price;

      return clampPriceForStopLoss(price);
    },
    [
      calculatePriceFromPnlUsd,
      clampPriceForStopLoss,
      collateralAmountInIndexTokens,
      getCollateralUsdForPnl,
      isLong,
      isStopLoss,
      pnlReferencePrice,
      sizeInTokens,
    ]
  );

  const formatPrice = useCallback(
    (price: bigint): string => {
      const displayDecimals = calculateDisplayDecimals(price, USD_DECIMALS, visualMultiplier);
      return String(
        removeTrailingZeros(formatAmount(price, USD_DECIMALS, displayDecimals, undefined, undefined, visualMultiplier))
      );
    },
    [visualMultiplier]
  );

  const formatGainLossValue = useCallback(
    (mode: TPSLDisplayMode): string => {
      if (currentPriceValue === undefined || currentPriceValue === 0n) return "";
      if (sizeInTokens === 0n || pnlReferencePrice === 0n) return "";

      if (mode === "percentage") {
        const pnlCollateralUsd = getCollateralUsdForPnl(currentPriceValue);
        if (pnlCollateralUsd > 0n) {
          const pnlUsd = getCappedTpSlLossUsd({
            pnlUsd: getPnlUsdForPrice(currentPriceValue),
            collateralUsd: pnlCollateralUsd,
            triggerPrice: currentPriceValue,
            liquidationPrice,
            isLong,
          });
          const percentage = bigMath.mulDiv(bigMath.abs(pnlUsd), 10000n, pnlCollateralUsd);
          return String(removeTrailingZeros(formatAmount(percentage, 2, 2)));
        }
      } else {
        const pnlUsd = getCappedTpSlLossUsd({
          pnlUsd: getPnlUsdForPrice(currentPriceValue),
          collateralUsd: getCollateralUsdForPnl(currentPriceValue),
          triggerPrice: currentPriceValue,
          liquidationPrice,
          isLong,
        });
        return String(removeTrailingZeros(formatAmount(bigMath.abs(pnlUsd), USD_DECIMALS, 2)));
      }
      return "";
    },
    [
      currentPriceValue,
      getCollateralUsdForPnl,
      getPnlUsdForPrice,
      liquidationPrice,
      isLong,
      sizeInTokens,
      pnlReferencePrice,
    ]
  );

  const calculatePriceFromGainLoss = useCallback(
    (value: string, mode: TPSLDisplayMode): { price: string; error?: string; isClamped?: boolean } | undefined => {
      if (!value) return undefined;

      const unreachable = { price: "", error: isStopLoss ? t`Max loss exceeded` : t`Max gain exceeded` };
      const decimals = mode === "percentage" ? 2 : USD_DECIMALS;
      const parsed = parseValue(value, decimals);
      if (parsed === undefined) return unreachable;
      if (parsed <= 0n) return { price: "", error: t`Enter an amount` };

      const calculateFn = mode === "percentage" ? calculatePriceFromPnlPercentage : calculatePriceFromPnlUsd;
      const price = calculateFn(parsed);
      if (price === undefined) return undefined;

      const isPartialClose = sizeInTokens < positionSizeInTokens;
      const isLiquidatedFirst = clampPriceForStopLoss(price) === effectiveLiquidationPrice;
      if (price <= 0n || (isPartialClose && isLiquidatedFirst)) return unreachable;

      return { price: formatPrice(price), isClamped: mode === "percentage" && isLiquidatedFirst };
    },
    [
      calculatePriceFromPnlPercentage,
      calculatePriceFromPnlUsd,
      clampPriceForStopLoss,
      effectiveLiquidationPrice,
      formatPrice,
      isStopLoss,
      positionSizeInTokens,
      sizeInTokens,
    ]
  );

  useEffect(() => {
    if (lastEditedField === "price") return;
    const next = calculatePriceFromGainLoss(gainLossInputValue, displayMode);
    const isPriceChanged = next !== undefined && next.price !== priceValue;
    const isErrorChanged = !priceValue && next?.error !== priceError;
    if (isPriceChanged || isErrorChanged) {
      onPriceChange(next?.price ?? "", next?.error);
    }
  }, [
    lastEditedField,
    gainLossInputValue,
    displayMode,
    calculatePriceFromGainLoss,
    onPriceChange,
    priceValue,
    priceError,
  ]);

  const handlePriceChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      onInput?.();
      setLastEditedField("price");
      setGainLossInputValue("");
      onPriceChange(e.target.value);
    },
    [onInput, onPriceChange]
  );

  const handleGainLossChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      onInput?.();
      const value = e.target.value;
      setLastEditedField("gainLoss");
      setGainLossInputValue(value);
      const next = calculatePriceFromGainLoss(value, displayMode);
      onPriceChange(next?.price ?? "", next?.error);
    },
    [onInput, displayMode, calculatePriceFromGainLoss, onPriceChange]
  );

  const secondFieldValue = useMemo(() => {
    if (lastEditedField === "gainLoss") {
      return gainLossInputValue;
    }
    if (priceError) {
      return "";
    }
    return formatGainLossValue(displayMode);
  }, [lastEditedField, gainLossInputValue, priceError, formatGainLossValue, displayMode]);

  const previousSecondFieldValue = usePrevious(secondFieldValue);
  const [prevCarryOverKey, setPrevCarryOverKey] = useState(carryOverKey);
  if (carryOverKey !== prevCarryOverKey) {
    setPrevCarryOverKey(carryOverKey);
    if (
      lastEditedField !== "gainLoss" &&
      !existingOrderKey &&
      previousSecondFieldValue &&
      calculatePriceFromGainLoss(previousSecondFieldValue, displayMode)?.price
    ) {
      setLastEditedField("gainLoss");
      setGainLossInputValue(previousSecondFieldValue);
    }
  }

  const [prevExistingOrderKey, setPrevExistingOrderKey] = useState(existingOrderKey);
  if (existingOrderKey !== prevExistingOrderKey) {
    setPrevExistingOrderKey(existingOrderKey);
    if (existingOrderKey) {
      setLastEditedField(undefined);
      setGainLossInputValue("");
    }
  }

  const [prevClearedEntryId, setPrevClearedEntryId] = useState(clearedEntryId);
  if (clearedEntryId !== prevClearedEntryId) {
    setPrevClearedEntryId(clearedEntryId);
    setLastEditedField(undefined);
    setGainLossInputValue("");
  }

  const derivedEstimatedPnl = useMemo(() => {
    if (currentPriceValue === undefined || currentPriceValue === 0n) return undefined;
    if (pnlReferencePrice === 0n || sizeInTokens === 0n) return undefined;

    const pnlUsd = getPnlUsdForPrice(currentPriceValue);
    const pnlCollateralUsd = getCollateralUsdForPnl(currentPriceValue);
    const pnlPercentage = pnlCollateralUsd > 0n ? bigMath.mulDiv(pnlUsd, 10000n, pnlCollateralUsd) : undefined;

    return {
      pnlUsd,
      pnlPercentage,
    };
  }, [currentPriceValue, getCollateralUsdForPnl, getPnlUsdForPrice, pnlReferencePrice, sizeInTokens]);

  const convertGainLossValue = useCallback(
    (value: string, fromMode: TPSLDisplayMode, toMode: TPSLDisplayMode): string => {
      const pnlCollateralUsd = getCollateralUsdForPnl(currentPriceValue);
      if (pnlCollateralUsd === 0n) return "";

      if (fromMode === "percentage" && toMode === "usd") {
        const parsed = parseValue(value, 2);
        if (parsed === undefined || parsed <= 0n) return "";
        const targetPnlUsd = bigMath.mulDiv(pnlCollateralUsd, parsed, 10000n);
        return String(removeTrailingZeros(formatAmount(bigMath.abs(targetPnlUsd), USD_DECIMALS, 2)));
      }

      if (fromMode === "usd" && toMode === "percentage") {
        const parsed = parseValue(value, USD_DECIMALS);
        if (parsed === undefined || parsed <= 0n) return "";
        const percentage = bigMath.mulDiv(parsed, 10000n, pnlCollateralUsd);
        return String(removeTrailingZeros(formatAmount(percentage, 2, 2)));
      }

      return value;
    },
    [currentPriceValue, getCollateralUsdForPnl]
  );

  const handleDisplayModeChange = useCallback(
    (mode: TPSLDisplayMode) => {
      if (mode === displayMode) return;

      const prevMode = displayMode;
      setDisplayMode(mode);

      if (lastEditedField === "gainLoss" && gainLossInputValue) {
        const isClamped = calculatePriceFromGainLoss(gainLossInputValue, prevMode)?.isClamped;
        const nextValue = isClamped
          ? formatGainLossValue(mode)
          : convertGainLossValue(gainLossInputValue, prevMode, mode);
        const isPriceKept = Boolean(priceValue) && !calculatePriceFromGainLoss(nextValue, mode)?.price;
        setLastEditedField(isPriceKept ? "price" : "gainLoss");
        setGainLossInputValue(isPriceKept ? "" : nextValue);
      }
    },
    [
      displayMode,
      lastEditedField,
      gainLossInputValue,
      priceValue,
      calculatePriceFromGainLoss,
      formatGainLossValue,
      convertGainLossValue,
    ]
  );

  const handleBoxClick = (ref: React.RefObject<HTMLInputElement>) => (e: React.MouseEvent) => {
    if (!(e.target as HTMLElement).closest("[data-dropdown]")) {
      ref.current?.focus();
    }
  };

  const estimatedPnl = useMemo(() => {
    if (priceError || isHidden) return undefined;

    const base = estimatedPnlProp ?? derivedEstimatedPnl;
    if (!base) return base;

    return getCappedTpSlEstimatedPnl({
      estimatedPnl: base,
      collateralUsd: getCollateralUsdForPnl(currentPriceValue),
      triggerPrice: currentPriceValue,
      liquidationPrice,
      isLong,
    });
  }, [
    priceError,
    isHidden,
    estimatedPnlProp,
    derivedEstimatedPnl,
    getCollateralUsdForPnl,
    currentPriceValue,
    liquidationPrice,
    isLong,
  ]);

  const handleMarkPriceClick = useCallback(() => {
    if (referencePrice === undefined || referencePrice === 0n) return;
    setLastEditedField("price");
    setGainLossInputValue("");
    onPriceChange(formatPrice(referencePrice));
  }, [referencePrice, formatPrice, onPriceChange]);

  const estimatedPnlRow = (
    <div className="text-body-small flex min-w-0 justify-end">
      <span className="shrink-0 text-typography-secondary">
        <Trans>Est. PnL</Trans>
      </span>
      <DeltaUsdValue
        deltaUsd={estimatedPnl?.pnlUsd}
        percentage={estimatedPnl?.pnlPercentage}
        fallback="-"
        className={cx("ml-4 min-w-0 truncate numbers", {
          "text-green-text": estimatedPnl && estimatedPnl.pnlUsd > 0n,
          "text-red-text": estimatedPnl && estimatedPnl.pnlUsd < 0n,
        })}
      />
    </div>
  );

  if (variant === "compact") {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex gap-8">
          <StandardTooltip
            className="flex grow"
            handleClassName="grow"
            variant="none"
            disabled={!priceError && !priceWarning}
            content={priceError ?? priceWarning}
          >
            <div
              className={cx(
                "flex flex-1 cursor-text flex-col justify-between gap-2 rounded-4 border bg-slate-800 px-8 py-3 text-13",
                priceError
                  ? "border-red-500"
                  : priceWarning
                    ? "border-yellow-300"
                    : "border-slate-800 focus-within:border-blue-300 active:border-blue-300",
                "hover:bg-fill-surfaceElevatedHover"
              )}
              onClick={handleBoxClick(priceInputRef)}
            >
              <div className="flex items-center justify-between gap-4">
                <div className="relative grow">
                  <NumberInput
                    value={isHidden ? "" : priceValue}
                    className={cx("h-18 w-full min-w-0 p-0 text-13 outline-none", {
                      "text-red-text": priceError,
                    })}
                    inputRef={priceInputRef}
                    onValueChange={handlePriceChange}
                    placeholder={priceLabel}
                    isDisabled={isDisabled}
                  />
                </div>
                <span className="text-13 text-typography-secondary">USD</span>
              </div>
            </div>
          </StandardTooltip>

          <div
            className={cx(
              "text-body-small relative flex grow cursor-text flex-col justify-between gap-2 rounded-4 border bg-slate-800 px-8 py-3",
              "border-slate-800",
              "focus-within:border-blue-300 hover:bg-fill-surfaceElevatedHover active:border-blue-300"
            )}
            ref={displayModePopoverReferenceRef}
            onClick={handleBoxClick(secondInputRef)}
          >
            <div className="flex items-center justify-between">
              <div className="relative grow">
                <NumberInput
                  value={isHidden ? "" : secondFieldValue}
                  className="h-18 w-full min-w-0 p-0 text-13 outline-none"
                  inputRef={secondInputRef}
                  onValueChange={handleGainLossChange}
                  placeholder={secondLabel}
                  isDisabled={isDisabled}
                />
              </div>
              <DisplayModeSelector
                mode={displayMode}
                setMode={handleDisplayModeChange}
                size="small"
                popoverReferenceRef={displayModePopoverReferenceRef}
              />
            </div>
          </div>
        </div>
        {estimatedPnlRow}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-8 max-smallMobile:flex-col">
        <StandardTooltip
          className="flex-1"
          handleClassName="w-full"
          variant="none"
          disabled={!priceError && !priceWarning}
          content={priceError ?? priceWarning}
        >
          <div
            className={cx(
              "flex flex-1 cursor-text flex-col gap-2 rounded-8 border bg-slate-800 px-8 py-6",
              priceError
                ? "border-red-500"
                : priceWarning
                  ? "border-yellow-300"
                  : "border-slate-800 focus-within:border-blue-300",
              "hover:bg-fill-surfaceElevatedHover"
            )}
            onClick={handleBoxClick(priceInputRef)}
          >
            <div className="flex items-center justify-between">
              <div className="text-body-small text-typography-secondary">{priceLabel}</div>
              {referencePrice !== undefined && (
                <div
                  className="cursor-pointer text-12 text-typography-secondary numbers"
                  onClick={handleMarkPriceClick}
                >
                  <Trans>Mark:</Trans>{" "}
                  <UsdPriceValue
                    price={referencePrice}
                    visualMultiplier={visualMultiplier}
                    className="text-typography-primary"
                  />
                </div>
              )}
            </div>
            <div className="flex items-center justify-between">
              <NumberInput
                value={priceValue}
                className={cx("bg-transparent h-24 w-full min-w-0 p-0 text-16 outline-none", {
                  "text-red-text": priceError,
                })}
                inputRef={priceInputRef}
                onValueChange={handlePriceChange}
                placeholder="0.00"
              />
              <span className="text-14 text-typography-secondary">USD</span>
            </div>
          </div>
        </StandardTooltip>
        <div
          className={cx(
            "flex flex-1 cursor-text flex-col gap-2 rounded-8 border border-slate-800 bg-slate-800 px-8 py-6",
            "focus-within:border-blue-300 hover:bg-fill-surfaceElevatedHover"
          )}
          ref={displayModePopoverReferenceRef}
          onClick={handleBoxClick(secondInputRef)}
        >
          <div className="text-body-small text-typography-secondary">
            <Trans>{secondLabel}</Trans>
          </div>
          <div className="flex items-center justify-between">
            <NumberInput
              value={secondFieldValue}
              className="bg-transparent h-24 w-full min-w-0 p-0 text-16 outline-none"
              inputRef={secondInputRef}
              onValueChange={handleGainLossChange}
              placeholder={priceError ? "-" : "0"}
            />
            <DisplayModeSelector
              mode={displayMode}
              setMode={handleDisplayModeChange}
              size="normal"
              popoverReferenceRef={displayModePopoverReferenceRef}
            />
          </div>
        </div>
      </div>
      {estimatedPnlRow}
    </div>
  );
}

function DisplayModeSelector({
  mode,
  setMode,
  size = "normal",
  popoverReferenceRef,
}: {
  mode: TPSLDisplayMode;
  setMode: (mode: TPSLDisplayMode) => void;
  size?: "small" | "normal";
  popoverReferenceRef?: RefObject<HTMLElement | null>;
}) {
  const buttonRef = useRef<HTMLElement | null>(null);

  const { refs, floatingStyles } = useFloating({
    middleware: [offset(4), flip(), shift()],
    placement: "bottom-end",
    whileElementsMounted: autoUpdate,
  });

  const setButtonRef = useCallback(
    (node: HTMLElement | null) => {
      buttonRef.current = node;

      if (!popoverReferenceRef?.current) {
        refs.setReference(node);
      }
    },
    [popoverReferenceRef, refs]
  );

  useEffect(() => {
    if (popoverReferenceRef?.current) {
      refs.setReference(popoverReferenceRef.current);
    }
  }, [popoverReferenceRef, refs]);

  const setPopoverButtonRef = useCallback(
    (node: HTMLButtonElement | null) => {
      setButtonRef(node);
    },
    [setButtonRef]
  );

  const popoverPanelStyle = useMemo(
    () => ({ ...floatingStyles, zIndex: "calc(var(--modal-z-index) + 1)" }),
    [floatingStyles]
  );

  return (
    <Popover className="relative" data-dropdown>
      {({ open }) => (
        <>
          <Popover.Button
            className={cx(
              "flex shrink-0 cursor-pointer items-center gap-4 rounded-4 border-none p-1 text-typography-secondary outline-none hover:text-typography-primary",
              size === "small" ? "text-13" : "text-14"
            )}
            ref={setPopoverButtonRef}
          >
            {mode === "percentage" ? "%" : "$"}
            <ChevronDownIcon className="w-12" />
          </Popover.Button>
          {open && (
            <FloatingPortal>
              <Popover.Panel
                static
                className="z-10 overflow-hidden rounded-8 border border-slate-600 bg-slate-800 shadow-lg"
                ref={refs.setFloating}
                style={popoverPanelStyle}
              >
                {({ close }) => (
                  <>
                    <button
                      type="button"
                      className={cx(
                        "flex w-full cursor-pointer items-center justify-center border-none px-16 py-8 text-13 hover:bg-slate-700",
                        mode === "percentage" ? "bg-slate-700 text-typography-primary" : "text-typography-secondary"
                      )}
                      onClick={() => {
                        setMode("percentage");
                        close();
                      }}
                    >
                      %
                    </button>
                    <button
                      type="button"
                      className={cx(
                        "flex w-full cursor-pointer items-center justify-center border-none px-16 py-8 text-13 hover:bg-slate-700",
                        mode === "usd" ? "bg-slate-700 text-typography-primary" : "text-typography-secondary"
                      )}
                      onClick={() => {
                        setMode("usd");
                        close();
                      }}
                    >
                      $
                    </button>
                  </>
                )}
              </Popover.Panel>
            </FloatingPortal>
          )}
        </>
      )}
    </Popover>
  );
}
