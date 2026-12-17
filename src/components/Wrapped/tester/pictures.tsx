// Wrapped prototype (design review only): a pixel picture for every card (PM feedback 1, point 2).
// User pick A (2026-12-09): pixel squares, like the rank steps. Every square stands for something
// (a trade, a day, 1% of trades…); a short caption says what when the picture alone doesn't.
import cx from "classnames";
import { useEffect, useId, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import { usePrefersReducedMotion } from "lib/usePrefersReducedMotion";

import TokenIcon from "components/TokenIcon/TokenIcon";

import { formatCount } from "./format";
import { useYouLabel } from "./myForm";

// Pictures are drawn on the text column of a 390 px phone (342 wide) and scale to the column
const W = 342;
const INK = "#FAFAFA";
const DARK = "#12141B";
// 2026-12-15 Figma (11, 13): your own squares are blue, the rest stay white
const YOU_BLUE = "#758CF4";

export type Picture =
  | { kind: "months"; up: number[]; down?: number[]; caption?: string; legend?: [string, string] }
  | { kind: "ruler"; min: number; max: number; value: number }
  | { kind: "streak"; days: number[]; start: number; length: number }
  | { kind: "percent"; percent: number; caption: string }
  | { kind: "split"; leftPct: number; leftLabel: string; rightLabel: string }
  | { kind: "seesaw" }
  | { kind: "shield"; percent: number }
  | { kind: "jar"; squares: number; caption: string }
  | { kind: "share"; squares: number; label: string; caption?: string }
  | { kind: "tribes"; tribes: { name: string; symbols: string[] }[]; picked: string }
  | { kind: "tribe"; symbols: string[] }
  | { kind: "move"; path: number[]; open: number; close: number; caption: string }
  | { kind: "globe"; classes: { label: string; isTraded: boolean }[]; isCompact?: boolean };

// Where the picture sits, so the cards don't all read tag → number → line:
// valueFirst = number and line, then the picture · pictureFirst = picture on top · side = picture next to the number
// · center = everything centred under the picture
export type CardLayout = "valueFirst" | "pictureFirst" | "side" | "center";

// ---------- One square ----------
// lit = you / the answer · half = counted, not the highlight · line = empty place · faint = everyone else
type Look = "lit" | "half" | "line" | "faint";
const FILL: Record<Look, number> = { lit: 1, half: 0.5, line: 0, faint: 0.2 };

function Cell({
  x,
  y,
  size,
  look,
  color = INK,
  animate,
  delay = 0,
  sweepFrom,
}: {
  x: number;
  y: number;
  size: number;
  look: Look;
  color?: string;
  animate?: boolean;
  delay?: number;
  // the colour the square starts in before it lights up (06 Long vs short), in place of the pop in
  sweepFrom?: string;
}) {
  const isFilled = look !== "line";
  const sweeps = Boolean(animate) && isFilled && Boolean(sweepFrom);
  const pops = Boolean(animate) && isFilled && !sweeps;
  const style: CSSProperties = { transition: "fill-opacity 220ms ease-out, stroke-opacity 220ms ease-out" };
  if (pops || sweeps)
    Object.assign(style, { animationDelay: `${delay}ms`, transformBox: "fill-box", transformOrigin: "center" });
  if (sweeps) Object.assign(style, { "--wrapped-from": sweepFrom });
  return (
    <rect
      x={x + 0.5}
      y={y + 0.5}
      width={size - 1}
      height={size - 1}
      rx={Math.min(1.5, size / 6)}
      fill={color}
      fillOpacity={FILL[look]}
      stroke={INK}
      strokeOpacity={isFilled ? 0 : 0.4}
      strokeWidth={1}
      className={sweeps ? "wrapped-sweep" : pops ? "wrapped-cell" : undefined}
      style={style}
    />
  );
}

function Caption({ children }: { children: ReactNode }) {
  return <p className="text-[13px] leading-[18px] text-white/70">{children}</p>;
}

function Ends({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="mt-8 flex justify-between text-[12px] leading-[16px] text-white/60">
      <span>{left}</span>
      <span>{right}</span>
    </div>
  );
}

// A pill with a short stem down to its square; the pill stays inside the column at both ends
function Pin({
  centerPct,
  label,
  isOn = true,
  isOutlined,
}: {
  centerPct: number;
  label: string;
  isOn?: boolean;
  isOutlined?: boolean;
}) {
  return (
    <div className={cx("relative h-[36px] w-full transition-opacity duration-200", isOn ? "opacity-100" : "opacity-0")}>
      <span
        className="absolute top-0 -translate-x-1/2"
        style={{ left: `clamp(56px, ${centerPct}%, calc(100% - 56px))` }}
      >
        <span
          className={cx(
            "block whitespace-nowrap rounded-full px-10 py-4 text-[12px] font-medium leading-[16px]",
            isOutlined ? "border border-white/60 bg-white/10 text-[#FAFAFA]" : "bg-[#FAFAFA] text-[#12141B]",
            isOn && "wrapped-pop"
          )}
        >
          {label}
        </span>
      </span>
      <span
        className="w-px absolute bottom-[2px] h-[10px] -translate-x-1/2 bg-white/70"
        style={{ left: `${centerPct}%` }}
      />
    </div>
  );
}

// ---------- Rank: where the trader stands among all GMX traders ----------
type RankPictureProps = {
  // share of traders at or above this rank, in %
  topPct: number;
  label: string;
  // 0 → 1 while the rank number rolls down
  progress: number;
  isDone: boolean;
};

function SidePill({ label, isOn, style }: { label: string; isOn: boolean; style: CSSProperties }) {
  return (
    <span className={cx("absolute transition-opacity", isOn ? "opacity-100" : "opacity-0")} style={style}>
      {/* 2026-12-15 Figma (11, 13): the "You · …" label is the regular chip (was a small white pill) */}
      <span
        className={cx(
          "wrapped-label block whitespace-nowrap rounded-full px-[13.5px] py-[7.5px] text-[15px] font-medium leading-[20px] text-[#EEF0FF]",
          isOn && "wrapped-pop"
        )}
      >
        {label}
      </span>
    </span>
  );
}

// Card 11 · Ladder: a staircase of pixel squares, the top step is the top 1%; your step lights up last
const STEP_TOPS = [1, 2, 5, 10, 15, 25, 35, 50, 65, 80];
const STEP_CELL = 12;
const STEP_GAP = 3;

function getStepIndex(topPct: number) {
  const index = STEP_TOPS.findIndex((top) => topPct <= top);
  return index === -1 ? STEP_TOPS.length - 1 : index;
}

export function RankSteps({ topPct, label, progress, isDone }: RankPictureProps) {
  const you = useYouLabel();
  const rows = STEP_TOPS.length;
  const yourRow = getStepIndex(topPct);
  const rowsToLight = rows - yourRow;
  const litRows = Math.round(progress * rowsToLight);
  const height = rows * STEP_CELL + (rows - 1) * STEP_GAP;
  const rowWidth = (row: number) => {
    const cells = 2 + row * 2;
    return cells * STEP_CELL + (cells - 1) * STEP_GAP;
  };
  const yourCenterY = yourRow * (STEP_CELL + STEP_GAP) + STEP_CELL / 2;

  return (
    <div className="relative w-full" aria-hidden>
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full">
        {STEP_TOPS.map((_, row) => {
          const cells = 2 + row * 2;
          const fromBottom = rows - row;
          const isLit = row >= yourRow && fromBottom <= litRows;
          // Lit steps are filled; steps above you (and steps not lit yet) are outlines
          return Array.from({ length: cells }, (_, col) => (
            <Cell
              key={`${row}-${col}`}
              x={col * (STEP_CELL + STEP_GAP)}
              y={row * (STEP_CELL + STEP_GAP)}
              size={STEP_CELL}
              look={!isLit ? "line" : row === yourRow ? "lit" : "half"}
              color={row === yourRow ? YOU_BLUE : undefined}
            />
          ));
        })}
      </svg>
      <SidePill
        label={`${you} · ${label}`}
        isOn={isDone}
        style={{
          left: `${((rowWidth(yourRow) + 12) / W) * 100}%`,
          top: `${(yourCenterY / height) * 100}%`,
          transform: "translateY(-50%)",
        }}
      />
    </div>
  );
}

// Card 12 · Line: all traders in one row, fewest days on the left; the light runs to your square
const LINE_SQUARES = 20;
const LINE_CELL = 14;
const LINE_GAP = (W - LINE_SQUARES * LINE_CELL) / (LINE_SQUARES - 1);

export function RankLine({ topPct, label, progress, isDone, ends }: RankPictureProps & { ends: [string, string] }) {
  const you = useYouLabel();
  const yourIndex = Math.min(LINE_SQUARES - 1, Math.max(0, Math.round((1 - topPct / 100) * (LINE_SQUARES - 1))));
  const lit = Math.round(progress * (yourIndex + 1));
  const centerPct = ((yourIndex * (LINE_CELL + LINE_GAP) + LINE_CELL / 2) / W) * 100;

  return (
    <div className="flex w-full flex-col" aria-hidden>
      <Pin centerPct={centerPct} label={`${you} · ${label}`} isOn={isDone} />
      <svg viewBox={`0 0 ${W} ${LINE_CELL}`} className="block w-full">
        {Array.from({ length: LINE_SQUARES }, (_, i) => (
          <Cell
            key={i}
            x={i * (LINE_CELL + LINE_GAP)}
            y={0}
            size={LINE_CELL}
            look={i >= lit ? "line" : i === yourIndex ? "lit" : "half"}
          />
        ))}
      </svg>
      <Ends left={ends[0]} right={ends[1]} />
    </div>
  );
}

// ---------- Cards 1 and 7: months, 2 squares wide: 12 × (2 × 10 + 3) + 11 × 6 = 342 ----------
const MONTH_INITIALS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const BAR = 10;
const BAR_GAP = 3;
const BAR_ROW = BAR + BAR_GAP;
const MONTH_W = 2 * BAR + BAR_GAP;
const MONTH_STEP = MONTH_W + 6;

function MonthBars({
  up,
  down,
  caption,
  legend,
  animate,
}: {
  up: number[];
  down?: number[];
  caption?: string;
  legend?: [string, string];
  animate?: boolean;
}) {
  const upRows = Math.max(1, ...up.map((n) => Math.ceil(n / 2)));
  const downRows = down ? Math.max(1, ...down.map((n) => Math.ceil(n / 2))) : 0;
  const upH = upRows * BAR_ROW - BAR_GAP;
  const downTop = down ? upH + 11 : upH;
  const barsH = down ? downTop + downRows * BAR_ROW - BAR_GAP : upH;
  const height = barsH + 18;
  // one-sided bars: the busiest month is lit, the rest half
  const peak = down ? -1 : up.indexOf(Math.max(...up));
  const cells: ReactNode[] = [];

  up.forEach((count, m) => {
    const x0 = m * MONTH_STEP;
    if (count === 0 && !down) {
      // a month without trades keeps its place
      cells.push(<Cell key={`e${m}`} x={x0} y={upH - BAR} size={BAR} look="line" />);
    }
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / 2);
      cells.push(
        <Cell
          key={`u${m}-${i}`}
          x={x0 + (i % 2) * BAR_ROW}
          y={upH - BAR - row * BAR_ROW}
          size={BAR}
          look={down || m === peak ? "lit" : "half"}
          animate={animate}
          delay={150 + m * 45 + row * 35}
        />
      );
    }
    for (let i = 0; i < (down?.[m] ?? 0); i++) {
      const row = Math.floor(i / 2);
      cells.push(
        <Cell key={`d${m}-${i}`} x={x0 + (i % 2) * BAR_ROW} y={downTop + row * BAR_ROW} size={BAR} look="line" />
      );
    }
  });

  return (
    <div className="flex w-full flex-col gap-8">
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full overflow-visible" aria-hidden>
        {down && <line x1={0} x2={W} y1={upH + 5.5} y2={upH + 5.5} stroke={INK} strokeOpacity={0.5} />}
        {cells}
        {MONTH_INITIALS.map((letter, m) => (
          <text
            key={m}
            x={m * MONTH_STEP + MONTH_W / 2}
            y={height - 2}
            textAnchor="middle"
            fontSize={11}
            fill={INK}
            fillOpacity={m === peak ? 1 : 0.6}
          >
            {letter}
          </text>
        ))}
      </svg>
      {legend && (
        <div className="flex items-center gap-16 text-[13px] leading-[18px] text-white/70">
          <span className="flex items-center gap-6">
            <span className="size-10 rounded-[2px] bg-[#FAFAFA]" />
            {legend[0]}
          </span>
          <span className="flex items-center gap-6">
            <span className="size-10 rounded-[2px] border border-white/40" />
            {legend[1]}
          </span>
        </div>
      )}
      {caption && <Caption>{caption}</Caption>}
    </div>
  );
}

