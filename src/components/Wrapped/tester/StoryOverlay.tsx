// Wrapped prototype (design review only): the story viewer (full screen on phones, 9:16 card from 768px).
import cx from "classnames";
import {
  createContext,
  MouseEvent,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  memo,
} from "react";
import { useHistory } from "react-router-dom";

import { helperToast } from "lib/helperToast";
import { usePrefersReducedMotion } from "lib/usePrefersReducedMotion";

import Portal from "components/Portal/Portal";

import CopyStrokeIcon from "img/ic_copy_stroke.svg?react";

import GmxMark from "./assets/gmx_mark.svg?react";
import { isFigmaCapture, isStillShot, parseScore, shot, SHOT_WISH_TEXT } from "./capture";
import {
  Answer,
  ClosingContent,
  formatScore,
  getDareVerb,
  getGuessScore,
  getResultLines,
  isRightGuess,
  GuessScore,
  HeatmapContent,
  OptionsInput,
  RankContent,
  RevealContent,
  ScoreContent,
  ShowContent,
  SliderInput,
  WishThanksContent,
} from "./contents";
import { buildStory, EXAMPLE_ADDRESS, EXAMPLE_REFERRAL_CODE, getCardBg, GuessCard, STORY_BG, StoryCard } from "./data";
import { playDitherWave } from "./ditherWave";
import {
  ArrowButton,
  Chip,
  Line,
  PillButton,
  ProgressBar,
  HoldContext,
  ShareCodePill,
  SharePill,
  StillContext,
  Tag,
  genWords,
  Title,
  TopBar,
  useWordFill,
  WalletPillIcon,
} from "./parts";
import { PixelConfetti } from "./PixelConfetti";
import { PixelGlyph } from "./pixelGlyphs";
import {
  cardPictureUrls,
  FIRST_CARDS,
  FIRST_SCREEN_CAP_MS,
  loadPicture,
  loadWrappedFont,
  SKELETON_AFTER_MS,
  STORY_PICTURES_CAP_MS,
  withCap,
} from "./preload";
import { ShareMenu } from "./ShareMenu";
import { playSound } from "./sound";
import { useWrappedState, wrapped } from "./store";
import { RingPictures, StoryBackground } from "./StoryBackground";
import { CardBg } from "./storyBg";
import "./wrapped.css";

type Screen = "intro" | "loading" | "error" | "story" | "noTrades" | "shared";

const LOADING_MS = 1600;
// the pick hint comes in after the four tiles (400 ms + 3 x 120 ms)
const HINT_DELAY = { animationDelay: "900ms" };

// ---------- Layout inside the card: content in the middle, one white pill at the bottom ----------
// No data note in the frame (PM, 2026-12-09); it stays on the share images only.
// Every screen sits in the middle of the card (Figma design, 2026-12-10): story cards first, then the intro, loading,
// error, no-trades and shared-link pages too (design review: "content should be centered", Start and states)
// The back / next arrows sit inside the card, in the button row (Figma design Desktop, 2026-12-10): left and right
// edges on story cards, next to the buttons on the closing card. A question shows none until it's answered, so the
// pick (or "Lock in my guess") is the only way on.
// 2026-12-14 design review ("nav only with the arrows left / right, remove switching from other places"): the arrows
// (and the ← → keys) are the only way between cards, on phones too: no taps on the card, no hold to pause, no timer
// moving on by itself.
const StoryNavContext = createContext<{ prev?: ReactNode; next?: ReactNode }>({});

function StoryLayout({
  content,
  action,
  isActionLow,
}: {
  content: ReactNode;
  action?: ReactNode;
  // the closing card's buttons sit 24 px from the bottom like the arrow row (Figma Closing)
  isActionLow?: boolean;
}) {
  const nav = useContext(StoryNavContext);
  return (
    <div className="absolute inset-0 z-10 flex flex-col">
      <div className="h-[calc(63px+max(0px,env(safe-area-inset-top)-12px))] shrink-0" />
      <div className="min-h-12 flex-1" />
      <div className="px-24 md:px-28">{content}</div>
      <div className="min-h-0 flex-1" />
      {/* 2026-12-10: gives way (down to 12px) when tall content would push the button out of a short card, e.g. the
          desktop card (824px); cards that fit keep the full gap */}
      <div className="h-[clamp(28px,calc(19.2cqh-88px),74px)] min-h-12 shrink" />
      {/* 2026-12-14 design review (Figma 01 Volume and trades): 24 px under the button row, on every card */}
      <div className="flex flex-col items-center gap-16 px-16 pb-[max(24px,env(safe-area-inset-bottom))]">
        {nav.prev || nav.next ? (
          // 2026-12-14 design review (Figma 01 Volume and trades): Share on the left, both arrows together on the right
          <div className="flex w-full items-center justify-between gap-16">
            {action ?? <span />}
            <div className="flex shrink-0 items-center gap-16">
              {nav.prev}
              {nav.next}
            </div>
          </div>
        ) : (
          // no arrows while a guess waits for its answer, and none on the closing card (2026-12-14 design review: the
          // back arrow was removed in Figma, Closing): the buttons stay centred
          // 2026-12-14 Figma ("let's go button sits lower than others"): a centred button or hint on a question
          // or a start screen sits 32 px from the bottom (8 px over the arrow row), the closing card keeps 24 px
          <div className={cx("flex w-full items-center justify-center", !isActionLow && "pb-8")}>{action}</div>
        )}
      </div>
    </div>
  );
}

// Figma "Wrapped/Title effects": glow (white 24%, blur 24) + inner shadows #9FAAE3 y -1 blur 2 and white y +1 blur 1
// (Figma blur = 2 x the SVG stdDeviation)
function TitleFxFilter() {
  return (
    <svg aria-hidden width="0" height="0" className="absolute">
      <filter id="wrapped-title-fx" x="-30%" y="-60%" width="160%" height="220%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceAlpha" stdDeviation="12" result="glowBlur" />
        <feFlood floodColor="#FAFAFA" floodOpacity="0.24" />
        <feComposite in2="glowBlur" operator="in" result="glow" />
        <feOffset in="SourceAlpha" dy="-1" />
        <feGaussianBlur stdDeviation="1" result="topBlur" />
        <feComposite in="SourceAlpha" in2="topBlur" operator="arithmetic" k1="-1" k2="1" result="topEdge" />
        <feFlood floodColor="#9FAAE3" />
        <feComposite in2="topEdge" operator="in" result="topShade" />
        <feOffset in="SourceAlpha" dy="1" />
        <feGaussianBlur stdDeviation="0.5" result="bottomBlur" />
        <feComposite in="SourceAlpha" in2="bottomBlur" operator="arithmetic" k1="-1" k2="1" result="bottomEdge" />
        <feFlood floodColor="#FFFFFF" />
        <feComposite in2="bottomEdge" operator="in" result="bottomLight" />
        <feMerge>
          <feMergeNode in="glow" />
          <feMergeNode in="SourceGraphic" />
          <feMergeNode in="topShade" />
          <feMergeNode in="bottomLight" />
        </feMerge>
      </filter>
    </svg>
  );
}

