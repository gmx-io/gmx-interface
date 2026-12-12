import cx from "classnames";
import { useMemo, type ReactNode } from "react";

import type { WrappedGuessOption } from "domain/wrapped/wrappedGuesses";

import { WrappedValue } from "./WrappedPrimitives";

export function WrappedGuessSlider({
  min,
  max,
  value,
  onChange,
  label,
}: {
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
  label: string;
}) {
  const fillStyle = useMemo(() => {
    const fillPercent = max > min ? ((value - min) / (max - min)) * 100 : 0;

    // the fill ends under the thumb's center, which moves 28px less than the track width
    return { width: `calc(${fillPercent}% + ${14 - (fillPercent / 100) * 28}px)` };
  }, [max, min, value]);

  return (
    <div className="flex w-full flex-col items-center gap-24">
      <WrappedValue className="tabular-nums">{value}</WrappedValue>
      <div className="relative h-32 w-full">
        <div className="absolute inset-0 overflow-hidden rounded-24 border border-[#192d9b] bg-[#1a27a8]">
          <div className="h-full bg-[linear-gradient(90deg,#2d42fc_0%,#95a2fe_100%)]" style={fillStyle} />
        </div>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="wrapped-slider absolute inset-0 h-32 w-full cursor-pointer"
        />
      </div>
    </div>
  );
}

export function WrappedOptionsGrid({
  options,
  onPick,
  renderIcon,
  isIconBelowLabel,
  isCompact,
}: {
  options: WrappedGuessOption[];
  onPick: (id: string) => void;
  renderIcon?: (id: string) => ReactNode;
  isIconBelowLabel?: boolean;
  isCompact?: boolean;
}) {
  return (
    <div className="grid w-full grid-cols-2 gap-8">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onPick(option.id)}
          className={cx(
            "flex items-center justify-center gap-8 rounded-24 border border-[#fafafa1a] bg-[#0d1a7a99] px-12 text-center font-medium text-[#eef0ff]",
            "shadow-[inset_0_-8px_24px_#0a26ff3d] transition-colors hover:bg-[#13229bb3]",
            isIconBelowLabel ? "flex-col-reverse" : "flex-col",
            isCompact ? "h-[96px]" : "h-[138px]"
          )}
        >
          {renderIcon?.(option.id)}
          <span className="text-[18px] leading-[1.2]">{option.label}</span>
        </button>
      ))}
    </div>
  );
}
