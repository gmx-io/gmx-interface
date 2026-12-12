import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { useMemo, type CSSProperties, type ReactNode } from "react";

import CloseIcon from "img/ic_close.svg?react";
import bg1 from "img/wrapped/wrapped_bg_1.jpg";
import bg2 from "img/wrapped/wrapped_bg_2.jpg";
import bg3 from "img/wrapped/wrapped_bg_3.jpg";
import bg4 from "img/wrapped/wrapped_bg_4.jpg";
import logoSmall from "img/wrapped/wrapped_logo_small.svg";

import "./Wrapped.css";

export const WRAPPED_BACKGROUNDS = [bg1, bg2, bg3, bg4];

export function getWrappedBackground(index: number) {
  return WRAPPED_BACKGROUNDS[index % WRAPPED_BACKGROUNDS.length];
}

// a screen change mounts a new backdrop: starting each one at the page's clock keeps the drift from jumping back
const BACKDROP_START_MS = performance.now();

/**
 * One backdrop for every screen, so switching slides keeps it in place. As the cards in the design move their glow
 * bands from card to card, the four glows here take turns fading in while each layer drifts
 */
function WrappedBackdrop() {
  const style = useMemo(
    () => ({ "--wrapped-backdrop-start": `${BACKDROP_START_MS - performance.now()}ms` }) as CSSProperties,
    []
  );

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" style={style} aria-hidden>
      {WRAPPED_BACKGROUNDS.map((src) => (
        <img key={src} src={src} alt="" className="wrapped-backdrop-layer" draggable={false} />
      ))}
    </div>
  );
}

export function WrappedTopBar({ year, onClose }: { year: number; onClose?: () => void }) {
  return (
    <div className="flex items-center justify-between pl-4">
      <div className="flex items-center gap-8">
        <img src={logoSmall} alt="GMX" width={70} height={18} />
        <span className="text-15 text-[#fafafad9]">
          <Trans>Wrapped {year}</Trans>
        </span>
      </div>
      {onClose && (
        <button
          type="button"
          aria-label={t`Close`}
          onClick={onClose}
          className="flex size-40 items-center justify-center rounded-full text-[#fafafa] hover:bg-[#fafafa1a]"
        >
          <CloseIcon className="size-20" />
        </button>
      )}
    </div>
  );
}

/** Full screen on mobile, a centered phone-sized card on desktop */
export function WrappedShell({
  year,
  onClose,
  progress,
  children,
  overlay,
  aside,
  className,
}: {
  year: number;
  onClose?: () => void;
  progress?: ReactNode;
  children: ReactNode;
  overlay?: ReactNode;
  /** desktop controls placed beside the card */
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black pb-[var(--safe-area-inset-bottom)] pt-[var(--safe-area-inset-top)] md:bg-[radial-gradient(ellipse_at_50%_100%,#1f35c94d_0%,#000000_60%)]">
      <div
        className={cx(
          "relative flex h-full w-full flex-col overflow-hidden bg-[#08134e] text-[#eef0ff]",
          "md:h-[min(844px,calc(100dvh-48px))] md:w-[390px] md:rounded-24 md:shadow-[0_0_80px_#1f35c966]",
          className
        )}
      >
        <WrappedBackdrop />
        <div className="relative flex flex-col gap-8 pl-12 pr-8 pt-12">
          {progress}
          <WrappedTopBar year={year} onClose={onClose} />
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">{children}</div>
        {overlay}
      </div>
      {aside}
    </div>
  );
}