function BigTitle({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useWordFill(ref, true, children);
  return (
    <p
      ref={ref}
      className={cx(
        "wrapped-title-fx wrapped-gen relative text-[52px] font-medium leading-[54px] tracking-[-0.02em] text-[#FAFAFA]",
        className
      )}
    >
      {genWords(children)}
    </p>
  );
}

// 2026-12-14 design review (A · soft cross-fade between steps): when the story moves to another card, a still copy
// of the card that was on screen fades out over the next one while its parts come in (the background fades too,
// StoryBackground). The copy is taken while rendering, before React swaps the card; it can't be tapped.
// 2026-12-14 design review "navigation should switch faster between steps": 250 ms (was 500 ms)
const CARD_FADE_MS = 250;
// a second next/back press inside this window is ignored (a double tap used to skip a card)
const NAV_LOCK_MS = 400;

function CardSwap({ swapKey, isGhostOff, children }: { swapKey: string; isGhostOff?: boolean; children: ReactNode }) {
  const liveRef = useRef<HTMLDivElement>(null);
  const ghostHostRef = useRef<HTMLDivElement>(null);
  const lastKey = useRef(swapKey);
  const ghost = useRef<HTMLElement | null>(null);
  if (lastKey.current !== swapKey) {
    lastKey.current = swapKey;
    // the carousel shows the old card turning away itself, so no fading copy then
    if (liveRef.current && !isStillShot && !isGhostOff) ghost.current = liveRef.current.cloneNode(true) as HTMLElement;
  }
  useLayoutEffect(() => {
    const copy = ghost.current;
    const host = ghostHostRef.current;
    ghost.current = null;
    if (!copy || !host || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    copy.classList.add("wrapped-ghost");
    host.appendChild(copy);
    const fadeOut = copy.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: CARD_FADE_MS,
      easing: "ease-out",
      fill: "forwards",
    });
    fadeOut.onfinish = () => copy.remove();
    return () => copy.remove();
  }, [swapKey]);
  return (
    <>
      <div key={swapKey} ref={liveRef} className="absolute inset-0">
        {children}
      </div>
      <div ref={ghostHostRef} aria-hidden className="pointer-events-none absolute inset-0" />
    </>
  );
}

// ---------- Carousel (2026-12-14 design review) ----------
// Design review: "carousel effect like here … but don't twist; besides the main card the others should be barely visible
// (transparent, a little on screen); the switching animation looks beautiful", then "not a drum: a spiral from top to
// bottom". The cards stand on a spiral (the cards themselves stay flat, not bent): the main card in front, the next one
// up and to the right, the one before down and to the left, each turned 36° and set back, faint (12%) and blurred,
// peeking out beside it on tablet and desktop (on a phone the main card fills the screen, so they show only while it
// turns). Next turns the spiral one step down: the old card swings down-left and fades, the next one comes down from
// the top right into place; back goes the other way.
// user 2026-12-14: "make switching between steps a bit slower, now it's too fast and a bit buggy". Was 600 ms on a steep
// ease-out (60% of the way in the first 100 ms, so it read as a snap); now 850 ms on an even ease-out (a third of the way
// in 100 ms, half by 200 ms), still answering the click at once
const RING_MS = 850;
const RING_EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
// the new card has stopped moving by then (99.5% of the way, under 4 px left): its own animations start (HoldContext)
const RING_LANDED_MS = 710;
const RING_STEP_DEG = 36;
// the spiral's radius, in card widths, and how far it rises per card, in card heights
const RING_RADIUS = 1.35;
// design review: "the bottom card 50% lower, the top one 50% higher" (0.45 → 0.675), then "lower / higher again" (→ 0.9)
const RING_RISE = 0.9;
const RING_SIDE_OPACITY = 0.12;
// and blurred, so their words don't compete with the main card (design review: "a bit more blur": 3 → 6 px)
const RING_SIDE_BLUR = "blur(6px)";

// a card `step` places along the spiral from the main one (+ = later cards, up and to the right)
const ringTransform = (step: number, frame: { width: number; height: number }) => {
  const radius = frame.width * RING_RADIUS;
  const rise = -step * frame.height * RING_RISE;
  return `translateY(${rise}px) translateZ(${-radius}px) rotateY(${step * RING_STEP_DEG}deg) translateZ(${radius}px)`;
};

// the moving glow around the card on tablet and desktop (wrapped.css › .wrapped-beam-halo / -rim)
function Beam({ className, isPaused }: { className?: string; isPaused?: boolean }) {
  return (
    <div aria-hidden className={cx("wrapped-beam pointer-events-none", className)} data-paused={isPaused || undefined}>
      <div className="wrapped-beam-halo">
        <i />
      </div>
      <div className="wrapped-beam-rim">
        <i />
      </div>
    </div>
  );
}