// ---------- Cards 2 and 15: the slider's own track, filled to the real answer, with your guess pinned ----------
const RULER_SQUARES = 18;
const RULER_GAP = 3;
const RULER_CELL = (W - (RULER_SQUARES - 1) * RULER_GAP) / RULER_SQUARES;

function GuessRuler({
  min,
  max,
  value,
  guess,
  animate,
}: {
  min: number;
  max: number;
  value: number;
  guess?: number;
  animate?: boolean;
}) {
  const toIndex = (n: number) =>
    Math.min(RULER_SQUARES - 1, Math.max(0, Math.round(((n - min) / (max - min)) * (RULER_SQUARES - 1))));
  const valueIndex = toIndex(value);
  const centerPct = (i: number) => ((i * (RULER_CELL + RULER_GAP) + RULER_CELL / 2) / W) * 100;

  return (
    <div className="flex w-full flex-col">
      {guess !== undefined && <Pin centerPct={centerPct(toIndex(guess))} label="Your guess" isOutlined />}
      <svg viewBox={`0 0 ${W} ${RULER_CELL}`} className="block w-full" aria-hidden>
        {Array.from({ length: RULER_SQUARES }, (_, i) => (
          <Cell
            key={i}
            x={i * (RULER_CELL + RULER_GAP)}
            y={0}
            size={RULER_CELL}
            look={i < valueIndex ? "half" : i === valueIndex ? "lit" : "line"}
            animate={animate && i <= valueIndex}
            delay={200 + i * 30}
          />
        ))}
      </svg>
      <Ends left={formatCount(min)} right={formatCount(max)} />
    </div>
  );
}

