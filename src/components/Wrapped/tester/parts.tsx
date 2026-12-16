// Wrapped prototype (design review only): the story parts from Figma "Wrapped 2026" › 10 · Story frame.
import cx from "classnames";
import {
  Children,
  cloneElement,
  createContext,
  CSSProperties,
  Fragment,
  isValidElement,
  MouseEvent,
  ReactNode,
  RefObject,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import TokenIcon from "components/TokenIcon/TokenIcon";

import WalletIcon from "img/ic_wallet.svg?react";

import GmxLogo from "./assets/gmx_logo.svg?react";
import ArrowNextIcon from "./assets/ic_arrow_next.svg?react";
import ArrowPrevIcon from "./assets/ic_arrow_prev.svg?react";
import CloseIcon from "./assets/ic_close.svg?react";
import ShareIcon from "./assets/ic_share.svg?react";
import SoundOffIcon from "./assets/ic_sound_off.svg?react";
import SoundOnIcon from "./assets/ic_sound_on.svg?react";
import type { Visual } from "./data";
import { setIsSoundOn, useIsSoundOn } from "./sound";
import { TraderIcon } from "./traderIcons";

// Fixed brand look (story look A): white text on the darker GMX blue, same in light and dark app themes.
export const INK = "text-[#12141B]";

export type SegmentState = "seen" | "current" | "next";

// The wide share image (fix 5): every card laid out in the wide shape, text beside or above its picture
export const WideContext = createContext(false);

// 2026-12-16 design review (Figma "Share cards · Poster", the designer's example cards): the wide share image. Two
// cards take their own wide shape there: Long vs short sets its picture beside the words, the heatmap runs its months
// in two rows of six
export const WideShareContext = createContext(false);

// Fits a block drawn for the 342px phone text column into its box. It measures the drawn squares and labels
// (not the empty column around them), scales them up to maxScale to fill the box and centres them.
export function FitBox({
  children,
  className,
  maxScale = 1,
  align = "center",
}: {
  children: ReactNode;
  className?: string;
  maxScale?: number;
  // start: the drawn content lines up with the box's left edge (a strip under left-aligned text)
  align?: "center" | "start";
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 1, x: 0, y: 0 });

  useLayoutEffect(() => {
    const box = boxRef.current;
    const inner = innerRef.current;
    if (!box || !inner) return;
    const measure = () => {
      const width = inner.offsetWidth;
      const height = inner.offsetHeight;
      if (!width || !height || !box.clientWidth || !box.clientHeight) return;
      const innerRect = inner.getBoundingClientRect();
      const current = innerRect.width / width || 1;
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      const add = (rect: DOMRect) => {
        if (!rect.width || !rect.height) return;
        left = Math.min(left, (rect.left - innerRect.left) / current);
        top = Math.min(top, (rect.top - innerRect.top) / current);
        right = Math.max(right, (rect.right - innerRect.left) / current);
        bottom = Math.max(bottom, (rect.bottom - innerRect.top) / current);
      };
      // count what is drawn: squares, icons, filled or outlined boxes and the words themselves,
      // not the full-width wrappers and paragraphs around them
      inner.querySelectorAll("*").forEach((el) => {
        if (el instanceof SVGSVGElement) return;
        if (el instanceof SVGElement || el instanceof HTMLImageElement) {
          add(el.getBoundingClientRect());
          return;
        }
        const style = window.getComputedStyle(el);
        const hasBox =
          style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
          style.backgroundImage !== "none" ||
          parseFloat(style.borderTopWidth) > 0 ||
          parseFloat(style.borderLeftWidth) > 0;
        if (hasBox) add(el.getBoundingClientRect());
      });
      const words = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = words.nextNode(); node; node = words.nextNode()) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        add(range.getBoundingClientRect());
      }
      if (!Number.isFinite(left)) {
        left = 0;
        top = 0;
        right = width;
        bottom = height;
      }
      const scale = Math.min(maxScale, box.clientWidth / (right - left), box.clientHeight / (bottom - top));
      // the inner block scales around its centre, so move the drawn content's centre (or left edge) into place
      const x =
        align === "start"
          ? -box.clientWidth / 2 - (left - width / 2) * scale
          : (width / 2 - (left + right) / 2) * scale;
      const y = (height / 2 - (top + bottom) / 2) * scale;
      setFit((prev) => (prev.scale === scale && prev.x === x && prev.y === y ? prev : { scale, x, y }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [maxScale, align]);

  return (
    <div ref={boxRef} className={cx("flex items-center justify-center", className)}>
      <div
        ref={innerRef}
        className="w-[342px] shrink-0 [&>*]:mx-auto"
        style={{ transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.scale})` }}
      >
        {children}
      </div>
    </div>
  );
}

export function ProgressBar({
  count,
  index,
  fill,
}: {
  count: number;
  index: number;
  // current segment: "none" = waits for input, "full" = no timer, number = play over N ms
  fill: {
    mode: "none" | "full" | "play";
    durationMs?: number;
    isPaused?: boolean;
    // shot mode: start part-way through (0–1)
    startAt?: number;
    key?: string;
    onEnd?: () => void;
  };
}) {
  return (
    <div className="flex w-full gap-4 pr-4">
      {Array.from({ length: count }, (_, i) => {
        const state: SegmentState = i < index ? "seen" : i === index ? "current" : "next";
        return (
          <div key={i} className="relative h-3 min-w-1 flex-1 overflow-hidden rounded-2 bg-white/35">
            {state === "seen" && <div className="absolute inset-0 bg-[#FAFAFA]" />}
            {state === "current" && fill.mode === "full" && <div className="absolute inset-0 bg-[#FAFAFA]" />}
            {state === "current" && fill.mode === "play" && (
              <div
                key={fill.key}
                className="wrapped-segment-fill absolute inset-0 bg-[#FAFAFA]"
                style={{
                  animationDuration: `${fill.durationMs}ms`,
                  animationPlayState: fill.isPaused ? "paused" : "running",
                  animationDelay: fill.startAt ? `-${Math.round(fill.startAt * (fill.durationMs ?? 0))}ms` : undefined,
                }}
                onAnimationEnd={fill.onEnd}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

// 2026-12-14 design review: "next to the cross icon (before) add a sound icon (for on/off sound)". Same 40px round
// button as the close; the speaker shows the current state (waves = on, cross = off)
function SoundButton() {
  const isOn = useIsSoundOn();
  return (
    <button
      type="button"
      aria-label={isOn ? "Turn sound off" : "Turn sound on"}
      aria-pressed={isOn}
      data-wrapped-interactive
      onClick={() => setIsSoundOn(!isOn)}
      className="flex size-40 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
    >
      {isOn ? <SoundOnIcon className="size-24" /> : <SoundOffIcon className="size-24" />}
    </button>
  );
}

export function TopBar({
  progress,
  onClose,
  isBrandHidden,
}: {
  progress?: ReactNode;
  onClose: () => void;
  // 2026-12-14 Figma design (Intro): the intro shows the GMX mark over its title, so the bar keeps only the close button
  isBrandHidden?: boolean;
}) {
  return (
    <div className="absolute inset-x-0 top-0 z-20 flex flex-col gap-8 pl-12 pr-8 pt-[max(12px,env(safe-area-inset-top))]">
      {progress ?? <div className="h-3" />}
      <div className="flex w-full items-center justify-between pl-4">
        <div className={cx("flex items-center gap-10", isBrandHidden && "invisible")}>
          <GmxLogo className="h-[18.8px] w-[70.5px]" aria-label="GMX" />
          <span className="text-[15px] font-medium leading-[20px] text-white/85">Wrapped 2026</span>
        </div>
        <div className="flex items-center">
          <SoundButton />
          <button
            type="button"
            aria-label="Close"
            data-wrapped-interactive
            onClick={onClose}
            className="flex size-40 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            <CloseIcon className="size-24" />
          </button>
        </div>
      </div>
    </div>
  );
}

// Text styles (Figma design, 2026-12-10). Tag and Chip ("labels"): later the same day the designer asked for a dark pill
// with a glowing gradient ring (their reference), in GMX colours: see .wrapped-label in wrapped.css. The 1.5px ring
// takes 0.5px off each padding so the pill stays 38px tall.
// 2026-12-14 design review: text appears word by word, soft first, then in focus (a "text generate" effect).
// Every word is its own span; the words only animate inside an entrance (.wrapped-in, wrapped.css › wrapped-gen),
// so still shots and share images show the plain text.
// 2026-12-16 design review ("don't end the line with 'the', move it to the next one"): a short word (an article,
// a short preposition, and/or, my) sticks to the word after it with a no-break space, so no line ends on it.
// Plain spaces only: a forced line break ("\n") stays a break.
const SHORT_WORD = /\b(the|a|an|of|to|in|on|at|by|for|and|or|my) +(?=\S)/gi;
export function keepShortWords(text: string) {
  return text.replace(SHORT_WORD, "$1\u00A0");
}

export function genWords(node: ReactNode): ReactNode {
  let index = 0;
  const walk = (children: ReactNode): ReactNode =>
    Children.map(children, (child) => {
      if (typeof child === "string" || typeof child === "number") {
        // a no-break space stays inside its word's span: between two word spans it would not hold the line together
        return keepShortWords(String(child))
          .split(/([^\S\u00A0]+)/)
          .filter(Boolean)
          .map((part, k) =>
            /^[^\S\u00A0]+$/.test(part) ? (
              part
            ) : (
              <span key={k} className="wrapped-word" style={{ "--wi": index++ } as CSSProperties}>
                {part}
              </span>
            )
          );
      }
      if (isValidElement<{ children?: ReactNode }>(child) && child.type !== "br") {
        if (child.props.children === undefined) {
          return (
            <span className="wrapped-word" style={{ "--wi": index++ } as CSSProperties}>
              {child}
            </span>
          );
        }
        return cloneElement(child, undefined, walk(child.props.children));
      }
      return child;
    });
  return walk(node);
}

// The title gradient is one fill over the whole block. Split into words, each word draws its own piece of it:
// the block's size and each word's place in it go to CSS (--fill-*), so together they still read as one fill.
export function useWordFill(ref: RefObject<HTMLElement | null>, isOn: boolean, deps: unknown) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!isOn || !el) return;
    const place = () => {
      el.style.setProperty("--fill-w", `${el.clientWidth}px`);
      el.style.setProperty("--fill-h", `${el.clientHeight}px`);
      el.querySelectorAll<HTMLElement>(".wrapped-word").forEach((word) => {
        word.style.setProperty("--fill-x", `${-word.offsetLeft}px`);
        word.style.setProperty("--fill-y", `${-word.offsetTop}px`);
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    let isActive = true;
    document.fonts?.ready.then(() => isActive && place());
    return () => {
      isActive = false;
      observer.disconnect();
    };
  }, [ref, isOn, deps]);
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        "wrapped-label inline-flex w-fit items-start whitespace-nowrap rounded-full px-[15.5px] py-[7.5px] text-[16px] font-medium leading-[20px] text-[#EEF0FF]",
        className
      )}
    >
      {children}
    </div>
  );
}

export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        "wrapped-label inline-flex w-fit max-w-full items-start rounded-full px-[13.5px] py-[7.5px] text-[15px] font-medium leading-[20px] text-[#EEF0FF]",
        className
      )}
    >
      <span className="truncate">{children}</span>
    </div>
  );
}

// Body: 16 Regular, line 26, white
export function Line({ children, className }: { children: ReactNode; className?: string }) {
  // 2026-12-10 Figma design (02 answer): the line under the big number is soft periwinkle ("Wrapped/Button light")
  return <p className={cx("wrapped-gen text-[16px] leading-[26px] text-[#DCE0FF]", className)}>{genWords(children)}</p>;
}

// Number: Inter Bold (Figma design 01, 2026-12-10; was Black), -2% letter spacing. A bare number ("$1.24m", "41")
// is 88, a number with a word ("121 Days", "Night Owl") 64, a long line ("121 squares lit") 48. Shrinks to fit the
// width on small phones.
type ValueSize = "big" | "medium" | "small" | "title";
// 2026-12-15 Figma "Square" share image (wide since 2026-12-16): the number is set a quarter larger there (286 Days: 64 → 80 px before the
// image's own scale)
export const ValueBoostContext = createContext(1);
const VALUE_SIZES: Record<ValueSize, { max: number; min: number; lineHeight: number }> = {
  big: { max: 88, min: 56, lineHeight: 1 },
  medium: { max: 64, min: 36, lineHeight: 1.2 },
  small: { max: 48, min: 32, lineHeight: 1.2 },
  title: { max: 56, min: 32, lineHeight: 1.1 },
};
const textOf = (node: ReactNode): string =>
  Children.toArray(node)
    .map((child) => (typeof child === "string" || typeof child === "number" ? String(child) : ""))
    .join("");

// isGain: money the trader gained, mint green ("Wrapped/Title fill gain", Figma design 2026-12-10)
export function BigValue({
  children,
  size,
  isGain,
  className,
}: {
  children: ReactNode;
  size?: ValueSize;
  isGain?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const picked = size ?? (/[A-Za-z]{2,}/.test(textOf(children)) ? "medium" : "big");
  const boost = useContext(ValueBoostContext);
  const max = Math.round(VALUE_SIZES[picked].max * boost);
  const min = Math.round(VALUE_SIZES[picked].min * boost);
  // a value broken into lines ("Leverage / the World") sets solid, so the card still fits a small phone
  const isMultiLine = Children.toArray(children).some((child) => typeof child === "object");
  const lineHeight = isMultiLine ? 1 : VALUE_SIZES[picked].lineHeight;
  // 2026-12-14 design review: money lost ("−$210", the minus sign) is red ("Wrapped/Title fill loss")
  const isLoss = /^[−-]\$/.test(textOf(children));
  // the app's table digits (tabular-nums) set Inter's hyphen as wide as a digit: "Stop-loss" read "Stop - loss"
  const isHyphenWord = /[A-Za-z]-[A-Za-z]/.test(textOf(children));

  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;

    const fit = () => {
      el.style.fontSize = `${max}px`;
      el.style.lineHeight = `${Math.round(max * lineHeight)}px`;
      const available = parent.clientWidth;
      const natural = el.scrollWidth;
      if (natural > available && available > 0) {
        const next = Math.max(min, Math.floor((max * available) / natural));
        el.style.fontSize = `${next}px`;
        el.style.lineHeight = `${Math.round(next * lineHeight)}px`;
      }
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(parent);
    // fit again once Inter has loaded: measured in the fallback font, "Night Owl" came out too wide on 375 px phones
    let isActive = true;
    document.fonts?.ready.then(() => isActive && fit());
    return () => {
      isActive = false;
      observer.disconnect();
    };
  }, [children, max, min, lineHeight]);
  useWordFill(ref, true, children);

  return (
    <p
      ref={ref}
      className={cx(
        "wrapped-title-fx wrapped-gen relative whitespace-nowrap font-bold tracking-[-0.02em] text-[#FAFAFA]",
        isGain && "wrapped-title-gain",
        isLoss && "wrapped-title-loss",
        isHyphenWord && "proportional-nums",
        className
      )}
      style={{ fontSize: max, lineHeight: `${Math.round(max * lineHeight)}px` }}
    >
      {genWords(children)}
    </p>
  );
}

// Lead: questions, guess results and lines like "You traded". 30 Medium, line 120%, -4% letter spacing
// (2026-12-14 design review: "Wrapped/Lead 32", was 36 px / -2%; 2026-12-15 design review: 30 px, the style is now "Wrapped/Lead 30")
// size "small": 28 px ("Wrapped/Lead 28", Figma design 2026-12-10); "tiny": 18 px, line 24 ("Wrapped/Option 18", 08;
// was 20 px "Wrapped/Title 20" until the 2026-12-15 design review);
// "compact": 26 px, otherwise the Lead (05 Win rate question, 2026-12-15 design review);
// isSoft: periwinkle #DCE0FF with no title look
export function Title({
  children,
  size,
  isSoft,
  className,
}: {
  children: ReactNode;
  size?: "small" | "tiny" | "compact";
  isSoft?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  useWordFill(ref, !isSoft, children);
  return (
    <p
      ref={ref}
      className={cx(
        "wrapped-gen relative font-medium",
        size === "tiny"
          ? "text-[18px] leading-[24px]"
          : size === "small"
            ? "text-[28px] leading-[1.2] tracking-[-0.02em]"
            : size === "compact"
              ? "text-[26px] leading-[1.2] tracking-[-0.04em]"
              : "text-[30px] leading-[1.2] tracking-[-0.04em]",
        isSoft ? "text-[#DCE0FF]" : "wrapped-title-fx text-[#FAFAFA]",
        className
      )}
    >
      {genWords(children)}
    </p>
  );
}

export function PillButton({
  children,
  onClick,
  icon,
  disabled,
  variant = "primary",
  className,
}: {
  children: ReactNode;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  icon?: ReactNode;
  disabled?: boolean;
  variant?: "primary" | "ghost" | "dark" | "light";
  className?: string;
}) {
  return (
    <button
      type="button"
      data-wrapped-interactive
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "inline-flex items-center justify-center gap-8 whitespace-nowrap rounded-full px-24 py-14 text-[16px] font-medium leading-[20px] transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white",
        {
          // 2026-12-14 Figma design (Intro Start) + design review ("I don't need such blue buttons, they have low
          // contrast"): the main action is the light button too (was solid blue #2D42FC); every main action follows.
          // Light = periwinkle with navy text and the title glow + bevel ("Wrapped/Button light" + "Wrapped/Title effects")
          "wrapped-button-light bg-[#DCE0FF] text-[#08134F] hover:bg-[#E6E9FF]":
            variant === "primary" || variant === "light",
          "border border-white/[0.24] bg-white/[0.14] text-[#FAFAFA] hover:bg-white/20": variant === "ghost",
          // 2026-12-10 Figma design screen 01: Share buttons are dark navy inside the metal ring (Figma "Wrapped/Button dark")
          "bg-[#1A255A] text-[#FAFAFA] hover:bg-[#223070]": variant === "dark",
          "cursor-not-allowed opacity-50": disabled,
        },
        className
      )}
    >
      {icon}
      {children}
    </button>
  );
}

// Share pill with a liquid-metal ring (design review, 2026-12-10: "only metal border"), plain CSS in wrapped.css, no library
export function SharePill({ onClick, label = "Share" }: { onClick: () => void; label?: string }) {
  return (
    <PillButton variant="light" onClick={onClick} icon={<ShareIcon className="size-20" />}>
      {label}
    </PillButton>
  );
}

// 2026-12-14 Figma (10 Referral savings: "I need this part pops out as a tooltip above the button"): the note
// pops up over "Share my code" once the card is in, left edge on the button's, its tip pointing at the button's middle.
// Light like the button, Small 12 text in the button's navy
export function ShareCodePill({ onClick }: { onClick: () => void }) {
  return (
    <span className="relative inline-flex">
      <span className="wrapped-tip pointer-events-none absolute bottom-full left-0 mb-12 w-full origin-bottom">
        <span className="block w-max rounded-12 bg-[#DCE0FF] px-12 py-8 text-[12px] leading-[16px] text-[#08134F] shadow-[0_8px_24px_rgba(0,0,0,0.4)]">
          Pass it on; your friends save on fees too.
        </span>
        {/* a drawn triangle: the border trick drew a grey square here (design review: "looks buggy") */}
        <svg
          aria-hidden
          width="16"
          height="8"
          viewBox="0 0 16 8"
          className="-mt-px absolute left-1/2 top-full -ml-8 block"
        >
          <path d="M0 0h16L9.2 6.8a1.7 1.7 0 0 1-2.4 0L0 0Z" fill="#DCE0FF" />
        </svg>
      </span>
      <SharePill label="Share my code" onClick={onClick} />
    </span>
  );
}

export function WalletPillIcon() {
  return <WalletIcon className="size-20" />;
}

// Keeps "Data to 08 Dec 2026" and the network list whole when the note wraps on small phones
export function NoteText({ text }: { text: string }) {
  return (
    <>
      {text.split(" · ").map((part, i) => (
        <Fragment key={part}>
          {i > 0 && " · "}
          <span className="whitespace-nowrap">{part}</span>
        </Fragment>
      ))}
    </>
  );
}

export function ArrowButton({
  direction,
  onClick,
  disabled,
}: {
  direction: "prev" | "next";
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={direction === "prev" ? "Previous card" : "Next card"}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        // 2026-12-14: on phones too (the arrows are the only way between cards)
        // 2026-12-14 design review (Figma 01 Volume and trades): white 35% fill
        "flex size-48 shrink-0 items-center justify-center rounded-24 border border-white/20 bg-white/[0.35] text-[#FAFAFA] transition-opacity hover:bg-white/[0.45]",
        { "pointer-events-none invisible": disabled }
      )}
    >
      {direction === "prev" ? <ArrowPrevIcon className="size-24" /> : <ArrowNextIcon className="size-24" />}
    </button>
  );
}

export function VisualView({ visual, size = 72 }: { visual: Visual; size?: number }) {
  if (visual.type === "image") {
    return <img src={visual.src} alt="" width={size} height={size} className="block shrink-0" draggable={false} />;
  }
  if (visual.type === "glyph") {
    return (
      <span className="text-current">
        <TraderIcon name={visual.glyph} size={size} />
      </span>
    );
  }
  return (
    <span className="flex items-center">
      {visual.symbols.map((symbol, i) => (
        <span
          key={symbol}
          className={cx("rounded-full ring-2 ring-white/60", { "-ml-12": i > 0 })}
          style={{ zIndex: visual.symbols.length - i }}
        >
          <TokenIcon symbol={symbol} displaySize={size} className="block" />
        </span>
      ))}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        "wrapped-spin inline-block size-20 rounded-full border-2 border-white/30 border-t-[#FAFAFA]",
        className
      )}
    />
  );
}
