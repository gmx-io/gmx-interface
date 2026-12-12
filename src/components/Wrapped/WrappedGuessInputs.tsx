import { Trans } from "@lingui/macro";
import cx from "classnames";
import { useMemo, type ReactNode } from "react";

import type { WrappedGuessOption } from "./wrappedGuesses";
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
  pick,
  onPick,
  renderIcon,
  isIconBelowLabel,
  isCompact,
}: {
  options: WrappedGuessOption[];
  pick: string | undefined;
  onPick: (id: string) => void;
  renderIcon?: (id: string) => ReactNode;
  isIconBelowLabel?: boolean;
  isCompact?: boolean;
}) {
  return (
    <div className="grid w-full grid-cols-2 gap-8">
      {options.map((option) => {
        const isPicked = pick === option.id;
        const isDimmed = pick !== undefined && !isPicked;

        return (
          <button
            key={option.id}
            type="button"
            disabled={pick !== undefined}
            onClick={() => onPick(option.id)}
            className={cx(
              "relative flex items-center justify-center gap-8 rounded-24 border px-12 text-center font-medium transition-colors",
              isIconBelowLabel ? "flex-col-reverse" : "flex-col",
              isCompact ? "h-[96px]" : "h-[138px]",
              isPicked
                ? "border-[#cfcfd3] bg-[radial-gradient(ellipse_at_30%_20%,#ffffff_0%,#dce0ff_55%,#aab4f5_100%)] text-[#12141b]"
                : "border-[#fafafa1a] bg-[#0d1a7a99] shadow-[inset_0_-8px_24px_#0a26ff3d] enabled:hover:bg-[#13229bb3]",
              !isPicked && (isDimmed ? "text-[#dce0ff80]" : "text-[#eef0ff]")
            )}
          >
            {isPicked && (
              <span className="absolute -top-8 left-1/2 -translate-x-1/2 rounded-full border border-[#95a2fe] bg-[#08134e] px-8 py-2 text-[10px] font-medium uppercase tracking-[0.06em] text-[#eef0ff]">
                <Trans>Your pick</Trans>
              </span>
            )}
            {renderIcon?.(option.id)}
            <span className="text-[18px] leading-[1.2]">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
