import cx from "classnames";
import { memo, useMemo, type CSSProperties } from "react";

import TokenIcon from "components/TokenIcon/TokenIcon";

import type { WrappedPicture } from "./wrappedCards";

// pictures are drawn on the 342px text column of a 390px phone and scale to the column
const W = 342;
const INK = "#FAFAFA";
const YOU_BLUE = "#758CF4";

type Look = "lit" | "line" | "faint";
const FILL: Record<Look, number> = { lit: 1, line: 0, faint: 0.2 };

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
  /** the colour the square starts in before it lights up, in place of the pop in */
  sweepFrom?: string;
}) {
  const isFilled = look !== "line";
  const sweeps = Boolean(animate) && isFilled && Boolean(sweepFrom);
  const pops = Boolean(animate) && isFilled && !sweeps;
  const style = useMemo(() => {
    const cellStyle: CSSProperties = { transition: "fill-opacity 220ms ease-out, stroke-opacity 220ms ease-out" };
    if (pops || sweeps) {
      Object.assign(cellStyle, { animationDelay: `${delay}ms`, transformBox: "fill-box", transformOrigin: "center" });
    }
    if (sweeps) Object.assign(cellStyle, { "--wrapped-from": sweepFrom });
    return cellStyle;
  }, [delay, pops, sweepFrom, sweeps]);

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

function getSidePillStyle(left: number, top: number): CSSProperties {
  return { left: `${left * 100}%`, top: `${top * 100}%`, transform: "translateY(-50%)" };
}

function SidePill({ label, isOn, style }: { label: string; isOn: boolean; style: CSSProperties }) {
  return (
    <span className={cx("absolute transition-opacity", isOn ? "opacity-100" : "opacity-0")} style={style}>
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

// a staircase of squares, the top step is the top 1%; the trader's step lights up last
const STEP_TOPS = [1, 2, 5, 10, 15, 25, 35, 50, 65, 80];
const STEP_CELL = 12;
const STEP_GAP = 3;

function getStepIndex(topPct: number) {
  const index = STEP_TOPS.findIndex((top) => topPct <= top);
  return index === -1 ? STEP_TOPS.length - 1 : index;
}

function getStepRowWidth(row: number) {
  const cells = 2 + row * 2;
  return cells * STEP_CELL + (cells - 1) * STEP_GAP;
}

export function WrappedRankSteps({
  topPct,
  label,
  progress,
  isDone,
}: {
  topPct: number;
  label: string;
  /** 0 → 1 while the rank rolls down */
  progress: number;
  isDone: boolean;
}) {
  const rows = STEP_TOPS.length;
  const yourRow = getStepIndex(topPct);
  const litRows = Math.round(progress * (rows - yourRow));
  const height = rows * STEP_CELL + (rows - 1) * STEP_GAP;
  const yourCenterY = yourRow * (STEP_CELL + STEP_GAP) + STEP_CELL / 2;
  const pillStyle = useMemo(
    () => getSidePillStyle((getStepRowWidth(yourRow) + 12) / W, yourCenterY / height),
    [height, yourCenterY, yourRow]
  );

  return (
    <div className="relative w-full" aria-hidden>
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full">
        {STEP_TOPS.map((_, row) => {
          const cells = 2 + row * 2;
          const isLit = row >= yourRow && rows - row <= litRows;
          return Array.from({ length: cells }, (_, col) => (
            <Cell
              key={`${row}-${col}`}
              x={col * (STEP_CELL + STEP_GAP)}
              y={row * (STEP_CELL + STEP_GAP)}
              size={STEP_CELL}
              look={!isLit ? "line" : "lit"}
              color={row === yourRow ? YOU_BLUE : undefined}
            />
          ));
        })}
      </svg>
      <SidePill label={label} isOn={isDone} style={pillStyle} />
    </div>
  );
}

// 100 squares split into longs and shorts; the long side lights up column by column once the bar is in
const SPLIT_COLS = 20;
const SPLIT_ROWS = 5;
const SPLIT_CELL = 14;
const SPLIT_GAP = (W - SPLIT_COLS * SPLIT_CELL) / (SPLIT_COLS - 1);
const SPLIT_START = 800;
const SPLIT_STEP = 14;
const SPLIT_SHORT_COLOR = "#3A2C2D";

function SplitBar({
  longPct,
  longLabel,
  shortLabel,
  animate,
}: {
  longPct: number;
  longLabel: string;
  shortLabel: string;
  animate?: boolean;
}) {
  const height = SPLIT_ROWS * SPLIT_CELL + (SPLIT_ROWS - 1) * SPLIT_GAP;
  const color = longPct >= 50 ? "#75FAA8" : "#FA757C";

  return (
    <div className="flex w-full flex-col gap-8">
      <svg viewBox={`0 0 ${W} ${height}`} className="block w-full" aria-hidden>
        {Array.from({ length: SPLIT_COLS * SPLIT_ROWS }, (_, i) => {
          const isLong = i < longPct;
          return (
            <Cell
              key={i}
              x={Math.floor(i / SPLIT_ROWS) * (SPLIT_CELL + SPLIT_GAP)}
              y={(i % SPLIT_ROWS) * (SPLIT_CELL + SPLIT_GAP)}
              size={SPLIT_CELL}
              look="lit"
              color={isLong ? color : SPLIT_SHORT_COLOR}
              animate={animate && isLong}
              delay={SPLIT_START + i * SPLIT_STEP}
              sweepFrom={SPLIT_SHORT_COLOR}
            />
          );
        })}
      </svg>
      <div className="flex justify-between text-[15px] font-medium leading-[20px]">
        <span className="text-[#FAFAFA]">{longLabel}</span>
        <span className="text-white/60">{shortLabel}</span>
      </div>
    </div>
  );
}

// 1,000 squares = all GMX volume that month; the trader's squares light up
const SHARE_COLS = 40;
const SHARE_ROWS = 25;
const SHARE_CELL = 7;
const SHARE_STEP = SHARE_CELL + (W - SHARE_COLS * SHARE_CELL) / (SHARE_COLS - 1);
const SHARE_BLOCK = { col: 22, row: 9, width: 4 };

function ShareGrid({ squares, label, animate }: { squares: number; label: string; animate?: boolean }) {
  const height = SHARE_ROWS * SHARE_STEP - (SHARE_STEP - SHARE_CELL);
  const yours = new Map<number, number>();
  for (let k = 0; k < squares; k++) {
    const row = SHARE_BLOCK.row + Math.floor(k / SHARE_BLOCK.width);
    yours.set(row * SHARE_COLS + SHARE_BLOCK.col + (k % SHARE_BLOCK.width), k);
  }
  const blockRows = Math.ceil(squares / SHARE_BLOCK.width);
  const pillLeft = (SHARE_BLOCK.col + SHARE_BLOCK.width - 1) * SHARE_STEP + SHARE_CELL + 7;
  const pillTop = SHARE_BLOCK.row * SHARE_STEP + (blockRows * SHARE_STEP - (SHARE_STEP - SHARE_CELL)) / 2;
  const pillStyle = useMemo(() => getSidePillStyle(pillLeft / W, pillTop / height), [height, pillLeft, pillTop]);

  return (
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
      <SidePill label={label} isOn style={pillStyle} />
    </div>
  );
}

function TribeCoins({ symbols, animate }: { symbols: string[]; animate?: boolean }) {
  return (
    <span className={cx("flex justify-center", animate && "wrapped-pop wrapped-d3")}>
      {symbols.map((symbol, i) => (
        // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- a fixed set of coins
        <span key={symbol} className={cx("rounded-full", { "-ml-24": i > 0 })} style={{ zIndex: symbols.length - i }}>
          <TokenIcon symbol={symbol} displaySize={88} className="block" />
        </span>
      ))}
    </span>
  );
}

export function WrappedPictureView({ picture, animate }: { picture: WrappedPicture; animate?: boolean }) {
  switch (picture.kind) {
    case "split":
      return <SplitBar {...picture} animate={animate} />;
    case "share":
      return <ShareGrid {...picture} animate={animate} />;
    case "tribe":
      return <TribeCoins {...picture} animate={animate} />;
  }
}

// a 16×16 pixel face for the guess score; "+" is half-lit
const SOCRATES = [
  "......####......",
  "....########....",
  "...##########...",
  "..############..",
  "..############..",
  ".+############+.",
  ".+###..##..###+.",
  "..############..",
  "..######+#####..",
  "..####++++####..",
  "..##+......+##..",
  ".##+#+####+#+##.",
  ".#+#+#+##+#+#+#.",
  "..#+#+#++#+#+#..",
  "...#+#+#+#+#+...",
  ".....#+#+#+.....",
];

export const WrappedSocratesFace = memo(function WrappedSocratesFace({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="shrink-0">
      {SOCRATES.flatMap((row, y) =>
        row
          .split("")
          .map((ch, x) =>
            ch === "#" || ch === "+" ? (
              <rect
                key={`${x}-${y}`}
                x={x + 0.06}
                y={y + 0.06}
                width={0.88}
                height={0.88}
                rx={0.08}
                fill="currentColor"
                fillOpacity={ch === "+" ? 0.5 : undefined}
              />
            ) : null
          )
      )}
    </svg>
  );
});