// ---------- Card 4: the streak on the calendar, one square per day, two days either side ----------
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayOf(index: number) {
  const date = new Date(Date.UTC(2026, 0, 1 + index));
  return { day: date.getUTCDate(), month: MONTH_SHORT[date.getUTCMonth()] };
}

function rangeLabel(from: number, to: number) {
  const a = dayOf(from);
  const b = dayOf(to);
  return a.month === b.month ? `${a.day}–${b.day} ${a.month}` : `${a.day} ${a.month} – ${b.day} ${b.month}`;
}

// A streak day (design review, 2026-12-10): a glossy green ball with a dark tick; the balls pop in one after another and each
// tick draws itself. Days either side are plain rings (no trade) or soft discs (traded, not part of the streak).
const TICK_INK = "#0B1033";

function CheckDay({
  x,
  size,
  ids,
  animate,
  delay,
}: {
  x: number;
  size: number;
  ids: { ball: string; glow: string };
  animate?: boolean;
  delay: number;
}) {
  const r = size / 2;
  const cx = x + r;
  const at = (fx: number, fy: number) => `${x + fx * size} ${fy * size}`;
  return (
    <g
      className={animate ? "wrapped-check" : undefined}
      style={
        animate ? { animationDelay: `${delay}ms`, transformBox: "fill-box", transformOrigin: "center" } : undefined
      }
    >
      <circle cx={cx} cy={r} r={r * 1.3} fill={`url(#${ids.glow})`} />
      <circle cx={cx} cy={r} r={r - 0.5} fill={`url(#${ids.ball})`} />
      <path
        d={`M${at(0.29, 0.53)} L${at(0.43, 0.67)} L${at(0.71, 0.37)}`}
        fill="none"
        stroke={TICK_INK}
        strokeWidth={size * 0.1}
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        className={animate ? "wrapped-check-tick" : undefined}
        style={animate ? { animationDelay: `${delay + 170}ms` } : undefined}
      />
    </g>
  );
}