// 2026-12-14 performance: memo, so the side cards only render again when the story moves or an answer changes
const CardRing = memo(function CardRing({
  cards,
  index,
  frame,
  bgOf,
  hasGlow,
  arriving,
  renderCard,
}: {
  cards: StoryCard[];
  index: number;
  // the card swinging into the middle right now (null once it has landed)
  arriving: number | null;
  frame: { width: number; height: number };
  // each card's own background picture (StoryBackground › RingPictures)
  bgOf: (at: number) => string | null;
  hasGlow: boolean;
  renderCard: (card: StoryCard) => ReactNode;
}) {
  const reduced = usePrefersReducedMotion();
  const transitionOf = (props: string[]) =>
    reduced ? undefined : props.map((p) => `${p} ${RING_MS}ms ${RING_EASE}`).join(", ");
  const transition = transitionOf(["transform", "opacity", "filter"]);
  const shells: ReactNode[] = [];
  for (let offset = -2; offset <= 2; offset++) {
    const at = index + offset;
    const card = cards[at];
    if (!card) continue;
    const distance = Math.abs(offset);
    const bgUrl = bgOf(at);
    // design review: "I don't like that the glowing part stays in the middle, it should move with the cards". Each card near
    // the middle carries its own glow: the old card takes its glow away as it leaves, the new one brings its own in.
    if (hasGlow && distance <= 1) {
      shells.push(
        <div
          key={`glow-${at}`}
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 max-md:hidden"
          style={{
            width: frame.width,
            height: frame.height,
            marginLeft: -frame.width / 2,
            marginTop: -frame.height / 2,
            transform: ringTransform(offset, frame),
            opacity: distance === 0 ? 1 : 0,
            zIndex: 0,
            transition,
          }}
        >
          <Beam className="absolute inset-0" isPaused={distance !== 0} />
        </div>
      );
    }
    shells.push(
      <div
        key={at}
        aria-hidden
        ref={(el) => el?.setAttribute("inert", "")}
        className="wrapped-ring-shell pointer-events-none absolute left-1/2 top-1/2 overflow-hidden bg-[#08134E] [container-type:size] md:rounded-16 md:shadow-[0_0_0_1px_rgba(255,255,255,0.1)]"
        style={{
          width: frame.width,
          height: frame.height,
          marginLeft: -frame.width / 2,
          marginTop: -frame.height / 2,
          transform: ringTransform(offset, frame),
          // the one in the middle sits right behind the main card, so it can leave from there in full. While a card
          // swings in, its copy fades out instead: the main card brings it in, and a second copy slipped out from
          // behind it as a ghost (design review: "a bit buggy"). Once it has landed the copy is back in full at once, unseen.
          opacity: distance === 0 ? (at === arriving ? 0 : 1) : distance === 1 ? RING_SIDE_OPACITY : 0,
          filter: distance === 0 ? "blur(0px)" : RING_SIDE_BLUR,
          zIndex: 3 - distance,
          transition: distance === 0 && at !== arriving ? transitionOf(["transform", "filter"]) : transition,
          // 2026-12-14 performance: the two cards out of sight aren't painted. Laid out ahead, so the one coming
          // into view costs no layout at the moment of the click (content-visibility skipped that too, and the
          // first frame of the turn had to catch up)
          visibility: distance === 2 ? "hidden" : undefined,
        }}
      >
        {bgUrl && (
          <img src={bgUrl} alt="" className="absolute inset-0 size-full object-cover [image-rendering:pixelated]" />
        )}
        <TopBar
          progress={<ProgressBar count={cards.length} index={at} fill={{ mode: "full", key: "ring" }} />}
          onClose={noop}
        />
        <StillContext.Provider value={true}>
          <StoryNavContext.Provider value={RING_NAV}>
            <div className="absolute inset-0">{renderCard(card)}</div>
          </StoryNavContext.Provider>
        </StillContext.Provider>
      </div>
    );
  }
  return <>{shells}</>;
});

const noop = () => undefined;
const RING_NAV = {
  prev: <ArrowButton direction="prev" onClick={noop} />,
  next: <ArrowButton direction="next" onClick={noop} />,
};

function ReferralBlock() {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(EXAMPLE_REFERRAL_CODE);
      helperToast.success("Referral code copied");
    } catch {
      helperToast.error("Couldn't copy the referral code");
    }
  };
  return (
    <div
      data-wrapped-interactive
      className="wrapped-in wrapped-d3 flex w-full items-center justify-between gap-12 rounded-16 border border-white/[0.24] bg-white/[0.12] p-16 text-left"
    >
      <div className="flex min-w-0 flex-col gap-4">
        <p className="text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-white/70">
          Referral code
        </p>
        <p className="truncate text-[24px] font-medium leading-[28px] text-[#FAFAFA]">{EXAMPLE_REFERRAL_CODE}</p>
      </div>
      <button
        type="button"
        aria-label="Copy referral code"
        onClick={copy}
        className="flex size-40 shrink-0 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
      >
        <CopyStrokeIcon className="size-20" />
      </button>
    </div>
  );
}

// ---------- Story cards ----------
function GuessStoryView({
  card,
  answer,
  onAnswer,
  onShare,
  result,
}: {
  card: GuessCard;
  answer?: Answer;
  onAnswer: (answer: Answer) => void;
  onShare: () => void;
  // graded result line, worked out over the whole story so no line repeats
  result?: string;
}) {
  const [sliderValue, setSliderValue] = useState(() => Math.round(((card.min ?? 0) + (card.max ?? 100)) / 2));
  // 2026-12-14 design review: pixel confetti on a right answer, once, when it is given (not when coming back to the card)
  const [wasAnsweredOnOpen] = useState(() => Boolean(answer));
  const isQuiet = useContext(StillContext);
  const hasConfetti = Boolean(answer) && !wasAnsweredOnOpen && !isStillShot && !isQuiet && isRightGuess(card, answer);

  if (card.isPlain || answer) {
    return (
      <>
        <StoryLayout
          content={
            <RevealContent
              tag={card.tag}
              reveal={card.reveal}
              result={result}
              guess={answer?.kind === "number" ? answer.value : undefined}
              animate
            />
          }
          action={<SharePill onClick={onShare} />}
        />
        {hasConfetti && <PixelConfetti />}
      </>
    );
  }

  if (card.guessKind === "slider") {
    return (
      <StoryLayout
        content={<SliderInput card={card} value={sliderValue} onChange={setSliderValue} />}
        action={
          <PillButton onClick={() => onAnswer({ kind: "number", value: sliderValue })}>Lock in my guess</PillButton>
        }
      />
    );
  }

  // 2026-12-14 design review: "I picked and then show result, no need this UI extra step for wrong/correct answers":
  // a pick goes straight to the answer (was 0.9 s of the tiles with the right one lit and a check on the pick)
  const handlePick = (id: string) => onAnswer({ kind: "option", id });

  return (
    <StoryLayout
      content={<OptionsInput card={card} onPick={handlePick} />}
      // 2026-12-14 design review (Figma 09 Toolkit guess, "Choose", find a better wording): a hint where the button row
      // sits, Body 16 in "Button light", in after the last tile. Same 48px row as before
      action={
        <p
          className={cx(
            // Figma (05 / 07 / 09 guess): the text's own bottom sits 32 px from the card's bottom, like the buttons
            "wrapped-in flex h-48 items-end text-[16px] leading-[26px] text-[#DCE0FF] transition-opacity duration-300"
          )}
          style={HINT_DELAY}
        >
          {card.hint ?? "Pick one to lock it in"}
        </p>
      }
    />
  );
}

