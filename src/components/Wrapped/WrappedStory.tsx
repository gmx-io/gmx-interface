import { t } from "@lingui/macro";
import cx from "classnames";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { WRAPPED_WISH_KEY } from "config/localStorage";
import type { WrappedCards, WrappedDocument } from "domain/wrapped/types";
import { getIsGuessCorrect, getWrappedGuess, type WrappedGuessPick } from "domain/wrapped/wrappedGuesses";
import { getWrappedSlides, WrappedSlideKind } from "domain/wrapped/wrappedStory";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { useBreakpoints } from "lib/useBreakpoints";

import ChevronLeftIcon from "img/ic_chevron_left.svg?react";
import ChevronRightIcon from "img/ic_chevron_right.svg?react";

import { WrappedShareSheet } from "./WrappedShareSheet";
import { WrappedShell } from "./WrappedShell";
import { WrappedSlideView, type WrappedGuessScore } from "./WrappedSlideView";
import { WrappedWishView } from "./WrappedWishView";

const SLIDE_DURATION_MS = 8000;
const SWIPE_THRESHOLD_PX = 50;
// taps on the left part of a slide go back, as in other story players
const PREV_TAP_ZONE = 0.3;

function WrappedProgressFill({ isPaused, onEnd }: { isPaused: boolean; onEnd: () => void }) {
  const style = useMemo(
    () => ({ animationDuration: `${SLIDE_DURATION_MS}ms`, animationPlayState: isPaused ? "paused" : "running" }),
    [isPaused]
  );

  return (
    <div
      className="wrapped-progress-fill h-full w-full origin-left bg-[#fafafa]"
      style={style}
      onAnimationEnd={onEnd}
    />
  );
}

function WrappedProgress({
  count,
  index,
  isPaused,
  onEnd,
}: {
  count: number;
  index: number;
  isPaused: boolean;
  onEnd: () => void;
}) {
  return (
    <div className="flex gap-4 pr-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="h-3 flex-1 overflow-hidden rounded-2 bg-[#fafafa59]">
          {i < index && <div className="h-full w-full bg-[#fafafa]" />}
          {i === index && <WrappedProgressFill key={index} isPaused={isPaused} onEnd={onEnd} />}
        </div>
      ))}
    </div>
  );
}

type Props = {
  document: WrappedDocument;
  cards: WrappedCards;
  account: string | undefined;
  onClose: () => void;
};

export function WrappedStory({ document, cards, account, onClose }: Props) {
  const slides = useMemo(() => getWrappedSlides(cards), [cards]);
  const [index, setIndex] = useState(0);
  const [picks, setPicks] = useState<Partial<Record<WrappedSlideKind, WrappedGuessPick>>>({});
  const [isShareOpen, setIsShareOpen] = useState(false);
  // one wish per wallet, kept only on this device
  const [sentWish, setSentWish] = useLocalStorageSerializeKey<string | undefined>(
    [WRAPPED_WISH_KEY, document.year, document.address],
    undefined
  );
  const { isMobile } = useBreakpoints();
  const pointerStart = useRef<{ x: number; y: number } | undefined>(undefined);

  const slide = slides[index];
  const isLast = index === slides.length - 1;
  const isUnansweredGuess = slide.isGuess && picks[slide.kind] === undefined;
  const isUnsentWish = slide.kind === WrappedSlideKind.Wish && !sentWish;
  const isPaused = isUnansweredGuess || isUnsentWish || isShareOpen;

  const guessScore = useMemo<WrappedGuessScore>(() => {
    const guessSlides = slides.filter((s) => s.isGuess);
    const correct = guessSlides.filter((s) => {
      const guess = getWrappedGuess(s.kind, document);
      const pick = picks[s.kind];

      return guess !== undefined && pick !== undefined && getIsGuessCorrect(guess, pick);
    }).length;

    return { correct, total: guessSlides.length };
  }, [document, picks, slides]);

  const goNext = useCallback(() => setIndex((i) => Math.min(slides.length - 1, i + 1)), [slides.length]);
  const goPrev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  const handlePick = useCallback(
    (pick: WrappedGuessPick) => setPicks((prev) => ({ ...prev, [slide.kind]: prev[slide.kind] ?? pick })),
    [slide.kind]
  );

  useEffect(() => {
    if (isShareOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;

      if (event.key === "ArrowRight") goNext();
      if (event.key === "ArrowLeft") goPrev();
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goNext, goPrev, isShareOpen, onClose]);

  const handlePointerDown = (event: React.PointerEvent) => {
    pointerStart.current = { x: event.clientX, y: event.clientY };
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStart.current;
    pointerStart.current = undefined;

    if (!start || (event.target as HTMLElement).closest("button, input, textarea, blockquote, a")) {
      return;
    }

    const dx = event.clientX - start.x;

    if (Math.abs(dx) > SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(event.clientY - start.y)) {
      if (dx < 0) goNext();
      else goPrev();
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX - rect.left < rect.width * PREV_TAP_ZONE) {
      goPrev();
    } else if (!isUnansweredGuess && !isUnsentWish) {
      // a tap beside the options or the wish must not skip it; arrows, keys and swipes still do
      goNext();
    }
  };

  return (
    <WrappedShell
      year={document.year}
      onClose={onClose}
      progress={<WrappedProgress count={slides.length} index={index} isPaused={isPaused} onEnd={goNext} />}
      aside={
        !isMobile &&
        !isShareOpen && (
          <>
            <StoryArrow side="left" disabled={index === 0} onClick={goPrev} />
            <StoryArrow side="right" disabled={isLast} onClick={goNext} />
          </>
        )
      }
      overlay={
        isShareOpen && (
          <WrappedShareSheet
            kind={slide.kind === WrappedSlideKind.Wish ? WrappedSlideKind.Closing : slide.kind}
            document={document}
            cards={cards}
            account={account}
            backgroundIndex={index}
            onClose={() => setIsShareOpen(false)}
          />
        )
      }
    >
      <div
        className="flex min-h-0 flex-1 touch-pan-y select-none flex-col"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
      >
        {slide.kind === WrappedSlideKind.Wish ? (
          <WrappedWishView
            key={index}
            document={document}
            sentWish={sentWish}
            onSend={setSentWish}
            onSkip={goNext}
            onShare={() => setIsShareOpen(true)}
          />
        ) : (
          <WrappedSlideView
            key={index}
            slide={slide}
            document={document}
            cards={cards}
            pick={picks[slide.kind]}
            onPick={handlePick}
            guessScore={guessScore}
            onShare={() => setIsShareOpen(true)}
            onWatchAgain={() => setIndex(0)}
          />
        )}
      </div>
    </WrappedShell>
  );
}

function StoryArrow({ side, disabled, onClick }: { side: "left" | "right"; disabled: boolean; onClick: () => void }) {
  const Icon = side === "left" ? ChevronLeftIcon : ChevronRightIcon;

  return (
    <button
      type="button"
      aria-label={side === "left" ? t`Previous` : t`Next`}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "absolute top-1/2 flex size-48 -translate-y-1/2 items-center justify-center rounded-full border border-[#fafafa3d] bg-[#fafafa24] text-[#fafafa]",
        "hover:bg-[#fafafa33] disabled:opacity-30",
        side === "left" ? "left-[calc(50%-195px-72px)]" : "right-[calc(50%-195px-72px)]"
      )}
    >
      <Icon className="size-16" />
    </button>
  );
}
