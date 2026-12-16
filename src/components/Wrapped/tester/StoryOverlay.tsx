// Wrapped prototype (design review only): the story viewer (full screen on phones, 9:16 card from 768px).
import cx from "classnames";
import {
  createContext,
  MouseEvent,
  MutableRefObject,
  ReactNode,
  RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useHistory } from "react-router-dom";

import { helperToast } from "lib/helperToast";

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
import {
  buildStory,
  EXAMPLE_ADDRESS,
  EXAMPLE_REFERRAL_CODE,
  getCardBg,
  getPostFacts,
  GuessCard,
  STORY_BG,
  StoryCard,
  suggestReferralCode,
} from "./data";
import { CardWaveLook, cardWaveLook, playCardWave, playDitherWave } from "./ditherWave";
import {
  ArrowButton,
  Chip,
  Line,
  PillButton,
  ProgressBar,
  ShareCodePill,
  SharePill,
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
import { ImageProps, ShareImage, ShareMenu, useWidth } from "./ShareMenu";
import { playSound } from "./sound";
import { useWrappedState, wrapped } from "./store";
import { StoryBackground } from "./StoryBackground";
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

function BigTitle({ children, className, isSmall }: { children: ReactNode; className?: string; isSmall?: boolean }) {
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

// 2026-12-14 design review (A · soft cross-fade between steps): when the story moves to another card, a still copy
// of the card that was on screen fades out over the next one while its parts come in (the background fades too,
// StoryBackground). The copy is taken while rendering, before React swaps the card; it can't be tapped.
// 2026-12-14 design review "navigation should switch faster between steps": 250 ms (was 500 ms)
const CARD_FADE_MS = 250;
// a second next/back press inside this window is ignored (a double tap used to skip a card)
const NAV_LOCK_MS = 400;

const isReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function CardSwap({
  swapKey,
  children,
  waveRef,
  cardRef,
}: {
  swapKey: string;
  children: ReactNode;
  // 2026-12-15 design review: when set, this swap is the one-wave pixel transition from there (ditherWave.ts); else the fade
  waveRef?: MutableRefObject<CardWaveLook | null>;
  cardRef?: RefObject<HTMLDivElement>;
}) {
  const liveRef = useRef<HTMLDivElement>(null);
  const ghostHostRef = useRef<HTMLDivElement>(null);
  const lastKey = useRef(swapKey);
  const ghost = useRef<HTMLElement | null>(null);
  const stopWave = useRef<(() => void) | null>(null);
  // 2026-12-15 design review ("waves working together with animation on the next screen … should work one by one, wave
  // and then appear content"): while a wave runs, the next card's content waits; it mounts (and plays its own entrance
  // animations) once the wave has passed
  const heldKey = useRef<string | null>(null);
  const [, showHeld] = useReducer((n: number) => n + 1, 0);
  if (lastKey.current !== swapKey) {
    lastKey.current = swapKey;
    // a tap during the wave ends it first, so the copy below isn't half hidden
    stopWave.current?.();
    stopWave.current = null;
    if (liveRef.current && !isStillShot) ghost.current = liveRef.current.cloneNode(true) as HTMLElement;
    const isWave = Boolean(waveRef?.current && ghost.current) && !isReducedMotion();
    heldKey.current = isWave ? swapKey : null;
  }
  useLayoutEffect(() => {
    const copy = ghost.current;
    const host = ghostHostRef.current;
    const look = waveRef?.current ?? null;
    if (waveRef) waveRef.current = null;
    ghost.current = null;
    const key = swapKey;
    // only this swap's own wave lets its content in (a newer swap has already put its own key here)
    const show = () => {
      if (heldKey.current !== key) return;
      heldKey.current = null;
      showHeld();
    };
    if (!copy || !host || isReducedMotion()) {
      show();
      return;
    }
    copy.classList.add("wrapped-ghost");
    host.appendChild(copy);
    if (look && cardRef?.current && liveRef.current) {
      const stop = playCardWave(cardRef.current, liveRef.current, copy, look, show);
      stopWave.current = stop;
      return stop;
    }
    show();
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
        {heldKey.current === swapKey ? null : children}
      </div>
      <div ref={ghostHostRef} aria-hidden className="pointer-events-none absolute inset-0" />
    </>
  );
}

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

// 2026-12-16 PM feedback 6.6 + design review "A · Picture on top": a shared link opens on the picture that was shared
// (the same image as the link preview), above the message. It shrinks on short screens so the buttons stay in view.
function SharedPicture(props: ImageProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className="wrapped-in relative aspect-[9/16] h-[clamp(160px,calc(100cqh-470px),400px)] overflow-hidden rounded-12 shadow-[0_10px_36px_rgba(0,0,0,0.6)]"
    >
      {width > 0 && (
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `scale(${width / 360})` }}>
          <ShareImage {...props} />
        </div>
      )}
    </div>
  );
}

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
  onShare?: () => void;
  // graded result line, worked out over the whole story so no line repeats
  result?: string;
}) {
  const [sliderValue, setSliderValue] = useState(() => Math.round(((card.min ?? 0) + (card.max ?? 100)) / 2));
  // 2026-12-14 design review: pixel confetti on a right answer, once, when it is given (not when coming back to the card)
  const [wasAnsweredOnOpen] = useState(() => Boolean(answer));
  const hasConfetti = Boolean(answer) && !wasAnsweredOnOpen && !isStillShot && isRightGuess(card, answer);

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
          action={onShare && <SharePill onClick={onShare} />}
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
          {/* 2026-12-16 Figma (17 · Wish): "Your wish", as on the card */}
          <Title className="wrapped-in wrapped-d1">Your wish for GMX in 2027. What is it?</Title>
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
  // 2026-12-16 design review: "we decided to leave sharing button on all screen as we had" (undoes the 9-card
  // limit of PM feedback 6.8): every card has Share again, card 10 its "Share my code"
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
          {!isStillShot && (card.rank / card.outOf) * 100 <= 10 && (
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
  const score = useMemo(() => shot?.score ?? getGuessScore(cards, answers), [cards, answers]);
  const resultLines = useMemo(() => getResultLines(cards, answers), [cards, answers]);
  const phase: "input" | "play" | "end" = useMemo(() => {
    if (!card) return "end";
    if (card.kind === "closing") return "end";
    if (card.kind === "guess" && !card.isPlain && !answers[card.id]) return "input";
    if (card.kind === "wish" && !wish) return "input";
    return "play";
  }, [answers, card, wish]);

  // 2026-12-16 design review: reaching the closing card counts as having gone through Wrapped; from then on the menu
  // item is a plain one, no star or shine (Entry.tsx)
  useEffect(() => {
    if (isStory && card?.kind === "closing" && !shot) wrapped.setSeen(true);
  }, [isStory, card]);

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
  const cardWaveRef = useRef<CardWaveLook | null>(null);
  // 2026-12-15 design review: every card change is the one-wave pixel transition (ditherWave.ts), each step with its own
  // shape and starting point; going back plays that step's wave in reverse
  const aimWave = (step: number, isBack = false) => {
    cardWaveRef.current = isStillShot ? null : cardWaveLook(step, isBack);
  };
  const canMove = () => {
    const now = performance.now();
    if (now - lastMoveAt.current < NAV_LOCK_MS) return false;
    lastMoveAt.current = now;
    return true;
  };

  const goNext = useCallback(() => {
    // no moving on from an open question (design review, 2026-12-10): the pick, "Lock in my guess" or the wish's own Skip
    // button are the way forward, so taps and the → key do nothing here
    if (!isStory || !card || phase === "input") return;
    if (index < cards.length - 1 && canMove()) {
      playSound("next");
      aimWave(index);
      setIndex(index + 1);
      setIsSpacePaused(false);
    }
  }, [card, cards.length, index, isStory, phase]);

  const goPrev = useCallback(() => {
    if (!isStory || !canMove()) return;
    playSound("back");
    aimWave(index - 1, true);
    if (index > 0) {
      setIndex(index - 1);
    } else {
      setReplayKey((k) => k + 1);
    }
    setIsSpacePaused(false);
  }, [index, isStory]);

  const replay = useCallback(() => {
    aimWave(0);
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
            <BigTitle className="wrapped-in wrapped-d1">Your GMX story starts in 2027</BigTitle>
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
    // the card that was shared (?card=volume), shown on top as the picture they posted; no card → the plain page
    const linkParams = new URLSearchParams(window.location.search);
    const sharedCardId = shot?.screen === "shared" ? shot.cardId : linkParams.get("card") ?? undefined;
    const sharedIndex = cards.findIndex((c) => c.id === sharedCardId && c.kind !== "wish");
    // 2026-12-16 PM feedback 6.7: the title names the sharer's trader type, "A Night Owl knew themselves 3 of 5"
    // (shot mode: the example trader's type)
    const closingCard = cards.find((c) => c.kind === "closing");
    const sharerType =
      linkParams.get("type") ?? (shot && closingCard?.kind === "closing" ? closingCard.typeName : undefined);
    const sharer = sharerType ? `${/^[AEIOU]/i.test(sharerType) ? "An" : "A"} ${sharerType}` : undefined;
    const sharedPicture: ImageProps | undefined =
      sharedIndex < 0
        ? undefined
        : {
            card: cards[sharedIndex],
            bg: getCardBg(cards, sharedIndex),
            hideUsd: linkParams.get("usd") !== "1",
            referral: { code: EXAMPLE_REFERRAL_CODE },
            score: sharedScore,
          };
    const isDareOnPicture = sharedPicture?.card.kind === "closing" && Boolean(sharedScore);
    const dareAsk = sharedScore && !isDareOnPicture ? `Can you ${getDareVerb(sharedScore)} it? ` : "";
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
            {sharedScore && !sharedPicture && (
              <span className="wrapped-in text-[#FAFAFA]">
                <PixelGlyph name="socrates" size={96} />
              </span>
            )}
            <Tag className="wrapped-in">Shared with you</Tag>
            {sharedPicture && <SharedPicture {...sharedPicture} />}
            <BigTitle className="wrapped-in wrapped-d1" isSmall={Boolean(sharedPicture)}>
              {isNonTrader
                ? "No GMX trades in 2026"
                : sharedScore
                  ? `${sharer ?? "They"} knew themselves ${formatScore(sharedScore)}`
                  : `${sharer ?? "A GMX trader"} shared their 2026`}
            </BigTitle>
            <Line className="wrapped-in wrapped-d2">
              {/* 2026-12-16 PM feedback 6.10 (design call): the closing picture on top already asks "Can you beat
                  that?", so the line under it doesn't ask again */}
              {!isSessionConnected
                ? sharedScore
                  ? `${dareAsk}Connect your wallet to guess your own 2026, or start trading with their referral code`
                  : "Connect your wallet to see your own Wrapped, or start trading with their referral code"
                : isNonTrader
                  ? "Start 2027 with a fee discount: use their referral code"
                  : sharedScore
                    ? `${dareAsk}Your own Wrapped is ready`
                    : "Your own Wrapped is ready too"}
            </Line>
            {/* design call: with the picture on top, its QR + code stand in for the code box (and the link applies
                the code), so the buttons stay in view on short phones */}
            {(!isSessionConnected || isNonTrader) && !sharedPicture && <ReferralBlock />}
          </div>
        }
        action={
          !isSessionConnected ? (
            <div className="flex gap-12">
              {startTrading}
              {/* 2026-12-16 PM feedback 6.7: on a dare the main button is the dare (it connects the wallet first) */}
              {sharedScore ? (
                <PillButton
                  onClick={() => {
                    // one tap: connect, then straight into their own story to take the dare
                    wrapped.connect();
                    startLoading();
                  }}
                >
                  Take the dare
                </PillButton>
              ) : (
                <PillButton icon={<WalletPillIcon />} onClick={connect}>
                  Connect wallet
                </PillButton>
              )}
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
        <CardSwap swapKey={`${index}-${replayKey}`} waveRef={cardWaveRef} cardRef={cardRef}>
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
              if (index < cards.length - 1) aimWave(index);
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

        <div className="relative flex h-full items-center justify-center">
          {/* C · moving glow: sits behind the card at its exact size, so only the part outside the card shows */}
          {settings.cardEdge === "beam" && (
            <Beam className="absolute left-1/2 top-1/2 aspect-[9/16] h-[min(824px,calc(100dvh-76px))] -translate-x-1/2 -translate-y-1/2 max-md:hidden" />
          )}
          <div
            ref={cardRef}
            tabIndex={-1}
            className={cx(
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
              onReady={onBgReady}
            />
            <TopBar progress={progress} onClose={close} isBrandHidden={screen === "intro"} />
            {content}
            {isMenuOpen && card && isStory && (
              <ShareMenu
                card={card}
                bg={currentBg}
                suggestedCode={suggestReferralCode(cards)}
                postFacts={getPostFacts(cards)}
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