function StreakRun({
  days,
  start,
  length,
  animate,
}: {
  days: number[];
  start: number;
  length: number;
  animate?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const ids = { ball: `wrapped-ball-${uid}`, glow: `wrapped-glow-${uid}` };
  let lastDay = days.length - 1;
  while (lastDay > 0 && days[lastDay] < 0) lastDay--;
  const from = Math.max(0, start - 2);
  const to = Math.min(lastDay, start + length + 1);
  const count = to - from + 1;
  const cell = Math.min(30, W / (1.2 * count - 0.2));
  const step = cell * 1.2;
  const runX = (start - from) * step;
  const runW = length * step - cell * 0.2;
  const bracketY = cell + 10;

  return (
    <div className="flex w-full flex-col gap-6">
      <svg viewBox={`0 0 ${W} ${bracketY + 2}`} className="block w-full overflow-visible" aria-hidden>
        <defs>
          <radialGradient id={ids.ball} cx="38%" cy="32%" r="75%">
            <stop offset="0" stopColor="#B4F2A4" />
            <stop offset="0.45" stopColor="#7AD66A" />
            <stop offset="1" stopColor="#4CAF3E" />
          </radialGradient>
          <radialGradient id={ids.glow}>
            <stop offset="0.7" stopColor="#7AD66A" stopOpacity={0.45} />
            <stop offset="1" stopColor="#7AD66A" stopOpacity={0} />
          </radialGradient>
        </defs>
        {Array.from({ length: count }, (_, k) => {
          const i = from + k;
          const isRun = i >= start && i < start + length;
          if (isRun)
            return (
              <CheckDay key={i} x={k * step} size={cell} ids={ids} animate={animate} delay={200 + (i - start) * 110} />
            );
          const isTraded = days[i] > 0;
          return (
            <circle
              key={i}
              cx={k * step + cell / 2}
              cy={cell / 2}
              r={cell / 2 - 1}
              fill={INK}
              fillOpacity={isTraded ? 0.3 : 0}
              stroke={INK}
              strokeOpacity={isTraded ? 0 : 0.4}
            />
          );
        })}
        <path
          d={`M${runX + 0.5} ${bracketY - 5} V${bracketY} H${runX + runW - 0.5} V${bracketY - 5}`}
          fill="none"
          stroke={INK}
          strokeOpacity={0.6}
        />
      </svg>
      <p className="text-[13px] leading-[18px] text-white/70" style={{ paddingLeft: `${(runX / W) * 100}%` }}>
        {rangeLabel(start, start + length - 1)}
      </p>
    </div>
  );
}

// ---------- Card 5: 100 squares = all your closed trades, filled from the bottom ----------
function PercentGrid({ percent, caption, animate }: { percent: number; caption: string; animate?: boolean }) {
  const lit = Math.round(percent);
  return (
    <div className="flex w-full flex-col gap-8">
      <svg viewBox="0 0 167 167" className="block w-full" aria-hidden>
        {Array.from({ length: 100 }, (_, i) => {
          const row = Math.floor(i / 10);
          const col = i % 10;
          const order = (9 - row) * 10 + col;
          const isLit = order < lit;
          return (
            <Cell
              key={i}
              x={col * 17}
              y={row * 17}
              size={14}
              look={isLit ? "lit" : "line"}
              animate={animate && isLit}
              delay={150 + order * 10}
            />
          );
        })}
      </svg>
      <Caption>{caption}</Caption>
    </div>
  );
}

// ---------- Card 6: 100 squares split into longs and shorts ----------
const SPLIT_COLS = 20;
const SPLIT_ROWS = 5;
const SPLIT_CELL = 14;
const SPLIT_GAP = (W - SPLIT_COLS * SPLIT_CELL) / (SPLIT_COLS - 1);
// 2026-12-15 design review ("add animation for these squares"): the bar shows all dark, then once it is in (the
// picture comes in at 600 ms) the long side lights up square by square, column by column, each with a small pop
const SPLIT_START = 800;
const SPLIT_STEP = 14;

function SplitBar({
  leftPct,
  leftLabel,
  rightLabel,
  animate,
}: {
  leftPct: number;
  leftLabel: string;
  rightLabel: string;
  animate?: boolean;
}) {
  const left = Math.round(leftPct);
  const height = SPLIT_ROWS * SPLIT_CELL + (SPLIT_ROWS - 1) * SPLIT_GAP;
  // 2026-12-14 design review (Figma 06 Long vs short): green squares for a bull (mostly long), red for a bear
  const color = left >= 50 ? "#75FAA8" : "#FA757C";
  // 2026-12-14 design review: the empty squares are filled with a dark tint, no border; they are the short side, so
  // dark red (Figma #3A2C2D): "dimmed squares are connected to short"
  const emptyColor = "#3A2C2D";
  return (
    <div className="flex w-full flex-col gap-8">
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full" aria-hidden>
        {Array.from({ length: SPLIT_COLS * SPLIT_ROWS }, (_, i) => {
          const col = Math.floor(i / SPLIT_ROWS);
          const row = i % SPLIT_ROWS;
          const isLeft = i < left;
          return (
            <Cell
              key={i}
              x={col * (SPLIT_CELL + SPLIT_GAP)}
              y={row * (SPLIT_CELL + SPLIT_GAP)}
              size={SPLIT_CELL}
              look="lit"
              color={isLeft ? color : emptyColor}
              animate={animate && isLeft}
              delay={SPLIT_START + i * SPLIT_STEP}
              sweepFrom={emptyColor}
            />
          );
        })}
      </svg>
      <div className="flex justify-between text-[15px] font-medium leading-[20px]">
        <span className="text-[#FAFAFA]">{leftLabel}</span>
        <span className="text-white/60">{rightLabel}</span>
      </div>
    </div>
  );
}

// ---------- Card 8: a seesaw of trades ----------
// Longs (6) on the left, shorts (4) on the right; your 2 trades land on the light side and level it
const SAW = 16;
const SAW_STEP = 18;
const sawX = (col: number) => 1 + col * SAW_STEP;

function Seesaw({ animate }: { animate?: boolean }) {
  const reduced = usePrefersReducedMotion();
  const shouldMove = Boolean(animate) && !reduced;
  const [isLevel, setIsLevel] = useState(!shouldMove);
  useEffect(() => {
    if (!shouldMove) return;
    const timer = window.setTimeout(() => setIsLevel(true), 900);
    return () => window.clearTimeout(timer);
  }, [shouldMove]);

  const beamY = 3 * SAW_STEP;
  const pivotTop = beamY + SAW;
  const height = beamY + 4 * SAW_STEP;
  const labelY = beamY + SAW + 22;
  const beam: ReactNode[] = [];
  for (let c = 0; c < 19; c++) beam.push(<Cell key={`b${c}`} x={sawX(c)} y={beamY} size={SAW} look="half" />);
  for (let r = 1; r <= 3; r++) {
    for (const c of [1, 2])
      beam.push(<Cell key={`l${r}-${c}`} x={sawX(c)} y={beamY - r * SAW_STEP} size={SAW} look="line" />);
  }
  for (let r = 1; r <= 2; r++) {
    for (const c of [16, 17]) {
      beam.push(<Cell key={`s${r}-${c}`} x={sawX(c)} y={beamY - r * SAW_STEP} size={SAW} look="line" />);
    }
  }
  for (const c of [16, 17]) {
    beam.push(
      <Cell key={`y${c}`} x={sawX(c)} y={beamY - 3 * SAW_STEP} size={SAW} look="lit" animate={animate} delay={450} />
    );
  }
  const pivot = [[9], [8, 9, 10], [7, 8, 9, 10, 11]].flatMap((cols, r) =>
    cols.map((c) => <Cell key={`p${r}-${c}`} x={sawX(c)} y={pivotTop + 2 + r * SAW_STEP} size={SAW} look="half" />)
  );

  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="block w-full overflow-visible" aria-hidden>
      <g
        style={{
          transform: `rotate(${isLevel ? 0 : -6}deg)`,
          transformOrigin: `${sawX(9) + SAW / 2}px ${pivotTop}px`,
          transition: "transform 800ms cubic-bezier(0.34, 1.4, 0.5, 1)",
        }}
      >
        {beam}
        <text x={36} y={labelY} textAnchor="middle" fontSize={13} fill={INK} fillOpacity={0.7}>
          Longs
        </text>
        <text x={306} y={labelY} textAnchor="middle" fontSize={13} fill={INK} fillOpacity={0.7}>
          Shorts
        </text>
        <g style={{ opacity: isLevel ? 1 : 0, transition: "opacity 200ms ease-out 300ms" }}>
          <rect x={237} y={-2} width={44} height={20} rx={10} fill={INK} />
          <text x={259} y={12} textAnchor="middle" fontSize={12} fontWeight={500} fill={DARK}>
            You
          </text>
        </g>
      </g>
      {pivot}
    </svg>
  );
}

