import { i18n } from "@lingui/core";
import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { ReactNode, useContext, useEffect, useMemo, useState } from "react";

import { formatWrappedCount } from "domain/wrapped/wrappedFormat";
import { WRAPPED_HEATMAP_ACTIVE, WRAPPED_HEATMAP_AFTER_DATA } from "domain/wrapped/wrappedStory";
import { usePrefersReducedMotion } from "lib/usePrefersReducedMotion";

import type {
  WrappedAnswerView,
  WrappedClosingCard,
  WrappedGuessCard,
  WrappedGuessScore,
  WrappedHeatmapCard,
  WrappedRankCard,
  WrappedStat,
} from "./wrappedCards";
import {
  BigValue,
  Chip,
  Line,
  Tag,
  Title,
  ValueBoostContext,
  VisualView,
  WideShareContext,
  withBreaks,
  withoutBreaks,
} from "./WrappedParts";
import { WrappedPictureView, WrappedRankSteps, WrappedSocratesFace } from "./WrappedPictures";
import { playWrappedSound } from "./wrappedSound";
import { WrappedTraderIcon } from "./WrappedTraderIcon";

const anim = (isOn: boolean | undefined, delay = 0) =>
  isOn ? cx("wrapped-in", delay && `wrapped-d${delay}`) : undefined;

