import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DEFAULT_SLIPPAGE_AMOUNT } from "config/factors";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  selectSetTradeboxAllowedSlippage,
  selectTradeboxAllowedSlippage,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useChainId } from "lib/chains";
import { formatPercentage } from "lib/numbers";
import { usePrevious } from "lib/usePrevious";

import { MAX_PERCENTAGE_INPUT_VALUE, NUMBER_WITH_TWO_DECIMALS } from "components/PercentageInput/PercentageInput";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipReadMore, TooltipText } from "components/Tooltip/TooltipBlocks";

import { useTradeboxChanges } from "./hooks/useTradeboxChanges";

const SLIPPAGE_OPTIONS = [30, 50, 100, 150]; // basis points

export function SwapSlippageField({ disabled }: { disabled?: boolean }) {
  const { networkId } = useChainId();
  const { savedAllowedSlippage } = useSettings();
  const allowedSlippage = useSelector(selectTradeboxAllowedSlippage);
  const setAllowedSlippage = useSelector(selectSetTradeboxAllowedSlippage);
  const tradeboxChanges = useTradeboxChanges();

  const [isCustom, setIsCustom] = useState(false);
  const [customValue, setCustomValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const isPresetValue = useMemo(() => {
    return SLIPPAGE_OPTIONS.includes(allowedSlippage);
  }, [allowedSlippage]);

  const prevSavedAllowedSlippage = usePrevious(savedAllowedSlippage);
  const prevNetworkId = usePrevious(networkId);

  useEffect(() => {
    const isSavedSlippageChanged =
      prevSavedAllowedSlippage !== undefined && prevSavedAllowedSlippage !== savedAllowedSlippage;
    // useTradeboxState resets the order slippage on a network switch, so the custom input must follow.
    const isNetworkChanged = prevNetworkId !== undefined && prevNetworkId !== networkId;
    if (tradeboxChanges.direction || tradeboxChanges.toTokenAddress || isSavedSlippageChanged || isNetworkChanged) {
      setAllowedSlippage(savedAllowedSlippage);
      setIsCustom(false);
      setCustomValue("");
    }
  }, [
    networkId,
    prevNetworkId,
    prevSavedAllowedSlippage,
    tradeboxChanges.direction,
    tradeboxChanges.toTokenAddress,
    savedAllowedSlippage,
    setAllowedSlippage,
  ]);

  useEffect(() => {
    if (!isPresetValue && allowedSlippage > 0) {
      setIsCustom(true);
      setCustomValue((allowedSlippage / 100).toString());
    }
  }, [allowedSlippage, isPresetValue]);

  const handlePresetClick = useCallback(
    (value: number) => {
      setAllowedSlippage(value);
      setIsCustom(false);
      setCustomValue("");
    },
    [setAllowedSlippage]
  );

  const handleCustomClick = useCallback(() => {
    setIsCustom(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, []);

  const handleCustomChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;

      if (value === "") {
        setCustomValue("");
        return;
      }

      const bps = Math.round(parseFloat(value) * 100);

      if (isNaN(bps)) {
        return;
      }

      if (bps >= MAX_PERCENTAGE_INPUT_VALUE) {
        setCustomValue((MAX_PERCENTAGE_INPUT_VALUE / 100).toString());
        setAllowedSlippage(MAX_PERCENTAGE_INPUT_VALUE);
        return;
      }

      if (NUMBER_WITH_TWO_DECIMALS.test(value)) {
        setCustomValue(value);
        setAllowedSlippage(bps);
      }
    },
    [setAllowedSlippage]
  );

  const handleCustomBlur = useCallback(() => {
    if (!customValue || parseFloat(customValue) === 0) {
      setIsCustom(false);
      setCustomValue("");
      if (!isPresetValue) {
        setAllowedSlippage(savedAllowedSlippage);
      }
    }
  }, [customValue, isPresetValue, savedAllowedSlippage, setAllowedSlippage]);

  return (
    <div className="flex h-full items-center justify-between gap-8">
      <StandardTooltip
        handle={<Trans>Allowed slippage</Trans>}
        variant="iconStroke"
        disabled={disabled}
        handleClassName={cx(
          "whitespace-nowrap text-12 font-medium",
          disabled ? "text-slate-500" : "text-typography-secondary"
        )}
        content={
          <TooltipContent>
            <TooltipText>
              <Trans>
                Slippage is the difference between your expected and actual execution price due to price volatility.
                Orders won't execute if slippage exceeds your allowed maximum. The default can be adjusted in settings.
                <br />
                <br />A low value (e.g. less than -
                {formatPercentage(BigInt(DEFAULT_SLIPPAGE_AMOUNT), { signed: false })}) may cause failed orders during
                volatility.
                <br />
                <br />
                Note: slippage is different from price impact, which is based on open interest imbalances.
              </Trans>
            </TooltipText>
            <TooltipReadMore href="https://docs.gmx.io/docs/trading/fees/#slippage" />
          </TooltipContent>
        }
      />

      <div className="flex items-center gap-8">
        {SLIPPAGE_OPTIONS.map((option) => {
          const isSelected = allowedSlippage === option && !isCustom;
          return (
            <button
              key={option}
              disabled={disabled}
              onClick={() => handlePresetClick(option)}
              className={cx(
                "text-body-small rounded-4 px-6 py-4 transition-colors",
                disabled
                  ? "cursor-default bg-slate-700 text-slate-500"
                  : isSelected
                    ? "bg-blue-500 text-typography-primary"
                    : "bg-slate-700 text-typography-secondary hover:bg-slate-600"
              )}
            >
              {(option / 100).toFixed(1)}%
            </button>
          );
        })}

        <div
          onClick={!disabled && !isCustom ? handleCustomClick : undefined}
          className={cx(
            "text-body-small flex w-54 items-center justify-center rounded-4 px-6 py-4 transition-colors",
            disabled
              ? "cursor-default bg-slate-700 text-slate-500"
              : isCustom || (!isPresetValue && allowedSlippage > 0)
                ? "bg-blue-500 text-typography-primary"
                : "cursor-pointer bg-slate-700 text-typography-secondary hover:bg-slate-600"
          )}
        >
          {isCustom ? (
            <>
              <input
                ref={inputRef}
                type="text"
                value={customValue}
                onChange={handleCustomChange}
                onBlur={handleCustomBlur}
                className="bg-transparent mr-2 w-24 p-0 text-right text-12 outline-none placeholder:text-typography-secondary"
              />
              <span>%</span>
            </>
          ) : (
            <span>{t`Custom`}</span>
          )}
        </div>
      </div>
    </div>
  );
}