// ---------- Card 9: a shield filled to the share of trades with a stop-loss ----------
const SHIELD = [
  "###########",
  "###########",
  "###########",
  "###########",
  "###########",
  "###########",
  "###########",
  ".#########.",
  ".#########.",
  "..#######..",
  "...#####...",
  "....###....",
  ".....#.....",
];

function ShieldFill({ percent, animate }: { percent: number; animate?: boolean }) {
  const cells = SHIELD.flatMap((row, y) => row.split("").flatMap((ch, x) => (ch === "#" ? [{ x, y }] : [])));
  // fills from the bottom row up
  const order = [...cells].sort((a, b) => b.y - a.y || a.x - b.x);
  const lit = new Set(order.slice(0, Math.round((percent / 100) * cells.length)).map((c) => c.y * 100 + c.x));
  return (
    <svg viewBox="0 0 152 180" className="block w-full max-w-[152px]" aria-hidden>
      {cells.map(({ x, y }) => {
        const isLit = lit.has(y * 100 + x);
        return (
          <Cell
            key={`${x}-${y}`}
            x={x * 14}
            y={y * 14}
            size={12}
            look={isLit ? "lit" : "line"}
            animate={animate && isLit}
            delay={150 + (12 - y) * 70}
          />
        );
      })}
    </svg>
  );
}