function WishStoryView({
  onSkip,
  onShare,
  initialText,
}: {
  onSkip: () => void;
  onShare: () => void;
  initialText?: string;
}) {
  const { wish } = useWrappedState();
  const [text, setText] = useState(initialText ?? "");

  if (wish) {
    return (
      <StoryLayout content={<WishThanksContent text={wish.text} animate />} action={<SharePill onClick={onShare} />} />
    );
  }

  // No signing (PM, 2026-12-09): the text goes to the analytics server in the background, so the thank-you shows at once
  const send = () => wrapped.saveWish(text.trim());

  return (
    <StoryLayout
      content={
        // a question names its card, so no tag; centred like the other cards (Figma design, 2026-12-10)
        <div className="flex flex-col items-center gap-24 text-center" data-wrapped-interactive>
          <Title className="wrapped-in wrapped-d1">One wish for GMX in 2027. What is it?</Title>
          <div className="wrapped-in wrapped-d2 relative w-full">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={140}
              rows={4}
              placeholder="New markets, a feature, a fix… the GMX team reads every wish"
              aria-label="Your wish for GMX in 2027"
              className="wrapped-textarea block w-full resize-none rounded-16 border border-white/[0.24] bg-white/[0.12] p-16 pb-28 text-[16px] leading-[22px] text-[#FAFAFA] outline-none focus:border-white/60"
            />
            <span className="absolute bottom-10 right-14 text-[12px] leading-[16px] text-white/70">
              {text.length}/140
            </span>
          </div>
          {/* 2026-12-14 Figma (17): no "One wish per wallet" under the field */}
        </div>
      }
      action={
        <div className="flex gap-12">
          <PillButton variant="ghost" onClick={onSkip}>
            Skip
          </PillButton>
          <PillButton onClick={send} disabled={!text.trim()}>
            Send
          </PillButton>
        </div>
      }
    />
  );
}

// the rank drumroll runs 2.2 s (contents.tsx › useDrumroll), the confetti bursts as it lands
const RANK_CONFETTI_DELAY_MS = 2200;

function StoryCardView({
  card,
  answer,
  onAnswer,
  onShare,
  onSkip,
  onReplay,
  initialText,
  score,
  isDareOnClosing,
  result,
}: {
  card: StoryCard;
  answer?: Answer;
  onAnswer: (answer: Answer) => void;
  onShare: () => void;
  onSkip: () => void;
  onReplay: () => void;
  initialText?: string;
  score?: GuessScore;
  // fix 5 decision 3: A puts the score and the dare on the closing card, B gives them their own card
  isDareOnClosing: boolean;
  result?: string;
}) {
  const isQuiet = useContext(StillContext);
  const isHeld = useContext(HoldContext);
  const share = <SharePill onClick={onShare} />;
  const dare = <SharePill label="Dare a friend" onClick={onShare} />;
  switch (card.kind) {
    case "show":
      return (
        <StoryLayout
          content={<ShowContent card={card} animate />}
          action={card.action === "shareCode" ? <ShareCodePill onClick={onShare} /> : share}
        />
      );
    case "guess":
      return <GuessStoryView card={card} answer={answer} onAnswer={onAnswer} onShare={onShare} result={result} />;
    case "heatmap":
      return <StoryLayout content={<HeatmapContent card={card} animate />} action={share} />;
    case "rank":
      // 2026-12-14 design review: "for high numbers let's add confetti here as well (0-10%)": top 10% or better gets
      // the pixel confetti when the drumroll lands on the number (2.2 s), from the number
      return (
        <>
          <StoryLayout content={<RankContent card={card} animate />} action={share} />
          {!isStillShot && !isQuiet && !isHeld && (card.rank / card.outOf) * 100 <= 10 && (
            <PixelConfetti delayMs={RANK_CONFETTI_DELAY_MS} originY={card.rankOf === "volume" ? 0.33 : 0.42} />
          )}
        </>
      );
    case "wish":
      return <WishStoryView onSkip={onSkip} onShare={onShare} initialText={initialText} />;
    case "closing": {
      const closingScore = isDareOnClosing ? score : undefined;
      return (
        <StoryLayout
          isActionLow
          content={<ClosingContent card={card} score={closingScore} animate />}
          action={
            <div className="flex w-full gap-12 md:w-auto [&>*]:flex-1 md:[&>*]:flex-none">
              <PillButton variant="ghost" onClick={onReplay}>
                Replay my year
              </PillButton>
              {closingScore ? dare : share}
            </div>
          }
        />
      );
    }
    case "score":
      return <StoryLayout content={score && <ScoreContent score={score} animate />} action={dare} />;
  }
}

// ---------- Gate screens: intro, loading, error, no trades, shared link ----------
function LoadingView() {
  return (
    <StoryLayout
      content={
        <div className="flex flex-col items-center gap-16" aria-busy="true" aria-label="Loading your year">
          <div className="wrapped-skeleton h-36 w-[132px] rounded-full" />
          <div className="wrapped-skeleton h-[76px] w-[248px] max-w-full rounded-12" />
          <div className="wrapped-skeleton h-20 w-[292px] max-w-full rounded-6" />
          <div className="wrapped-skeleton h-36 w-[216px] rounded-full" />
        </div>
      }
      action={<div className="wrapped-skeleton h-48 w-[119px] rounded-full" />}
    />
  );
}

// 2026-12-14 preload: the intro's shapes, while the font and the background load (only when that takes over 200 ms)
function FirstScreenSkeleton({ isConnected }: { isConnected: boolean }) {
  return (
    <StoryLayout
      content={
        <div className="flex flex-col items-center gap-16" aria-busy="true" aria-label="Loading">
          <div className="wrapped-skeleton h-[41px] w-[58px] rounded-8" />
          <div className="flex flex-col items-center gap-8">
            <div className="wrapped-skeleton h-[44px] w-[236px] max-w-full rounded-12" />
            <div className="wrapped-skeleton h-[44px] w-[176px] max-w-full rounded-12" />
          </div>
          <div className="wrapped-skeleton h-[40px] w-[236px] max-w-full rounded-6" />
          {isConnected && <div className="wrapped-skeleton h-28 w-[164px] rounded-full" />}
        </div>
      }
      action={<div className={cx("wrapped-skeleton h-48 rounded-full", isConnected ? "w-full" : "w-[184px]")} />}
    />
  );
}

