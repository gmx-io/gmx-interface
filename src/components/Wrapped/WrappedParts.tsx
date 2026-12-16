import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import {
  Children,
  cloneElement,
  createContext,
  CSSProperties,
  isValidElement,
  MouseEvent,
  ReactNode,
  RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import TokenIcon from "components/TokenIcon/TokenIcon";

import WalletIcon from "img/ic_wallet.svg?react";
import GmxLogo from "img/wrapped/wrapped_gmx_logo.svg?react";
import ArrowNextIcon from "img/wrapped/wrapped_ic_arrow_next.svg?react";
import ArrowPrevIcon from "img/wrapped/wrapped_ic_arrow_prev.svg?react";
import CloseIcon from "img/wrapped/wrapped_ic_close.svg?react";
import ShareIcon from "img/wrapped/wrapped_ic_share.svg?react";
import SoundOffIcon from "img/wrapped/wrapped_ic_sound_off.svg?react";
import SoundOnIcon from "img/wrapped/wrapped_ic_sound_on.svg?react";

import type { WrappedVisual } from "./wrappedCards";
import { setIsWrappedSoundOn, useIsWrappedSoundOn } from "./wrappedSound";
import { WrappedTraderIcon } from "./WrappedTraderIcon";

/**
 * Fits a block drawn for the 342px phone text column into its box: it measures what is drawn (squares, icons, words,
 * not the empty column around them), scales it up to maxScale to fill the box and centres it
 */
export function FitBox({
  children,
  className,
  maxScale = 1,
}: {
  children: ReactNode;
  className?: string;
  maxScale?: number;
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
      // the inner block scales around its centre, so move the drawn content's centre into place
      const x = (width / 2 - (left + right) / 2) * scale;
      const y = (height / 2 - (top + bottom) / 2) * scale;
      setFit((prev) => (prev.scale === scale && prev.x === x && prev.y === y ? prev : { scale, x, y }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [maxScale]);

  const fitStyle = useMemo(
    () => ({ transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.scale})` }),
    [fit.scale, fit.x, fit.y]
  );

  return (
    <div ref={boxRef} className={cx("flex items-center justify-center", className)}>
      <div ref={innerRef} className="w-[342px] shrink-0 [&>*]:mx-auto" style={fitStyle}>
        {children}
      </div>
    </div>
  );
}

/** One segment per card; there is no timer, so the current segment is lit once its question is answered */
export function ProgressBar({ count, index, isWaiting }: { count: number; index: number; isWaiting?: boolean }) {
  return (
    <div className="flex w-full gap-4 pr-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="relative h-3 min-w-1 flex-1 overflow-hidden rounded-2 bg-white/35">
          {(i < index || (i === index && !isWaiting)) && <div className="absolute inset-0 bg-[#FAFAFA]" />}
        </div>
      ))}
    </div>
  );
}

function SoundButton() {
  const isOn = useIsWrappedSoundOn();
  return (
    <button
      type="button"
      aria-label={isOn ? t`Turn sound off` : t`Turn sound on`}
      aria-pressed={isOn}
      onClick={() => setIsWrappedSoundOn(!isOn)}
      className="flex size-40 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
    >
      {isOn ? <SoundOnIcon className="size-24" /> : <SoundOffIcon className="size-24" />}
    </button>
  );
}

export function WrappedBrand({ year, isLarge }: { year: number; isLarge?: boolean }) {
  return (
    <div className={cx("flex items-center", isLarge ? "gap-16" : "gap-[9px]")}>
      <GmxLogo className={isLarge ? "h-[20px] w-[75px]" : "h-[18px] w-[67px]"} aria-label="GMX" />
      <span
        className={cx(
          "font-medium text-white/85",
          isLarge ? "text-[12px] leading-[15px]" : "text-[14px] leading-[18px]"
        )}
      >
        <Trans>Wrapped {year}</Trans>
      </span>
    </div>
  );
}

export function TopBar({
  year,
  progress,
  onClose,
  isBrandHidden,
}: {
  year: number;
  progress?: ReactNode;
  onClose: () => void;
  // the intro shows the GMX mark over its title, so the bar keeps only the buttons
  isBrandHidden?: boolean;
}) {
  return (
    <div className="absolute inset-x-0 top-0 z-20 flex flex-col gap-8 pl-12 pr-8 pt-[max(12px,env(safe-area-inset-top))]">
      {progress ?? <div className="h-3" />}
      <div className="flex w-full items-center justify-between pl-4">
        <div className={cx("flex items-center gap-10", isBrandHidden && "invisible")}>
          <GmxLogo className="h-[18.8px] w-[70.5px]" aria-label="GMX" />
          <span className="text-[15px] font-medium leading-[20px] text-white/85">
            <Trans>Wrapped {year}</Trans>
          </span>
        </div>
        <div className="flex items-center">
          <SoundButton />
          <button
            type="button"
            aria-label={t`Close`}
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

// a short English word (an article, a short preposition, and/or, my) sticks to the word after it, so no line ends on it
const SHORT_WORD = /\b(the|a|an|of|to|in|on|at|by|for|and|or|my) +(?=\S)/gi;

function keepShortWords(text: string) {
  return text.replace(SHORT_WORD, "$1 ");
}

/**
 * Text appears word by word, soft first, then in focus: every word is its own span. The words animate only inside an
 * entrance (.wrapped-in), so share images show the plain text
 */
export function genWords(node: ReactNode): ReactNode {
  let index = 0;
  const walk = (children: ReactNode): ReactNode =>
    Children.map(children, (child) => {
      if (typeof child === "string" || typeof child === "number") {
        // a no-break space stays inside its word's span: between two word spans it would not hold the line together
        return keepShortWords(String(child))
          .split(/([^\S ]+)/)
          .filter(Boolean)
          .map((part, k) =>
            /^[^\S ]+$/.test(part) ? (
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

/**
 * The title gradient is one fill over the whole block. Split into words, each word draws its own piece of it: the
 * block's size and each word's place in it go to CSS (--fill-*), so together they still read as one fill
 */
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

/** "\n" in a line breaks it */
// lingui keeps the "\n" of a t`` string as a backslash and an n, so both forms mark a line break
const LINE_BREAK = /\n|\\n/;

export function withBreaks(text?: string): ReactNode {
  if (!text || !LINE_BREAK.test(text)) return text;
  return text.split(LINE_BREAK).flatMap((part, i) => (i ? [<br key={i} />, part] : [part]));
}

export function withoutBreaks(text: string) {
  return text.split(LINE_BREAK).join(" ");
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

export function Line({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("wrapped-gen text-[16px] leading-[26px] text-[#DCE0FF]", className)}>{genWords(children)}</p>;
}

type ValueSize = "big" | "medium" | "small" | "title";
// the Square share image sets the number a quarter larger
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

/**
 * The big number: 88px alone ("$1.24m"), 64px with a word ("121 Days"), shrunk to fit the width on small phones.
 * isGain: money the trader gained, in mint green
 */
// letters of any script: whatever isn't a digit, a space or the signs a number is written with (the build targets
// browsers without Unicode property escapes)
const HAS_WORD = /[^\s\d$%+\-.,:•·/()~<>!?]{2,}/;
const HYPHEN_WORD = /[^\s\d$%+\-.,:•·/()~<>!?]-[^\s\d$%+\-.,:•·/()~<>!?]/;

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
  const picked = size ?? (HAS_WORD.test(textOf(children)) ? "medium" : "big");
  const boost = useContext(ValueBoostContext);
  const max = Math.round(VALUE_SIZES[picked].max * boost);
  const min = Math.round(VALUE_SIZES[picked].min * boost);
  // a value broken into lines sets solid, so the card still fits a small phone
  const isMultiLine = Children.toArray(children).some((child) => typeof child === "object");
  const lineHeight = isMultiLine ? 1 : VALUE_SIZES[picked].lineHeight;
  // the app's table digits set Inter's hyphen as wide as a digit: "Stop-loss" read "Stop - loss"
  const isHyphenWord = HYPHEN_WORD.test(textOf(children));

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
    // fit again once the font has loaded: measured in the fallback font, long names came out too wide
    let isActive = true;
    document.fonts?.ready.then(() => isActive && fit());
    return () => {
      isActive = false;
      observer.disconnect();
    };
  }, [children, max, min, lineHeight]);
  useWordFill(ref, true, children);
  const sizeStyle = useMemo(
    () => ({ fontSize: max, lineHeight: `${Math.round(max * lineHeight)}px` }),
    [lineHeight, max]
  );

  return (
    <p
      ref={ref}
      className={cx(
        "wrapped-title-fx wrapped-gen relative whitespace-nowrap font-bold tracking-[-0.02em] text-[#FAFAFA]",
        isGain && "wrapped-title-gain",
        isHyphenWord && "proportional-nums",
        className
      )}
      style={sizeStyle}
    >
      {genWords(children)}
    </p>
  );
}

/**
 * Questions, guess results and leads: 30px. small: 28px · tiny: 18px · compact: 26px (a long question) · isSoft:
 * periwinkle with no title look
 */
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

export function BigTitle({
  children,
  className,
  isSmall,
}: {
  children: ReactNode;
  className?: string;
  isSmall?: boolean;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  useWordFill(ref, true, children);
  return (
    <p
      ref={ref}
      className={cx(
        "wrapped-title-fx wrapped-gen relative font-medium tracking-[-0.02em] text-[#FAFAFA]",
        isSmall ? "text-[32px] leading-[36px]" : "text-[52px] leading-[54px]",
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
  variant?: "primary" | "ghost";
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "inline-flex items-center justify-center gap-8 whitespace-nowrap rounded-full px-24 py-14 text-[16px] font-medium leading-[20px] transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white",
        {
          "wrapped-button-light bg-[#DCE0FF] text-[#08134F] hover:bg-[#E6E9FF]": variant === "primary",
          "border border-white/[0.24] bg-white/[0.14] text-[#FAFAFA] hover:bg-white/20": variant === "ghost",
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

export function SharePill({ onClick, label }: { onClick: () => void; label?: ReactNode }) {
  return (
    <PillButton onClick={onClick} icon={<ShareIcon className="size-20" />}>
      {label ?? <Trans>Share</Trans>}
    </PillButton>
  );
}

/** Card 10: a tip pops up over "Share my code" once the card is in */
export function ShareCodePill({ onClick }: { onClick: () => void }) {
  return (
    <span className="relative inline-flex">
      <span className="wrapped-tip pointer-events-none absolute bottom-full left-0 mb-12 w-full origin-bottom">
        <span className="block w-max rounded-12 bg-[#DCE0FF] px-12 py-8 text-[12px] leading-[16px] text-[#08134F] shadow-[0_8px_24px_rgba(0,0,0,0.4)]">
          <Trans>Pass it on; your friends save on fees too.</Trans>
        </span>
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
      <SharePill label={<Trans>Share my code</Trans>} onClick={onClick} />
    </span>
  );
}

export function WalletPillIcon() {
  return <WalletIcon className="size-20" />;
}

export function ArrowButton({ direction, onClick }: { direction: "prev" | "next"; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={direction === "prev" ? t`Previous card` : t`Next card`}
      onClick={onClick}
      className="flex size-48 shrink-0 items-center justify-center rounded-24 border border-white/20 bg-white/[0.35] text-[#FAFAFA] transition-opacity hover:bg-white/[0.45]"
    >
      {direction === "prev" ? <ArrowPrevIcon className="size-24" /> : <ArrowNextIcon className="size-24" />}
    </button>
  );
}

export function VisualView({ visual, size = 72 }: { visual: WrappedVisual; size?: number }) {
  if (visual.type === "image") {
    return <img src={visual.src} alt="" width={size} height={size} className="block shrink-0" draggable={false} />;
  }
  if (visual.type === "trader") {
    return (
      <span className="text-current">
        <WrappedTraderIcon type={visual.traderType} size={size} />
      </span>
    );
  }
  return (
    <span className="flex items-center">
      {visual.symbols.map((symbol, i) => (
        <span
          key={symbol}
          className={cx("rounded-full ring-2 ring-white/60", { "-ml-12": i > 0 })}
          // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop -- a fixed set of icons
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