// ---------- Card 10: a jar of saved fees, one square per $10 ----------
const JAR = [
  "..######..",
  "...####...",
  ".########.",
  "#........#",
  "#........#",
  "#........#",
  "#........#",
  "#........#",
  "#........#",
  ".########.",
];

function SavingsJar({
  squares,
  caption,
  hideUsd,
  animate,
}: {
  squares: number;
  caption: string;
  hideUsd?: boolean;
  animate?: boolean;
}) {
  const glass = JAR.flatMap((row, y) => row.split("").flatMap((ch, x) => (ch === "#" ? [{ x, y }] : [])));
  // coins fill the inside (8 wide, 6 high) from the bottom row up
  const coins = Array.from({ length: Math.min(48, squares) }, (_, k) => ({
    x: 1 + (k % 8),
    y: 8 - Math.floor(k / 8),
    k,
  }));
  return (
    <div className="flex flex-col gap-8">
      <svg viewBox="0 0 138 138" className="block w-[124px]" aria-hidden>
        {glass.map(({ x, y }) => (
          <Cell key={`g${x}-${y}`} x={x * 14} y={y * 14} size={12} look="half" />
        ))}
        {coins.map(({ x, y, k }) => (
          <Cell key={`c${k}`} x={x * 14} y={y * 14} size={12} look="lit" animate={animate} delay={200 + k * 45} />
        ))}
      </svg>
      {!hideUsd && <Caption>{caption}</Caption>}
    </div>
  );
}

// ---------- Card 13: 1,000 squares = all GMX volume that month; yours light up ----------
const SHARE_COLS = 40;
const SHARE_ROWS = 25;
const SHARE_CELL = 7;
const SHARE_STEP = SHARE_CELL + (W - SHARE_COLS * SHARE_CELL) / (SHARE_COLS - 1);
const SHARE_BLOCK = { col: 22, row: 9, width: 4 };