export function StoryOverlay() {
  const history = useHistory();
  const { settings, source, isSessionConnected, wish } = useWrappedState();
  const cards = useMemo(
    () => buildStory(settings, settings.data),
    // the story is built once per open, like a real story load
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // shot mode (Figma capture) opens right at one screen and holds it still
  const shotCardId = shot?.screen === "story" ? shot.cardId : undefined;
  const [screen, setScreen] = useState<Screen>(() =>
    shot && shot.screen !== "app" ? shot.screen : source === "link" ? "shared" : "intro"
  );
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      cards.findIndex((c) => c.id === shotCardId)
    )
  );
  const [replayKey, setReplayKey] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => ({
    ...shot?.answers,
    ...(shotCardId && shot?.state === "reveal" && shot.answer ? { [shotCardId]: shot.answer } : {}),
  }));
  const [isSpacePaused, setIsSpacePaused] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(shot?.state === "menu");
  const [isHidden, setIsHidden] = useState(false);
  const [hasFailedOnce, setHasFailedOnce] = useState(false);

  // Preload (preload.ts, design review: "don't rush to show the UI"): the first screen shows once the Wrapped font and the
  // background's first frame are in (5 s at most); a wait over 200 ms shows the intro's skeleton meanwhile
  const [isFontReady, setIsFontReady] = useState(false);
  const [isBgReady, setIsBgReady] = useState(false);
  const [isWaitCapped, setIsWaitCapped] = useState(false);
  const [isSkeletonShown, setIsSkeletonShown] = useState(false);
  const isPreloading = !isStillShot && !isWaitCapped && !(isFontReady && isBgReady);
  const onBgReady = useCallback(() => setIsBgReady(true), []);
  useEffect(() => {
    if (isStillShot) return;
    let isLive = true;
    void loadWrappedFont().then(() => isLive && setIsFontReady(true));
    const skeleton = window.setTimeout(() => setIsSkeletonShown(true), SKELETON_AFTER_MS);
    const cap = window.setTimeout(() => setIsWaitCapped(true), FIRST_SCREEN_CAP_MS);
    return () => {
      isLive = false;
      window.clearTimeout(skeleton);
      window.clearTimeout(cap);
    };
  }, []);
  // then the cards' pictures, in story order: the first cards' first (Start waits for those), then the rest one at a
  // time at low priority, so they never slow down the first screen or each other
  const picturesReady = useRef<Promise<void>>(Promise.resolve());
  const arePicturesReady = useRef(false);
  useEffect(() => {
    if (isPreloading) return;
    let isLive = true;
    const perCard = cards.map(cardPictureUrls);
    const first = Promise.all(
      perCard
        .slice(0, FIRST_CARDS)
        .flat()
        .map((url) => loadPicture(url))
    ).then(() => {
      arePicturesReady.current = true;
    });
    picturesReady.current = first;
    void first.then(async () => {
      for (const url of perCard.slice(FIRST_CARDS).flat()) {
        if (!isLive) return;
        await loadPicture(url, true);
      }
    });
    return () => {
      isLive = false;
    };
  }, [cards, isPreloading]);
  const loadRun = useRef(0);

  const cardRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const loadTimer = useRef<number>();

  const card = cards[index];
  const isStory = screen === "story";
  const isRing = isStory && settings.cardSwitch === "carousel" && !isFigmaCapture;
  // the main card's size, for the faint cards beside it
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);
  // carousel: each faint card shows its own background (StoryBackground › RingPictures): a still per look, and for a
  // card that has been in the middle, the last copy of its moving frame
  const isRingMode = settings.cardSwitch === "carousel" && !isFigmaCapture;
  const [ringStills, setRingStills] = useState<ReadonlyMap<string, string>>(() => new Map());
  const ringFrames = useRef(new Map<string, string>());
  const ringUrls = useRef(new Set<string>());
  const ringLooks = useMemo(() => {
    const byCard = cards.map((_, at) => {
      const bg: CardBg = { ...getCardBg(cards, at), tone: settings.bgTone, style: settings.bgStyle };
      return { key: JSON.stringify(bg), bg };
    });
    const unique = [...new Map(byCard.map((look) => [look.key, look])).values()];
    return { keys: byCard.map((look) => look.key), unique };
  }, [cards, settings.bgTone, settings.bgStyle]);
  const onRingPicture = useCallback((key: string, url: string) => {
    if (url.startsWith("blob:")) ringUrls.current.add(url);
    if (!key.startsWith("card:")) {
      setRingStills((prev) => new Map(prev).set(key, url));
      return;
    }
    // a newer copy of a card's frame: no render needed, the next turn picks it up
    const old = ringFrames.current.get(key);
    ringFrames.current.set(key, url);
    if (old) {
      URL.revokeObjectURL(old);
      ringUrls.current.delete(old);
    }
  }, []);
  useEffect(() => {
    const urls = ringUrls.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  const ringBgOf = useCallback(
    (at: number) =>
      ringFrames.current.get(`card:${at}:${ringLooks.keys[at]}`) ?? ringStills.get(ringLooks.keys[at]) ?? null,
    [ringLooks, ringStills]
  );
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () =>
      setFrame((prev) =>
        prev && prev.width === el.offsetWidth && prev.height === el.offsetHeight
          ? prev
          : { width: el.offsetWidth, height: el.offsetHeight }
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The card swinging into place (HoldContext): set in the same render that moves to it (React's "adjust state when a
  // prop changes" pattern), so its animations never start early; cleared once it has landed
  const reducedMotion = usePrefersReducedMotion();
  const [arriving, setArriving] = useState<number | null>(null);
  const [ringFrom, setRingFrom] = useState({ index, replayKey });
  if (ringFrom.index !== index || ringFrom.replayKey !== replayKey) {
    setRingFrom({ index, replayKey });
    const turns =
      isRing &&
      Boolean(frame) &&
      Math.abs(index - ringFrom.index) === 1 &&
      replayKey === ringFrom.replayKey &&
      !isStillShot &&
      !reducedMotion;
    setArriving(turns ? index : null);
  }
  const isTurning = arriving === index;
  const ringPictures = useMemo<RingPictures | undefined>(
    () =>
      isRingMode
        ? {
            looks: ringLooks.unique,
            frameKey: isRing ? `card:${index}:${ringLooks.keys[index]}` : undefined,
            isTurning,
            onPicture: onRingPicture,
          }
        : undefined,
    [index, isRing, isRingMode, isTurning, onRingPicture, ringLooks]
  );

  // carousel: the new main card swings in from where it stood on the ring, as the ring turns one step
  const lastRingIndex = useRef(index);
  const lastRingReplay = useRef(replayKey);
  useLayoutEffect(() => {
    const step = index - lastRingIndex.current;
    const isReplay = replayKey !== lastRingReplay.current;
    lastRingIndex.current = index;
    lastRingReplay.current = replayKey;
    const el = cardRef.current;
    if (!isRing || !frame || !el || isReplay || Math.abs(step) !== 1 || isStillShot || reducedMotion) {
      setArriving(null);
      return;
    }
    el.animate(
      [
        { transform: ringTransform(step, frame), opacity: RING_SIDE_OPACITY, filter: RING_SIDE_BLUR },
        { opacity: 1, filter: "blur(0px)", offset: 0.4 },
        { transform: ringTransform(0, frame), opacity: 1, filter: "blur(0px)" },
      ],
      { duration: RING_MS, easing: RING_EASE }
    );
    // on the animation clock (not a timer), so it stays in step with the move even when frames are slow
    const landed = el.animate([], { duration: RING_LANDED_MS });
    landed.onfinish = () => setArriving((at) => (at === index ? null : at));
    return () => landed.cancel();
    // only a move between cards turns the ring
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, replayKey]);
  const score = useMemo(() => shot?.score ?? getGuessScore(cards, answers), [cards, answers]);
  const resultLines = useMemo(() => getResultLines(cards, answers), [cards, answers]);
  const isDareOnClosing = settings.dare === "closing";
  // the side cards of the carousel (stable, so the memoised ring skips renders that change nothing for it)
  const renderRingCard = useCallback(
    (c: StoryCard) => (
      <StoryCardView
        card={c}
        answer={answers[c.id]}
        onAnswer={noop}
        onShare={noop}
        onSkip={noop}
        onReplay={noop}
        score={score}
        isDareOnClosing={isDareOnClosing}
        result={resultLines[c.id]}
      />
    ),
    [answers, score, isDareOnClosing, resultLines]
  );

  const phase: "input" | "play" | "end" = useMemo(() => {
    if (!card) return "end";
    if (card.kind === "closing") return "end";
    if (card.kind === "guess" && !card.isPlain && !answers[card.id]) return "input";
    if (card.kind === "wish" && !wish) return "input";
    return "play";
  }, [answers, card, wish]);

  const isPaused = isSpacePaused || isMenuOpen || isHidden || Boolean(shot);
  const currentBg = useMemo(
    () => ({
      ...(screen === "story" ? getCardBg(cards, index) : STORY_BG),
      tone: settings.bgTone,
      style: settings.bgStyle,
    }),
    [cards, index, screen, settings.bgTone, settings.bgStyle]
  );

  const close = useCallback(() => {
    wrapped.close();
    if (window.location.pathname === "/wrapped") {
      history.replace("/trade");
    }
  }, [history]);

  // The year is fetched as soon as the wallet is known (on open, or when it connects), not on Start, so Start goes
  // straight to card 1 once it's ready; the loading screen shows only for what's left (2026-12-10 design review: the wait
  // after Start was too long). A failed fetch is fetched again on retry.
  const loadStartedAt = useRef<number | undefined>(isSessionConnected ? performance.now() : undefined);
  useEffect(() => {
    if (isSessionConnected && loadStartedAt.current === undefined) loadStartedAt.current = performance.now();
  }, [isSessionConnected]);

  const startLoading = useCallback(() => {
    if (settings.data === "none") {
      setScreen("noTrades");
      return;
    }
    window.clearTimeout(loadTimer.current);
    if (settings.data === "loading") {
      setScreen("loading"); // stays loading (Tester state)
      return;
    }
    const finish = () => {
      if (settings.data === "error" && !hasFailedOnce) {
        setHasFailedOnce(true);
        loadStartedAt.current = undefined;
        setScreen("error");
        return;
      }
      setIndex(0);
      setScreen("story");
    };
    const startedAt = loadStartedAt.current ?? performance.now();
    loadStartedAt.current = startedAt;
    const left = LOADING_MS - (performance.now() - startedAt);
    if (left <= 0 && arePicturesReady.current) {
      finish();
      return;
    }
    // the first cards' pictures too (preload.ts), so none shows before its picture; at most 3 s after Start
    setScreen("loading");
    const run = ++loadRun.current;
    const pictures = withCap(picturesReady.current, STORY_PICTURES_CAP_MS);
    loadTimer.current = window.setTimeout(
      () => void pictures.then(() => run === loadRun.current && finish()),
      Math.max(0, left)
    );
  }, [hasFailedOnce, settings.data]);

  useEffect(
    () => () => {
      window.clearTimeout(loadTimer.current);
      loadRun.current += 1;
    },
    []
  );

  // Start: a pixel dither wave rises from the button, and the next screen switches in under it (ditherWave.ts)
  const startWithWave = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      playSound("start");
      const card = cardRef.current;
      if (!card) {
        startLoading();
        return;
      }
      playDitherWave(card, e.currentTarget, startLoading);
    },
    [startLoading]
  );

  const connect = useCallback(() => {
    wrapped.connect();
    if (source === "app") startLoading();
  }, [source, startLoading]);

  // 2026-12-14 debug ("sometimes it skipped a step"): the next card's arrow shows at once in the same spot, so a double
  // tap moved two cards. A second press while the card is still switching is ignored.
  const lastMoveAt = useRef(0);
  const canMove = () => {
    const now = performance.now();
    // in the carousel, until the card has landed: a press mid-turn made the new card jump back to the side
    if (now - lastMoveAt.current < (isRing ? RING_LANDED_MS : NAV_LOCK_MS)) return false;
    lastMoveAt.current = now;
    return true;
  };

  const goNext = useCallback(() => {
    // no moving on from an open question (design review, 2026-12-10): the pick, "Lock in my guess" or the wish's own Skip
    // button are the way forward, so taps and the → key do nothing here
    if (!isStory || !card || phase === "input") return;
    if (index < cards.length - 1 && canMove()) {
      playSound("next");
      setIndex(index + 1);
      setIsSpacePaused(false);
    }
  }, [card, cards.length, index, isStory, phase]);

  const goPrev = useCallback(() => {
    if (!isStory || !canMove()) return;
    playSound("back");
    if (index > 0) {
      setIndex(index - 1);
    } else {
      setReplayKey((k) => k + 1);
    }
    setIsSpacePaused(false);
  }, [index, isStory]);

  const replay = useCallback(() => {
    setAnswers({});
    setIndex(0);
    setReplayKey((k) => k + 1);
  }, []);

  // keyboard: ← → move, Space pauses, Esc closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isTyping = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
      if (e.key === "Escape") {
        e.preventDefault();
        if (isTyping) (e.target as HTMLElement).blur();
        else if (isMenuOpen) setIsMenuOpen(false);
        else close();
        return;
      }
      if (isTyping || isMenuOpen) return;
      // a held arrow key repeats; one card per key press
      if (e.repeat && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
        e.preventDefault();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        if (isStory) setIsSpacePaused((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, goNext, goPrev, isMenuOpen, isStory]);

  useEffect(() => {
    const onVisibility = () => setIsHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // lock page scroll while open. 2026-12-14 performance + a11y: the page under the story isn't drawn and can't be
  // reached by keyboard or screen readers while it's open (wrapped.css › #root.wrapped-under; toasts stay visible)
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const root = document.getElementById("root");
    root?.classList.add("wrapped-under");
    root?.setAttribute("inert", "");
    cardRef.current?.focus();
    return () => {
      document.body.style.overflow = prev;
      root?.classList.remove("wrapped-under");
      root?.removeAttribute("inert");
    };
  }, []);

  let content: ReactNode = null;
  if (screen === "intro") {
    content = (
      <StoryLayout
        content={
          <div className="flex flex-col items-center gap-16 text-center">
            {/* 2026-12-14 Figma design (Intro): the GMX mark over the title, a shorter line */}
            <GmxMark className="wrapped-in h-[41.19px] w-[58.06px]" aria-label="GMX" />
            <BigTitle className="wrapped-in wrapped-d1">
              Your 2026
              <br />
              on GMX
            </BigTitle>
            {/* 2026-12-14 Figma text (Start and states) */}
            <Line className="wrapped-in wrapped-d2">
              Your year in trades,
              <br />
              plus 5 guesses about yourself
            </Line>
            {isSessionConnected && <Chip className="wrapped-in wrapped-d3">Wallet {EXAMPLE_ADDRESS}</Chip>}
          </div>
        }
        action={
          isSessionConnected ? (
            // 2026-12-14 design review: Start grows sideways when the card appears, until it fills the row
            <PillButton
              onClick={startWithWave}
              className={cx("w-full overflow-hidden", !isStillShot && "wrapped-start-grow")}
            >
              Let's go
            </PillButton>
          ) : (
            <PillButton icon={<WalletPillIcon />} onClick={connect}>
              Connect wallet
            </PillButton>
          )
        }
      />
    );
  } else if (screen === "loading") {
    content = <LoadingView />;
  } else if (screen === "error") {
    content = (
      <StoryLayout
        content={
          <div className="flex flex-col items-center gap-16 text-center">
            <Tag className="wrapped-in">Wrapped 2026</Tag>
            <BigTitle className="wrapped-in wrapped-d1">Your year is still loading</BigTitle>
            <Line className="wrapped-in wrapped-d2">Check your connection and try again</Line>
          </div>
        }
        action={<PillButton onClick={startLoading}>Try again</PillButton>}
      />
    );
  } else if (screen === "noTrades") {
    content = (
      <StoryLayout
        content={
          <div className="flex flex-col items-center gap-16 text-center">
            <Tag className="wrapped-in">Wrapped 2026</Tag>
            <BigTitle className="wrapped-in wrapped-d1">Your GMX story starts in 2027.</BigTitle>
            <Line className="wrapped-in wrapped-d2">This referral code lowers your fees from your first trade:</Line>
            <ReferralBlock />
            <Chip className="wrapped-in wrapped-d3">Wallet {EXAMPLE_ADDRESS}</Chip>
          </div>
        }
        action={
          <PillButton
            onClick={() => {
              wrapped.close();
              history.push("/trade");
            }}
          >
            Start trading
          </PillButton>
        }
      />
    );
  } else if (screen === "shared") {
    const isNonTrader = isSessionConnected && settings.data === "none";
    // a dare link (?score=3-5) from the closing card or the score card
    const sharedScore = isNonTrader
      ? undefined
      : shot?.score ?? parseScore(new URLSearchParams(window.location.search).get("score"));
    const startTrading = (
      <PillButton
        variant={isSessionConnected ? "primary" : "ghost"}
        onClick={() => {
          wrapped.close();
          history.replace("/trade");
        }}
      >
        Start trading
      </PillButton>
    );
    content = (
      <StoryLayout
        content={
          <div className="flex flex-col items-center gap-16 text-center">
            {sharedScore && (
              <span className="wrapped-in text-[#FAFAFA]">
                <PixelGlyph name="socrates" size={96} />
              </span>
            )}
            <Tag className="wrapped-in">Shared with you</Tag>
            <BigTitle className="wrapped-in wrapped-d1">
              {isNonTrader
                ? "No GMX trades in 2026"
                : sharedScore
                  ? `They knew themselves ${formatScore(sharedScore)}`
                  : "A GMX trader shared their 2026"}
            </BigTitle>
            <Line className="wrapped-in wrapped-d2">
              {!isSessionConnected
                ? sharedScore
                  ? `Can you ${getDareVerb(sharedScore)} it? Connect your wallet to guess your own 2026, or start trading with their referral code`
                  : "Connect your wallet to see your own Wrapped, or start trading with their referral code"
                : isNonTrader
                  ? "Start 2027 with a fee discount: use their referral code"
                  : sharedScore
                    ? `Can you ${getDareVerb(sharedScore)} it? Your own Wrapped is ready`
                    : "Your own Wrapped is ready too"}
            </Line>
            {(!isSessionConnected || isNonTrader) && <ReferralBlock />}
          </div>
        }
        action={
          !isSessionConnected ? (
            <div className="flex gap-12">
              {startTrading}
              <PillButton icon={<WalletPillIcon />} onClick={connect}>
                Connect wallet
              </PillButton>
            </div>
          ) : isNonTrader ? (
            startTrading
          ) : (
            <PillButton onClick={startLoading}>{sharedScore ? "Take the dare" : "See my Wrapped"}</PillButton>
          )
        }
      />
    );
  } else if (card) {
    const isLast = index === cards.length - 1;
    const nav =
      phase === "input" || card.kind === "closing"
        ? {}
        : {
            prev: <ArrowButton direction="prev" onClick={goPrev} />,
            next: isLast ? undefined : <ArrowButton direction="next" onClick={goNext} />,
          };
    content = (
      <StoryNavContext.Provider value={nav}>
        <CardSwap swapKey={`${index}-${replayKey}`} isGhostOff={isRing}>
          <StoryCardView
            card={card}
            answer={answers[card.id]}
            onAnswer={(answer) => {
              // 2026-12-14 design review "add sounds": a right guess chimes up (with the confetti), others a soft two-note
              if (card.kind === "guess") playSound(isRightGuess(card, answer) ? "right" : "miss");
              setAnswers((a) => ({ ...a, [card.id]: answer }));
            }}
            onShare={() => setIsMenuOpen(true)}
            onSkip={() => {
              playSound("next");
              setIndex((i) => Math.min(cards.length - 1, i + 1));
            }}
            onReplay={replay}
            initialText={shot?.state === "typed" && card.id === shotCardId ? SHOT_WISH_TEXT : undefined}
            score={score}
            isDareOnClosing={settings.dare === "closing"}
            result={resultLines[card.id]}
          />
        </CardSwap>
      </StoryNavContext.Provider>
    );
  }
  // preload: nothing for a moment, then the intro's skeleton, until the first screen's font and background are in
  if (isPreloading) content = isSkeletonShown ? <FirstScreenSkeleton isConnected={isSessionConnected} /> : null;

  const progress =
    screen === "story" ? (
      <ProgressBar
        count={cards.length}
        index={index}
        fill={{
          // no timer (2026-12-14): the current segment is simply lit, the arrows move on
          mode: phase === "input" ? "none" : "full",
          key: `${index}-${phase}-${replayKey}`,
        }}
      />
    ) : screen === "loading" ? (
      <ProgressBar count={cards.length} index={-1} fill={{ mode: "none" }} />
    ) : undefined;

  return (
    <Portal>
      <div
        className={cx(
          // the dark ground behind the ring on a phone too (the page showed through while the cards turned)
          "wrapped-root fixed inset-0 z-[1100] select-none bg-[#020202]",
          isFigmaCapture && "wrapped-figma-capture"
        )}
        role="dialog"
        aria-modal="true"
        aria-label="GMX Wrapped 2026"
      >
        <TitleFxFilter />
        {/* desktop and tablet: blurred card background behind the card */}
        <div className="absolute inset-0 overflow-hidden bg-[#020202] max-md:hidden">
          <div
            ref={backdropRef}
            className="absolute left-[-100px] top-[-100px] h-[calc(100%+200px)] w-[calc(100%+200px)] blur-[60px]"
          />
          <div className="absolute inset-0 bg-black/60" />
        </div>

        <div
          className={cx("relative flex h-full items-center justify-center", isRing && "overflow-hidden")}
          style={isRing && frame ? { perspective: Math.round(frame.width * 3) } : undefined}
        >
          {isRing && frame && (
            <CardRing
              cards={cards}
              index={index}
              frame={frame}
              bgOf={ringBgOf}
              hasGlow={settings.cardEdge === "beam"}
              arriving={arriving}
              renderCard={renderRingCard}
            />
          )}
          {/* C · moving glow: sits behind the card at its exact size, so only the part outside the card shows */}
          {/* (in the carousel each card carries its own glow, see CardRing) */}
          {settings.cardEdge === "beam" && !isRing && (
            <Beam className="absolute left-1/2 top-1/2 aspect-[9/16] h-[min(824px,calc(100dvh-76px))] -translate-x-1/2 -translate-y-1/2 max-md:hidden" />
          )}
          <div
            ref={cardRef}
            tabIndex={-1}
            className={cx(
              isRing && "z-10",
              "relative h-full w-full touch-manipulation overflow-hidden bg-[#1f35c9] outline-none [container-type:size] md:aspect-[9/16] md:h-[min(824px,calc(100dvh-76px))] md:w-auto md:rounded-16",
              // the card's own edge, so it doesn't melt into the blurred copy of its background behind it
              {
                "md:shadow-[0_0_0_1px_rgba(255,255,255,0.06),0_0_140px_12px_rgba(46,72,230,0.5)]":
                  settings.cardEdge === "glow",
                "md:shadow-[0_0_0_1px_rgba(255,255,255,0.16),0_32px_96px_rgba(0,0,0,0.7)]":
                  settings.cardEdge === "line",
                "md:shadow-[0_0_0_1px_rgba(255,255,255,0.1)]": settings.cardEdge === "beam",
              }
            )}
            onContextMenu={(e) => e.preventDefault()}
          >
            <StoryBackground
              bg={currentBg}
              isPaused={isPaused}
              backdropRef={backdropRef}
              isCentreDark={settings.centreDark}
              centreShade={settings.centreShade}
              ring={ringPictures}
              onReady={onBgReady}
            />
            <TopBar progress={progress} onClose={close} isBrandHidden={screen === "intro"} />
            {/* while the card swings in, its own animations wait at their start (wrapped.css › .wrapped-hold) */}
            <HoldContext.Provider value={arriving === index}>
              <div className={cx("contents", arriving === index && "wrapped-hold")}>{content}</div>
            </HoldContext.Provider>
            {isMenuOpen && card && isStory && (
              <ShareMenu
                card={card}
                bg={currentBg}
                wishText={wish?.text}
                score={score}
                onClose={() => setIsMenuOpen(false)}
              />
            )}
            {isStory && isSpacePaused && !isMenuOpen && (
              <div className="pointer-events-none absolute right-16 top-[72px] z-20 rounded-full bg-black/40 px-10 py-4 text-[12px] font-medium text-white/85">
                Paused
              </div>
            )}
          </div>
        </div>
      </div>
    </Portal>
  );
}