function StatGrid({ stats, className }: { stats: WrappedStat[]; className?: string }) {
  return (
    <div
      className={cx(
        "wrapped-ring-guess grid w-full grid-cols-3 gap-12 rounded-24 border bg-[#08134E] px-20 py-[17px] text-center [@container_(max-width:380px)]:gap-8 [@container_(max-width:380px)]:px-12",
        className
      )}
    >
      {stats.map((stat) => (
        <div key={stat.label} className="flex min-w-0 flex-col gap-4">
          <p className="text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-white/70">
            {stat.label}
          </p>
          <p className="truncate text-[24px] font-medium leading-[28px] tracking-[-0.01em] text-[#FAFAFA]">
            {stat.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function StatTiles({ stats, className }: { stats: WrappedStat[]; className?: string }) {
  return (
    <div className={cx("flex w-full gap-8", className)}>
      {stats.map((stat) => (
        <div
          key={stat.label}
          className="wrapped-ring-guess flex min-w-0 flex-1 flex-col items-center gap-4 rounded-24 border bg-[#08134E] px-20 py-12 [@container_(max-width:380px)]:px-12"
        >
          <p className="text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-white/70">
            {stat.label}
          </p>
          <p className="max-w-full truncate text-[24px] font-medium leading-[28px] text-[#FAFAFA]">{stat.value}</p>
        </div>
      ))}
    </div>
  );
}

// the number counts up from 0 while it fades in, then lands with the pop; share images and reduced motion show it at once
const COUNT_UP_DELAY_MS = 300;
const COUNT_UP_MS = 1400;

function useCountUp(target: number, animate: boolean | undefined) {
  const isReducedMotion = usePrefersReducedMotion();
  const hasCounted = Boolean(animate) && !isReducedMotion && target > 0;
  const [value, setValue] = useState(hasCounted ? 0 : target);
  const [isDone, setIsDone] = useState(!hasCounted);

  useEffect(() => {
    if (!hasCounted) return;
    let frame = 0;
    let shown = 0;
    const start = performance.now() + COUNT_UP_DELAY_MS;
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / COUNT_UP_MS));
      // floor, so the last number shows only at the very end, right before the pop
      const next = Math.floor(target * (1 - Math.pow(1 - progress, 1.5)));
      if (progress < 1) {
        if (next !== shown) playWrappedSound("tick", next / target);
        shown = next;
        setValue(next);
        frame = requestAnimationFrame(tick);
      } else {
        playWrappedSound("land");
        setValue(target);
        setIsDone(true);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [hasCounted, target]);

  return { value, isDone, hasCounted };
}

function CardBody({
  view,
  tag,
  result,
  picture,
  value,
  isShare,
  animate,
}: {
  view: WrappedAnswerView;
  tag?: string;
  result?: string;
  picture?: ReactNode;
  value: ReactNode;
  isShare?: boolean;
  animate?: boolean;
}) {
  const layout = view.layout ?? "valueFirst";
  const tagView = tag && <Tag className={anim(animate)}>{tag}</Tag>;
  const iconView = view.icon && (
    <div className={cx("flex justify-center", anim(animate))}>
      <VisualView visual={view.icon} size={112} />
    </div>
  );
  const lead = result ?? view.lead;
  const resultView = lead && (
    <Title
      size={result ? undefined : view.leadSize}
      isSoft={!result && view.isLeadSoft}
      className={result ? cx(animate && "wrapped-pop") : anim(animate)}
    >
      {withBreaks(lead)}
    </Title>
  );
  const subLeadView = view.subLead && <Line className={anim(animate)}>{view.subLead}</Line>;
  const valueView = <div className={cx("w-full", anim(animate, 1))}>{value}</div>;
  // an answered guess says the line in its result; a share image keeps it
  const line = view.isLinePlainOnly && result && !isShare ? undefined : view.line;
  const lineView = line ? (
    view.isLineTitle ? (
      <Title size="tiny" className={anim(animate, 1)}>
        {withBreaks(line)}
      </Title>
    ) : view.isLineBig ? (
      <Title size="small" isSoft className={anim(animate, 2)}>
        {withBreaks(line)}
      </Title>
    ) : (
      <Line className={anim(animate, 2)}>{withBreaks(line)}</Line>
    )
  ) : null;
  const leadAndValue = view.subLead ? (
    <>
      {resultView}
      <div className="flex w-full flex-col items-center gap-16">
        {subLeadView}
        {valueView}
        {lineView && <div className="opacity-80">{lineView}</div>}
      </div>
    </>
  ) : view.isLineTitle ? (
    <div className="flex w-full flex-col items-center gap-32 [@container_(max-height:820px)]:gap-24">
      {resultView}
      <div className="flex w-full flex-col items-center gap-8">
        {valueView}
        {lineView}
      </div>
    </div>
  ) : (
    <>
      {resultView}
      {valueView}
    </>
  );
  const chipView =
    view.comparison &&
    (view.isComparisonTag ? (
      <Tag className={anim(animate, 3)}>{view.comparison}</Tag>
    ) : (
      <Chip className={anim(animate, 3)}>{view.comparison}</Chip>
    ));
  const pictureView = picture && (
    <div className={cx("flex w-full justify-center", anim(animate, layout === "valueFirst" ? 3 : 0))}>{picture}</div>
  );

  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      {tagView}
      {iconView}
      {layout !== "valueFirst" && pictureView}
      {leadAndValue}
      {!view.isLineTitle && !view.subLead && lineView}
      {view.stats && (
        <div className={cx("flex w-full flex-col items-center gap-8", anim(animate, 3))}>
          {view.statsCaption && (
            <p className="text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-white/70">
              {view.statsCaption}
            </p>
          )}
          <StatGrid stats={view.stats} />
        </div>
      )}
      {layout === "valueFirst" && pictureView}
      {chipView}
    </div>
  );
}

/**
 * A plain card, or a guess card once answered or shown without a guess. result: the guess's result line, or the
 * share headline on a share image
 */
export function WrappedAnswerContent({
  view,
  tag,
  result,
  isShare,
  animate,
}: {
  view: WrappedAnswerView;
  tag: string;
  result?: string;
  isShare?: boolean;
  animate?: boolean;
}) {
  // "8 days" counts 0, 1, 2 … 8, the word stays
  const counted = view.countUp ? /^(\d+)(\D.*)?$/.exec(view.value) : null;
  const count = useCountUp(counted ? Number(counted[1]) : 0, animate && Boolean(counted));
  const value = counted ? `${count.value}${counted[2] ?? ""}` : view.value;
  const isWideShare = useContext(WideShareContext);
  const isCenter = view.layout === "center";

  // the wide share image: the bull or bear on the left, the words and the split bar beside it
  if (isWideShare && view.icon) {
    return (
      <div className="flex items-center gap-16">
        <VisualView visual={view.icon} size={272} />
        <div className="flex w-[342px] shrink-0 flex-col items-start gap-16 text-left">
          <Title>{withBreaks(result ?? view.lead)}</Title>
          <BigValue size={view.valueSize} isGain={view.isGain}>
            {withBreaks(value)}
          </BigValue>
          {view.picture && <WrappedPictureView picture={view.picture} />}
        </div>
      </div>
    );
  }

  const picture = view.picture ? (
    <WrappedPictureView picture={view.picture} animate={animate} />
  ) : view.visual ? (
    <VisualView visual={view.visual} size={isCenter ? 136 : 80} />
  ) : undefined;

  return (
    <CardBody
      view={view}
      // a lead or a result line names the card already
      tag={result || view.lead || view.isTagless ? undefined : tag}
      result={result}
      picture={picture}
      isShare={isShare}
      animate={animate}
      value={
        <div className={cx("w-full", count.hasCounted && count.isDone && "wrapped-pop")}>
          <BigValue size={view.valueSize} isGain={view.isGain} className={counted ? "tabular-nums" : undefined}>
            {withBreaks(value)}
          </BigValue>
        </div>
      }
    />
  );
}

// the handle centre from the track's left edge; the native thumb (.wrapped-range-hit--pill) sits on the same spot
const SLIDER_INSET = 2;
const SLIDER_HANDLE = 28;
const SLIDER_DOTS = 15;
const handleAt = (share: number) =>
  `calc(${SLIDER_INSET + SLIDER_HANDLE / 2}px + (100% - ${2 * SLIDER_INSET + SLIDER_HANDLE}px) * ${share})`;

function PillSlider({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const share = (value - min) / Math.max(1, max - min);
  const fillStyle = useMemo(
    () => ({ width: `calc(${handleAt(share)} + ${SLIDER_HANDLE / 2 - SLIDER_INSET}px + var(--wrapped-nudge, 0px))` }),
    [share]
  );
  const handleStyle = useMemo(() => ({ left: `calc(${handleAt(share)} + var(--wrapped-nudge, 0px))` }), [share]);
  // the handle swings once when the question opens, to draw the eye; it stops for good once touched
  const [isNudging, setIsNudging] = useState(true);

  return (
    <div
      className={cx("relative -mx-8 h-32 select-none", isNudging && "wrapped-nudge")}
      onAnimationEnd={(e) => e.animationName === "wrapped-nudge" && setIsNudging(false)}
      onPointerDown={() => setIsNudging(false)}
    >
      <input
        type="range"
        aria-label={label}
        className="wrapped-range-hit wrapped-range-hit--pill peer"
        min={min}
        max={max}
        step={1}
        value={value}
        onKeyDown={() => setIsNudging(false)}
        onChange={(e) => {
          setIsNudging(false);
          onChange(Number(e.target.value));
        }}
      />
      <div aria-hidden className="wrapped-slider-track pointer-events-none absolute inset-0 rounded-full" />
      <div
        aria-hidden
        className="pointer-events-none absolute left-2 top-2 h-28 rounded-full bg-gradient-to-r from-[#2D42FC] to-[#95A2FE]"
        style={fillStyle}
      />
      <div aria-hidden className="pointer-events-none absolute inset-x-14 top-14 flex justify-between opacity-10">
        {Array.from({ length: SLIDER_DOTS }, (_, i) => (
          <span key={i} className="size-4 rounded-full bg-[#DDE2FF]" />
        ))}
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute top-2 flex size-28 -translate-x-1/2 items-center justify-center gap-2 rounded-full border border-[#DDE2FF] bg-[#EEF0FF] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-white"
        style={handleStyle}
      >
        <span className="h-8 w-1 rounded-[0.5px] bg-[#2D42FC]" />
        <span className="h-8 w-1 rounded-[0.5px] bg-[#2D42FC]" />
        <span className="h-8 w-1 rounded-[0.5px] bg-[#2D42FC]" />
      </div>
    </div>
  );
}

export function WrappedSliderInput({
  card,
  value,
  onChange,
}: {
  card: WrappedGuessCard;
  value: number;
  onChange: (value: number) => void;
}) {
  const { spec } = card;
  const min = spec.type === "slider" ? spec.min : 0;
  const max = spec.type === "slider" ? spec.max : 100;

  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      <Title size={card.isQuestionCompact ? "compact" : undefined} className="wrapped-in wrapped-d1">
        {withBreaks(card.question)}
      </Title>
      <div className="wrapped-in wrapped-d2 w-full">
        <BigValue size="big">{formatWrappedCount(value)}</BigValue>
      </div>
      <div className="wrapped-in wrapped-d3 mt-12 w-full">
        <PillSlider label={withoutBreaks(card.question)} min={min} max={max} value={value} onChange={onChange} />
      </div>
    </div>
  );
}

export function WrappedOptionsInput({ card, onPick }: { card: WrappedGuessCard; onPick: (id: string) => void }) {
  const isPair = card.input === "pair";
  const isRange = card.input === "range";
  const visualHover =
    "inline-flex transition-transform duration-300 ease-out group-hover:scale-110 group-focus-visible:scale-110";

  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      <div className="flex flex-col items-center gap-8">
        <Title size={card.isQuestionCompact ? "compact" : undefined} className="wrapped-in wrapped-d1">
          {withBreaks(card.question)}
        </Title>
        {card.subtitle && (
          <p className="wrapped-in wrapped-d1 text-[16px] leading-[26px] text-[#DCE0FF]">{card.subtitle}</p>
        )}
      </div>
      <div className="grid w-full grid-cols-2 gap-8">
        {card.options.map((option, index) => (
          <button
            key={option.id}
            type="button"
            onClick={() => onPick(option.id)}
            // one by one, 120 ms apart; the options don't change while the card is open
            // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop
            style={{ animationDelay: `${400 + index * 120}ms` }}
            className={cx(
              "wrapped-in wrapped-ring-guess group relative flex min-h-[138px] flex-col items-center justify-center gap-12 rounded-24 border bg-[#08134E] px-20 py-12 text-center font-medium text-[#DCE0FF] transition-colors hover:bg-[#0E1C66] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white",
              isPair
                ? "text-[22px] leading-[26px]"
                : isRange
                  ? "text-[24px] leading-[30px]"
                  : "text-[18px] leading-[24px]"
            )}
          >
            {option.visual && option.visual.type !== "image" && (
              <span className={visualHover}>
                <VisualView visual={option.visual} size={option.visual.type === "trader" ? 44 : 36} />
              </span>
            )}
            <span>{option.label}</span>
            {option.visual?.type === "image" && (
              <span className={visualHover}>
                <VisualView visual={option.visual} size={80} />
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

function getHeatmapCellClass(day: number) {
  if (day === WRAPPED_HEATMAP_AFTER_DATA) return "border border-white/10";
  if (day === WRAPPED_HEATMAP_ACTIVE) return "bg-[#FAFAFA]";
  return "bg-white/10";
}

function HeatmapGrid({
  year,
  days,
  animate,
  columns = 4,
}: {
  year: number;
  days: number[];
  animate?: boolean;
  columns?: 4 | 6;
}) {
  const months = useMemo(() => {
    let dayIndex = 0;
    return Array.from({ length: 12 }, (_, month) => {
      const first = new Date(Date.UTC(year, month, 1));
      const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const label = first.toLocaleString(i18n.locale || undefined, { month: "short", timeZone: "UTC" });
      // Monday first
      const offset = (first.getUTCDay() + 6) % 7;
      const cells = days.slice(dayIndex, dayIndex + length);
      dayIndex += length;
      return { label, offset, cells };
    });
  }, [days, year]);

  return (
    <div
      className={cx("grid w-full gap-x-10 gap-y-8", columns === 6 ? "grid-cols-6" : "grid-cols-4")}
      aria-label={t`Trading days in ${year}`}
      role="img"
    >
      {months.map((month, monthIndex) => (
        <div key={monthIndex} className="flex flex-col gap-4">
          <span className="text-[11px] leading-[14px] text-white/70">{month.label}</span>
          <div className="grid grid-cols-7 gap-[2px]">
            {Array.from({ length: month.offset }, (_, i) => (
              <span key={`o${i}`} />
            ))}
            {month.cells.map((day, dayIndex) => (
              <span
                key={dayIndex}
                className={cx("aspect-square rounded-[2px]", getHeatmapCellClass(day), animate && "wrapped-cell")}
                // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- a still grid, drawn once per card
                style={animate ? { animationDelay: `${monthIndex * 70 + dayIndex * 6}ms` } : undefined}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function WrappedHeatmapContent({ card, animate }: { card: WrappedHeatmapCard; animate?: boolean }) {
  const isWideShare = useContext(WideShareContext);
  // the wide share image: the twelve months in two rows of six, the number and its line smaller under them
  if (isWideShare) {
    return (
      <div className="flex w-[518px] flex-col items-center gap-12 text-center">
        <HeatmapGrid year={card.year} days={card.days} columns={6} />
        <ValueBoostContext.Provider value={0.75}>
          <div className="w-full pt-6">
            <BigValue size="small">{card.value}</BigValue>
          </div>
        </ValueBoostContext.Provider>
        <Line className="!text-[12px] !leading-[20px]">{card.line}</Line>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-16 text-center">
      <HeatmapGrid year={card.year} days={card.days} animate={animate} />
      <div className="mt-8 w-full">
        <BigValue size="small">{card.value}</BigValue>
      </div>
      <Line>{card.line}</Line>
    </div>
  );
}

// the rank rolls down from the top 100% to the trader's own, ticking as it goes
const DRUMROLL_MS = 2200;
const DRUMROLL_TICK_GAP_MS = 60;
export const WRAPPED_DRUMROLL_MS = DRUMROLL_MS;

function useDrumroll(topPct: number, animate: boolean | undefined) {
  const isReducedMotion = usePrefersReducedMotion();
  const shouldAnimate = Boolean(animate) && !isReducedMotion;
  const [progress, setProgress] = useState(shouldAnimate ? 0 : 1);

  useEffect(() => {
    if (!shouldAnimate) return;
    let frame = 0;
    let lastShown = 100;
    let lastTickAt = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const linear = Math.min(1, (now - start) / DRUMROLL_MS);
      const eased = 1 - Math.pow(1 - linear, 4);
      setProgress(eased);
      if (linear < 1) {
        const shown = Math.ceil(100 - (100 - topPct) * eased);
        if (shown !== lastShown && now - lastTickAt >= DRUMROLL_TICK_GAP_MS) {
          playWrappedSound("tick", linear);
          lastShown = shown;
          lastTickAt = now;
        }
        frame = requestAnimationFrame(tick);
      } else {
        playWrappedSound(topPct <= 10 ? "right" : "land");
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [shouldAnimate, topPct]);

  return { progress, isDone: progress >= 1 };
}

export function WrappedRankContent({ card, animate }: { card: WrappedRankCard; animate?: boolean }) {
  const { progress, isDone } = useDrumroll(card.topPct, animate);
  const rolling = Math.max(card.topPct, Math.ceil(100 - (100 - card.topPct) * progress));
  const rollingPct = `${rolling}%`;

  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      <div className={cx("w-full", isDone && animate && "wrapped-pop")}>
        <BigValue size="big">{isDone ? card.value : t`Top ${rollingPct}`}</BigValue>
      </div>
      <Line className={anim(animate, 1)}>{withBreaks(card.line)}</Line>
      <div className={cx("mt-24 w-full [@container_(max-height:820px)]:mt-16", anim(animate, 2))}>
        <WrappedRankSteps topPct={card.topPct} label={card.label} progress={progress} isDone={isDone} />
      </div>
    </div>
  );
}

export function WrappedWishThanksContent({
  tag,
  text,
  isMine,
  animate,
}: {
  tag: string;
  text: string;
  isMine?: boolean;
  animate?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      <Tag className={anim(animate)}>{tag}</Tag>
      <div className={cx("w-full", anim(animate, 1))}>
        <BigValue size="medium">{t`Thank you`}</BigValue>
      </div>
      <Line className={anim(animate, 2)}>
        {isMine ? t`My wish is on its way to GMX's builders` : t`Your wish is on its way to GMX's builders`}
      </Line>
      <div
        className={cx(
          "max-h-[30cqh] w-full overflow-y-auto rounded-16 border border-white/[0.24] bg-white/[0.12] p-16 text-[16px] leading-[22px] text-[#FAFAFA]",
          anim(animate, 3)
        )}
      >
        <p className="whitespace-pre-wrap break-words">“{text}”</p>
      </div>
    </div>
  );
}

export function WrappedScoreRow({
  score,
  isMine,
  className,
}: {
  score: WrappedGuessScore;
  isMine?: boolean;
  className?: string;
}) {
  const { known, total } = score;
  const isPerfect = known === total;

  return (
    <div className={cx("flex w-full items-center justify-center gap-14 text-center", className)}>
      <div className="flex min-w-0 flex-col items-center gap-2">
        <p className="text-[12px] font-medium uppercase leading-[16px] tracking-[0.08em] text-white/70">
          <Trans>Guess score</Trans>
        </p>
        <p className="text-[20px] font-medium leading-[24px] text-[#FAFAFA]">
          {isMine ? t`I know myself: ${known} out of ${total}.` : t`You know yourself: ${known} out of ${total}.`}
          <br />
          {isMine ? (isPerfect ? t`Can you match that?` : t`Can you beat that?`) : t`Do your friends..?`}
        </p>
        {known === 0 && (
          <p className="text-[16px] leading-[22px] text-white/70">
            {isMine ? t`I know that I know nothing` : t`You know that you know nothing`}
          </p>
        )}
      </div>
    </div>
  );
}

export function WrappedClosingContent({
  card,
  score,
  isMine,
  animate,
}: {
  card: WrappedClosingCard;
  score?: WrappedGuessScore;
  isMine?: boolean;
  animate?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      <Tag className={anim(animate)}>{card.tag}</Tag>
      <div className={cx("flex w-full flex-col items-center gap-16", anim(animate, 1))}>
        {card.traderType && (
          <span className="flex size-[191px] items-center justify-center [&>*]:size-full [@container_(max-height:740px)]:size-[136px]">
            <WrappedTraderIcon type={card.traderType} size={191} />
          </span>
        )}
        <div className="flex w-full flex-col items-center gap-16">
          {card.typeName && <BigValue size="title">{card.typeName}</BigValue>}
          {card.typeNote && (
            <p className="text-[12px] font-medium uppercase leading-[16px] tracking-[0.08em] text-white/70">
              {card.typeNote}
            </p>
          )}
        </div>
      </div>
      <StatTiles stats={card.stats} className={anim(animate, 2)} />
      {score && <WrappedScoreRow score={score} isMine={isMine} className={anim(animate, 3)} />}
    </div>
  );
}

export function WrappedSocratesBadge({ size }: { size: number }) {
  return (
    <span className="text-[#FAFAFA]">
      <WrappedSocratesFace size={size} />
    </span>
  );
}