function ShareGrid({
  squares,
  label,
  caption,
  animate,
}: {
  squares: number;
  label: string;
  caption?: string;
  animate?: boolean;
}) {
  const height = SHARE_ROWS * SHARE_STEP - (SHARE_STEP - SHARE_CELL);
  const yours = new Map<number, number>();
  for (let k = 0; k < squares; k++) {
    const row = SHARE_BLOCK.row + Math.floor(k / SHARE_BLOCK.width);
    yours.set(row * SHARE_COLS + SHARE_BLOCK.col + (k % SHARE_BLOCK.width), k);
  }
  // 2026-12-15 design review ("align the pill properly", Figma 13): the chip sits 7 after your last square and is
  // centred on your squares (it was half a square high and 10 away)
  const blockRows = Math.ceil(squares / SHARE_BLOCK.width);
  const pillLeft = (SHARE_BLOCK.col + SHARE_BLOCK.width - 1) * SHARE_STEP + SHARE_CELL + 7;
  const pillTop = SHARE_BLOCK.row * SHARE_STEP + (blockRows * SHARE_STEP - (SHARE_STEP - SHARE_CELL)) / 2;

  return (
    <div className="flex w-full flex-col gap-8">
      <div className="relative w-full">
        <svg viewBox={`0 0 ${W} ${height}`} className="block w-full" aria-hidden>
          {Array.from({ length: SHARE_COLS * SHARE_ROWS }, (_, i) => {
            const k = yours.get(i);
            return (
              <Cell
                key={i}
                x={(i % SHARE_COLS) * SHARE_STEP}
                y={Math.floor(i / SHARE_COLS) * SHARE_STEP}
                size={SHARE_CELL}
                look={k === undefined ? "faint" : "lit"}
                color={k === undefined ? undefined : YOU_BLUE}
                animate={animate && k !== undefined}
                delay={500 + (k ?? 0) * 70}
              />
            );
          })}
        </svg>
        <SidePill
          label={label}
          isOn
          style={{
            left: `${(pillLeft / W) * 100}%`,
            top: `${(pillTop / height) * 100}%`,
            transform: "translateY(-50%)",
          }}
        />
      </div>
      {caption && <Caption>{caption}</Caption>}
    </div>
  );
}

// ---------- Card 16: the market tribes, yours lit (6, or 7 with Blue Chipper; an odd last tile sits centred) ----------
function TribeTiles({
  tribes,
  picked,
  animate,
}: {
  tribes: { name: string; symbols: string[] }[];
  picked: string;
  animate?: boolean;
}) {
  return (
    <div className="flex w-full flex-wrap justify-center gap-8">
      {tribes.map((tribe) => {
        const isYours = tribe.name === picked;
        return (
          <div
            key={tribe.name}
            className={cx(
              "flex min-h-[72px] basis-[calc((100%-16px)/3)] flex-col justify-between gap-8 rounded-12 p-10",
              // 2026-12-10: your tribe is a lit tile, like the right answer in the guess grids
              // 2026-12-10 Figma design (16 market tribe): the other tiles get a blue gradient hairline (.wrapped-ring-tribe)
              isYours ? "wrapped-tile-lit" : "wrapped-ring-tribe border text-white/60",
              isYours && animate && "wrapped-pop wrapped-d3"
            )}
          >
            <span className={cx("flex", !isYours && "opacity-60")}>
              {tribe.symbols.map((symbol, i) => (
                <span
                  key={symbol}
                  className={cx("rounded-full", { "-ml-6": i > 0 })}
                  style={{ zIndex: tribe.symbols.length - i }}
                >
                  <TokenIcon symbol={symbol} displaySize={20} className="block" />
                </span>
              ))}
            </span>
            <span className="text-[13px] font-medium leading-[16px]">{tribe.name}</span>
          </div>
        );
      })}
    </div>
  );
}

// ---------- Card 16 answer: only your tribe (2026-12-14 design review, A · only my tribe) ----------
// The tribe is asked now, so the answer no longer repeats all 7 tiles: just your tribe's coins, big and overlapping
// like on its tile, in the spot of the trader type icon
function TribeCoins({ symbols, animate }: { symbols: string[]; animate?: boolean }) {
  return (
    <span className={cx("flex justify-center", animate && "wrapped-pop wrapped-d3")}>
      {symbols.map((symbol, i) => (
        <span key={symbol} className={cx("rounded-full", { "-ml-24": i > 0 })} style={{ zIndex: symbols.length - i }}>
          <TokenIcon symbol={symbol} displaySize={88} className="block" />
        </span>
      ))}
    </span>
  );
}

// ---------- Any card picture ----------
// ---------- Biggest win (new card idea): the market that day, 1 column = 1 hour ----------
// A pixel area chart: each column fills up to the price that hour; bright while the trade was open
const MOVE_ROWS = 8;
const MOVE_CELL = 12;

function MarketMove({
  path,
  open,
  close,
  caption,
  animate,
}: {
  path: number[];
  open: number;
  close: number;
  caption: string;
  animate?: boolean;
}) {
  const gap = (W - path.length * MOVE_CELL) / (path.length - 1);
  const step = MOVE_CELL + gap;
  return (
    <div className="flex w-full flex-col gap-8">
      <svg viewBox={`0 0 ${W} ${MOVE_ROWS * step - gap}`} className="block w-full" aria-hidden>
        {path.flatMap((level, col) =>
          Array.from({ length: Math.min(level, MOVE_ROWS) }, (_, i) => (
            <Cell
              key={`${col}-${i}`}
              x={col * step}
              y={(MOVE_ROWS - 1 - i) * step}
              size={MOVE_CELL}
              look={col >= open && col <= close ? "lit" : "half"}
              animate={animate}
              delay={100 + col * 30 + i * 10}
            />
          ))
        )}
      </svg>
      <Caption>{caption}</Caption>
    </div>
  );
}

// ---------- GMX in 2026 (new card idea): a pixel globe and the asset classes ----------
// A wireframe globe of squares: rim, equator and meridians bright, two latitudes half, the rest faint
const GLOBE_SIZE = 17;
const GLOBE_STEP = 10;

function globeLook(x: number, y: number): Look | undefined {
  const c = (GLOBE_SIZE - 1) / 2;
  const dx = x - c;
  const dy = y - c;
  const distance = Math.sqrt(dx * dx + dy * dy);
  if (distance > c + 0.5) return undefined;
  if (distance > c - 0.5 || dx === 0 || dy === 0) return "lit";
  const meridian = Math.sqrt(Math.max(0, 1 - (dy / c) ** 2)) * (c / 2);
  if (Math.abs(Math.abs(dx) - meridian) < 0.5) return "lit";
  if (Math.abs(dy) === c / 2) return "half";
  return "faint";
}

// 2026-12-10 Figma design (full-year "GMX in 2026"): the globe alone, no asset-class chips and no "Bright = you traded
// it" caption; the 2027 chip under the stats still names what's next. `classes` stays in the data for that chip.
function AssetGlobe({
  isCompact,
  animate,
}: {
  // smaller when the card also carries a stats row
  isCompact?: boolean;
  animate?: boolean;
}) {
  const size = GLOBE_SIZE * GLOBE_STEP;
  return (
    <div className="flex w-full flex-col items-center gap-12">
      <svg viewBox={`0 0 ${size} ${size}`} className={cx("block", isCompact ? "w-[34%]" : "w-[46%]")} aria-hidden>
        {Array.from({ length: GLOBE_SIZE * GLOBE_SIZE }, (_, i) => {
          const x = i % GLOBE_SIZE;
          const y = Math.floor(i / GLOBE_SIZE);
          const look = globeLook(x, y);
          if (!look) return null;
          return (
            <Cell
              key={i}
              x={x * GLOBE_STEP}
              y={y * GLOBE_STEP}
              size={GLOBE_STEP - 1}
              look={look}
              animate={animate && look === "lit"}
              delay={100 + (x + y) * 18}
            />
          );
        })}
      </svg>
    </div>
  );
}

export function PictureView({
  picture,
  guess,
  hideUsd,
  animate,
}: {
  picture: Picture;
  // slider guesses: where the trader's guess sits on the track
  guess?: number;
  hideUsd?: boolean;
  animate?: boolean;
}) {
  switch (picture.kind) {
    case "months":
      return <MonthBars {...picture} animate={animate} />;
    case "ruler":
      return <GuessRuler {...picture} guess={guess} animate={animate} />;
    case "streak":
      return <StreakRun {...picture} animate={animate} />;
    case "percent":
      return <PercentGrid {...picture} animate={animate} />;
    case "split":
      return <SplitBar {...picture} animate={animate} />;
    case "seesaw":
      return <Seesaw animate={animate} />;
    case "shield":
      return <ShieldFill {...picture} animate={animate} />;
    case "jar":
      return <SavingsJar {...picture} hideUsd={hideUsd} animate={animate} />;
    case "share":
      return <ShareGrid {...picture} animate={animate} />;
    case "tribes":
      return <TribeTiles {...picture} animate={animate} />;
    case "tribe":
      return <TribeCoins {...picture} animate={animate} />;
    case "move":
      return <MarketMove {...picture} animate={animate} />;
    case "globe":
      return <AssetGlobe isCompact={picture.isCompact} animate={animate} />;
  }
}
