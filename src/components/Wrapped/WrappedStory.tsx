import { plural, t, Trans } from "@lingui/macro";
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

import { WRAPPED_WISH_KEY } from "config/localStorage";
import type { WrappedDocument } from "domain/wrapped/types";
import type { WrappedGmxAllTime } from "domain/wrapped/useWrappedGmxAllTime";
import type { WrappedAnswer } from "domain/wrapped/wrappedGuesses";
import { getWrappedSuggestedCode, type WrappedSharedLink } from "domain/wrapped/wrappedShareLink";
import { MAX_WRAPPED_WISH_LENGTH, WrappedSlideKind, type WrappedSlide } from "domain/wrapped/wrappedStory";
import { getWrappedWishEventProps } from "domain/wrapped/wrappedWish";
import { helperToast } from "lib/helperToast";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { userAnalytics } from "lib/userAnalytics";
import type { WrappedWishEvent } from "lib/userAnalytics/types";
import { shortenAddressOrEns } from "lib/wallets";

import Portal from "components/Portal/Portal";

import CopyStrokeIcon from "img/ic_copy_stroke.svg?react";
import GmxMark from "img/wrapped/wrapped_gmx_mark.svg?react";

import { useWrappedStoryAnalytics } from "./useWrappedStoryAnalytics";
import { WrappedBackground } from "./WrappedBackground";
import {
  WRAPPED_DRUMROLL_MS,
  WrappedAnswerContent,
  WrappedClosingContent,
  WrappedHeatmapContent,
  WrappedOptionsInput,
  WrappedRankContent,
  WrappedSliderInput,
  WrappedSocratesBadge,
  WrappedWishThanksContent,
} from "./WrappedCardContents";
import {
  getIsWrappedGuessAsked,
  getWrappedCardBg,
  getWrappedCardGrade,
  getWrappedGuessScore,
  getWrappedResultLines,
  getWrappedSharerName,
  getWrappedStoryCard,
  getWrappedStoryCards,
  getWrappedSummaryTraderType,
  WRAPPED_STORY_BG,
  type WrappedGuessCard,
  type WrappedGuessScore,
  type WrappedStoryCard,
} from "./wrappedCards";
import { WrappedConfetti } from "./WrappedConfetti";
import {
  ArrowButton,
  BigTitle,
  Chip,
  Line,
  PillButton,
  ProgressBar,
  ShareCodePill,
  SharePill,
  Tag,
  Title,
  TopBar,
  WalletPillIcon,
  withBreaks,
} from "./WrappedParts";
import {
  getWrappedCardPictureUrls,
  loadWrappedFont,
  loadWrappedPicture,
  WRAPPED_FIRST_CARDS,
  WRAPPED_FIRST_SCREEN_CAP_MS,
  WRAPPED_SKELETON_AFTER_MS,
  WRAPPED_STORY_PICTURES_CAP_MS,
  withWrappedCap,
} from "./wrappedPreload";
import { WrappedShareMenu } from "./WrappedShareMenu";
import { playWrappedSound } from "./wrappedSound";
import { cardWaveLook, playCardWave, playDitherWave, type CardWaveLook } from "./wrappedWave";

import "./Wrapped.css";

export type WrappedScreen = "preparing" | "intro" | "loading" | "error" | "noTrades" | "shared" | "story";

// the pick hint comes in after the four tiles (400 ms + 3 × 120 ms)
const HINT_DELAY = { animationDelay: "900ms" };
// a second next/back press inside this window is ignored, so a double tap never skips a card
const NAV_LOCK_MS = 400;
const CARD_FADE_MS = 250;

const getIsReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// the arrows are the only way between cards; a question shows none until it's answered
const StoryNavContext = createContext<{ prev?: ReactNode; next?: ReactNode }>({});

function StoryLayout({
  content,
  action,
  isActionLow,
}: {
  content: ReactNode;
  action?: ReactNode;
  isActionLow?: boolean;
}) {
  const nav = useContext(StoryNavContext);
  return (
    <div className="absolute inset-0 z-10 flex flex-col">
      <div className="h-[calc(63px+max(0px,env(safe-area-inset-top)-12px))] shrink-0" />
      <div className="min-h-12 flex-1" />
      <div className="px-24 md:px-28">{content}</div>
      <div className="min-h-0 flex-1" />
      {/* gives way (down to 12px) when tall content would push the buttons out of a short card */}
      <div className="h-[clamp(28px,calc(19.2cqh-88px),74px)] min-h-12 shrink" />
      <div className="flex flex-col items-center gap-16 px-16 pb-[max(24px,env(safe-area-inset-bottom))]">
        {nav.prev || nav.next ? (
          <div className="flex w-full items-center justify-between gap-16">
            {action ?? <span />}
            <div className="flex shrink-0 items-center gap-16">
              {nav.prev}
              {nav.next}
            </div>
          </div>
        ) : (
          <div className={cx("flex w-full items-center justify-center", !isActionLow && "pb-8")}>{action}</div>
        )}
      </div>
    </div>
  );
}

// "Wrapped/Title effects": a soft glow plus two 1px inner shadows, which CSS text-shadow can't do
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

/**
 * Between cards a pixel wave crosses the card: a still copy of the old card stays ahead of it, and the next card's
 * content mounts (and plays its entrance) only once the wave has passed. Reduced motion swaps at once
 */
function CardSwap({
  swapKey,
  children,
  waveRef,
  cardRef,
}: {
  swapKey: string;
  children: ReactNode;
  waveRef: MutableRefObject<CardWaveLook | null>;
  cardRef: RefObject<HTMLDivElement>;
}) {
  const liveRef = useRef<HTMLDivElement>(null);
  const ghostHostRef = useRef<HTMLDivElement>(null);
  const lastKey = useRef(swapKey);
  const ghost = useRef<HTMLElement | null>(null);
  const stopWave = useRef<(() => void) | null>(null);
  const heldKey = useRef<string | null>(null);
  const [, showHeld] = useReducer((n: number) => n + 1, 0);

  // the copy is taken while rendering, before React swaps the card
  if (lastKey.current !== swapKey) {
    lastKey.current = swapKey;
    stopWave.current?.();
    stopWave.current = null;
    if (liveRef.current) ghost.current = liveRef.current.cloneNode(true) as HTMLElement;
    heldKey.current = waveRef.current && ghost.current && !getIsReducedMotion() ? swapKey : null;
  }

  useLayoutEffect(() => {
    const copy = ghost.current;
    const host = ghostHostRef.current;
    const look = waveRef.current;
    waveRef.current = null;
    ghost.current = null;
    const key = swapKey;
    // only this swap's own wave lets its content in
    const show = () => {
      if (heldKey.current !== key) return;
      heldKey.current = null;
      showHeld();
    };
    if (!copy || !host || getIsReducedMotion()) {
      show();
      return;
    }
    copy.classList.add("wrapped-ghost");
    host.appendChild(copy);
    if (look && cardRef.current && liveRef.current) {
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
    // the swap runs once per key
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

// the moving glow around the desktop card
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

function ReferralBlock({ code }: { code: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      helperToast.success(t`Referral code copied`);
    } catch {
      helperToast.error(t`Couldn't copy the referral code`);
    }
  };
  return (
    <div className="wrapped-in wrapped-d3 flex w-full items-center justify-between gap-12 rounded-16 border border-white/[0.24] bg-white/[0.12] p-16 text-left">
      <div className="flex min-w-0 flex-col gap-4">
        <p className="text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-white/70">
          <Trans>Referral code</Trans>
        </p>
        <p className="truncate text-[24px] font-medium leading-[28px] text-[#FAFAFA]">{code}</p>
      </div>
      <button
        type="button"
        aria-label={t`Copy referral code`}
        onClick={copy}
        className="flex size-40 shrink-0 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
      >
        <CopyStrokeIcon className="size-20" />
      </button>
    </div>
  );
}

function GuessStoryView({
  card,
  answer,
  onAnswer,
  onShare,
  result,
}: {
  card: WrappedGuessCard;
  answer?: WrappedAnswer;
  onAnswer: (answer: WrappedAnswer) => void;
  onShare: () => void;
  result?: string;
}) {
  const { spec } = card;
  const [sliderValue, setSliderValue] = useState(() =>
    spec.type === "slider" ? Math.round((spec.min + spec.max) / 2) : 0
  );
  // the confetti plays once, when a right answer is given, not when coming back to the card
  const wasAnsweredOnOpen = useRef(Boolean(answer)).current;
  const hasConfetti = !wasAnsweredOnOpen && getWrappedCardGrade(card, answer) === "right";

  if (card.isPlain || answer) {
    return (
      <>
        <StoryLayout
          content={<WrappedAnswerContent view={card.view} tag={card.tag} result={result} animate />}
          action={<SharePill onClick={onShare} />}
        />
        {hasConfetti && <WrappedConfetti />}
      </>
    );
  }

  if (card.input === "slider") {
    return (
      <StoryLayout
        content={<WrappedSliderInput card={card} value={sliderValue} onChange={setSliderValue} />}
        action={
          <PillButton onClick={() => onAnswer({ kind: "number", value: sliderValue })}>
            <Trans>Lock in my guess</Trans>
          </PillButton>
        }
      />
    );
  }

  return (
    <StoryLayout
      content={<WrappedOptionsInput card={card} onPick={(id) => onAnswer({ kind: "option", id })} />}
      action={
        <p className="wrapped-in flex h-48 items-end text-[16px] leading-[26px] text-[#DCE0FF]" style={HINT_DELAY}>
          {card.hint ?? t`Pick one to lock it in`}
        </p>
      }
    />
  );
}

function WishStoryView({
  tag,
  year,
  sentWish,
  onSend,
  onSkip,
  onShare,
}: {
  tag: string;
  year: number;
  sentWish: string | undefined;
  onSend: (wish: string) => void;
  onSkip: () => void;
  onShare: () => void;
}) {
  const [text, setText] = useState("");
  const nextYear = year + 1;
  const trimmed = text.trim();

  if (sentWish) {
    return (
      <StoryLayout
        content={<WrappedWishThanksContent tag={tag} text={sentWish} animate />}
        action={<SharePill onClick={onShare} />}
      />
    );
  }

  return (
    <StoryLayout
      content={
        <div className="flex flex-col items-center gap-24 text-center">
          <Title className="wrapped-in wrapped-d1">{t`Your wish for GMX in ${nextYear}. What is it?`}</Title>
          <div className="wrapped-in wrapped-d2 relative w-full">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={MAX_WRAPPED_WISH_LENGTH}
              rows={4}
              placeholder={t`New markets, a feature, a fix… the GMX team reads every wish`}
              aria-label={t`Your wish for GMX in ${nextYear}`}
              className="wrapped-textarea block w-full resize-none rounded-16 border border-white/[0.24] bg-white/[0.12] p-16 pb-28 text-[16px] leading-[22px] text-[#FAFAFA] outline-none focus:border-white/60"
            />
            <span className="absolute bottom-10 right-14 text-[12px] leading-[16px] text-white/70">
              {text.length}/{MAX_WRAPPED_WISH_LENGTH}
            </span>
          </div>
        </div>
      }
      action={
        <div className="flex gap-12">
          <PillButton variant="ghost" onClick={onSkip}>
            <Trans>Skip</Trans>
          </PillButton>
          <PillButton onClick={() => onSend(trimmed)} disabled={!trimmed}>
            <Trans>Send</Trans>
          </PillButton>
        </div>
      }
    />
  );
}

function StoryCardView({
  card,
  year,
  answer,
  onAnswer,
  onShare,
  onSkip,
  onReplay,
  sentWish,
  onSendWish,
  score,
  result,
}: {
  card: WrappedStoryCard;
  year: number;
  answer?: WrappedAnswer;
  onAnswer: (answer: WrappedAnswer) => void;
  onShare: () => void;
  onSkip: () => void;
  onReplay: () => void;
  sentWish: string | undefined;
  onSendWish: (wish: string) => void;
  score?: WrappedGuessScore;
  result?: string;
}) {
  const share = <SharePill onClick={onShare} />;

  switch (card.type) {
    case "show":
      return (
        <StoryLayout
          content={<WrappedAnswerContent view={card.view} tag={card.tag} animate />}
          action={card.action === "shareCode" ? <ShareCodePill onClick={onShare} /> : share}
        />
      );
    case "guess":
      return <GuessStoryView card={card} answer={answer} onAnswer={onAnswer} onShare={onShare} result={result} />;
    case "heatmap":
      return <StoryLayout content={<WrappedHeatmapContent card={card} animate />} action={share} />;
    case "rank":
      return (
        <>
          <StoryLayout content={<WrappedRankContent card={card} animate />} action={share} />
          {card.topPct <= 10 && <WrappedConfetti delayMs={WRAPPED_DRUMROLL_MS} originY={0.33} />}
        </>
      );
    case "wish":
      return (
        <WishStoryView
          tag={card.tag}
          year={year}
          sentWish={sentWish}
          onSend={onSendWish}
          onSkip={onSkip}
          onShare={onShare}
        />
      );
    case "closing":
      return (
        <StoryLayout
          isActionLow
          content={<WrappedClosingContent card={card} score={score} animate />}
          action={
            <div className="flex w-full gap-12 md:w-auto [&>*]:flex-1 md:[&>*]:flex-none">
              <PillButton variant="ghost" onClick={onReplay}>
                <Trans>Replay my year</Trans>
              </PillButton>
              {score ? <SharePill label={<Trans>Dare a friend</Trans>} onClick={onShare} /> : share}
            </div>
          }
        />
      );
  }
}

function LoadingView() {
  return (
    <StoryLayout
      content={
        <div className="flex flex-col items-center gap-16" aria-busy="true" aria-label={t`Loading your year`}>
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

function FirstScreenSkeleton({ isConnected }: { isConnected: boolean }) {
  return (
    <StoryLayout
      content={
        <div className="flex flex-col items-center gap-16" aria-busy="true" aria-label={t`Loading`}>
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

function WalletChip({ address }: { address: string }) {
  const short = shortenAddressOrEns(address, 13);
  return (
    <Chip className="wrapped-in wrapped-d3">
      <Trans>Wallet {short}</Trans>
    </Chip>
  );
}

function SharedView({
  year,
  link,
  isConnected,
  isNonTrader,
  referralCode,
  onConnect,
  onDare,
  onContinue,
  onStartTrading,
}: {
  year: number;
  link: WrappedSharedLink;
  isConnected: boolean;
  isNonTrader: boolean;
  referralCode?: string;
  onConnect: () => void;
  onDare: () => void;
  onContinue: () => void;
  onStartTrading: () => void;
}) {
  const score = isNonTrader ? undefined : link.score;
  const sharer = link.traderType ? getWrappedSharerName(link.traderType) : undefined;
  const nextYear = year + 1;
  const dareAsk = score ? (score.known === score.total ? t`Can you match it?` : t`Can you beat it?`) : undefined;
  let title: string;
  if (isNonTrader) {
    title = t`No GMX trades in ${year}`;
  } else if (score) {
    const known = score.known;
    const total = score.total;
    title = sharer ? t`${sharer} knew themselves ${known} of ${total}` : t`They knew themselves ${known} of ${total}`;
  } else {
    title = sharer ? t`${sharer} shared their ${year}` : t`A GMX trader shared their ${year}`;
  }
  let line: string;
  if (!isConnected && referralCode) {
    line = score
      ? t`Connect your wallet to guess your own ${year}, or start trading with their referral code`
      : t`Connect your wallet to see your own Wrapped, or start trading with their referral code`;
  } else if (!isConnected) {
    line = score ? t`Connect your wallet to guess your own ${year}` : t`Connect your wallet to see your own Wrapped`;
  } else if (isNonTrader) {
    line = referralCode
      ? t`Start ${nextYear} with a fee discount: use their referral code`
      : t`Your GMX story starts in ${nextYear}`;
  } else {
    line = score ? t`Your own Wrapped is ready` : t`Your own Wrapped is ready too`;
  }
  const startTrading = (
    <PillButton variant={isConnected ? "primary" : "ghost"} onClick={onStartTrading}>
      <Trans>Start trading</Trans>
    </PillButton>
  );

  return (
    <StoryLayout
      content={
        <div className="flex flex-col items-center gap-16 text-center">
          {score && (
            <span className="wrapped-in">
              <WrappedSocratesBadge size={96} />
            </span>
          )}
          <Tag className="wrapped-in">
            <Trans>Shared with you</Trans>
          </Tag>
          <BigTitle className="wrapped-in wrapped-d1">{title}</BigTitle>
          <Line className="wrapped-in wrapped-d2">{dareAsk ? `${dareAsk} ${line}` : line}</Line>
          {(!isConnected || isNonTrader) && referralCode && <ReferralBlock code={referralCode} />}
        </div>
      }
      action={
        !isConnected ? (
          <div className="flex gap-12">
            {startTrading}
            {score ? (
              <PillButton onClick={onDare}>
                <Trans>Take the dare</Trans>
              </PillButton>
            ) : (
              <PillButton icon={<WalletPillIcon />} onClick={onConnect}>
                <Trans>Connect wallet</Trans>
              </PillButton>
            )}
          </div>
        ) : isNonTrader ? (
          startTrading
        ) : (
          <PillButton onClick={onContinue}>
            {score ? <Trans>Take the dare</Trans> : <Trans>See my Wrapped</Trans>}
          </PillButton>
        )
      }
    />
  );
}

type Props = {
  year: number;
  screen: WrappedScreen;
  /** the wallet the story is for, real or the dev sample */
  address?: string;
  document?: WrappedDocument;
  slides: WrappedSlide[];
  /** the EVM account for referral codes; undefined on Solana */
  evmAccount?: string;
  /** the code the trader joined with or was invited with (shown on the no-trades page) */
  referralCode?: string;
  /** the friend's page code: the stored ?ref= code with a confirmed owner, known without a wallet */
  sharerReferralCode?: string;
  sharedLink: WrappedSharedLink;
  /** GMX's all-time totals for the GMX year card */
  gmxAllTime?: WrappedGmxAllTime;
  onStart: () => void;
  onConnect: () => void;
  /** a friend's dare: connect if needed, then straight into their own story */
  onDare: () => void;
  onRetry: () => void;
  onClose: () => void;
  onStartTrading: () => void;
};

export function WrappedStory({
  year,
  screen,
  address,
  document,
  slides,
  evmAccount,
  referralCode,
  sharerReferralCode,
  sharedLink,
  gmxAllTime,
  onStart,
  onConnect,
  onDare,
  onRetry,
  onClose,
  onStartTrading,
}: Props) {
  const cards = useMemo(
    () =>
      document?.cards
        ? getWrappedStoryCards(
            { document, cards: document.cards, isMine: false, isUsdHidden: false, gmxAllTime },
            slides
          )
        : [],
    [document, gmxAllTime, slides]
  );
  const [index, setIndex] = useState(0);
  const [replayKey, setReplayKey] = useState(0);
  const [answers, setAnswers] = useState<Partial<Record<WrappedSlideKind, WrappedAnswer>>>({});
  const [isSpacePaused, setIsSpacePaused] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isHidden, setIsHidden] = useState(false);
  // another wallet's story starts from its first card, with no answers
  const storyAddress = document?.address;
  useEffect(() => {
    setIndex(0);
    setAnswers({});
    setIsMenuOpen(false);
  }, [storyAddress]);
  // one wish per wallet, kept only on this device
  const [sentWish, setSentWish] = useLocalStorageSerializeKey<string | undefined>(
    [WRAPPED_WISH_KEY, year, address ?? ""],
    undefined
  );

  // the first screen shows once the font and the background's first frame are in, at most after 5 s
  const [isFontReady, setIsFontReady] = useState(false);
  const [isBgReady, setIsBgReady] = useState(false);
  const [isWaitCapped, setIsWaitCapped] = useState(false);
  const [isSkeletonShown, setIsSkeletonShown] = useState(false);
  const isPreloading = !isWaitCapped && !(isFontReady && isBgReady);
  const onBgReady = useCallback(() => setIsBgReady(true), []);
  useEffect(() => {
    let isLive = true;
    void loadWrappedFont().then(() => isLive && setIsFontReady(true));
    const skeleton = window.setTimeout(() => setIsSkeletonShown(true), WRAPPED_SKELETON_AFTER_MS);
    const cap = window.setTimeout(() => setIsWaitCapped(true), WRAPPED_FIRST_SCREEN_CAP_MS);
    return () => {
      isLive = false;
      window.clearTimeout(skeleton);
      window.clearTimeout(cap);
    };
  }, []);

  // the first cards' pictures before the story opens (3 s at most), then the rest one at a time at low priority
  const [arePicturesReady, setArePicturesReady] = useState(false);
  useEffect(() => {
    if (isPreloading || cards.length === 0) return;
    let isLive = true;
    const perCard = cards.map(getWrappedCardPictureUrls);
    const first = Promise.all(
      perCard
        .slice(0, WRAPPED_FIRST_CARDS)
        .flat()
        .map((url) => loadWrappedPicture(url))
    );
    void withWrappedCap(first, WRAPPED_STORY_PICTURES_CAP_MS).then(() => isLive && setArePicturesReady(true));
    void first.then(async () => {
      for (const url of perCard.slice(WRAPPED_FIRST_CARDS).flat()) {
        if (!isLive) return;
        await loadWrappedPicture(url, true);
      }
    });
    return () => {
      isLive = false;
    };
  }, [cards, isPreloading]);

  const shownScreen: WrappedScreen = screen === "story" && !arePicturesReady ? "loading" : screen;
  const isStory = shownScreen === "story";
  const card = isStory ? cards[index] : undefined;
  const score = useMemo(() => getWrappedGuessScore(cards, answers), [cards, answers]);
  const resultLines = useMemo(() => getWrappedResultLines(cards, answers), [cards, answers]);
  const phase: "input" | "play" | "end" = useMemo(() => {
    if (!card || card.type === "closing") return "end";
    if (getIsWrappedGuessAsked(card) && !answers[card.kind]) return "input";
    if (card.type === "wish" && !sentWish) return "input";
    return "play";
  }, [answers, card, sentWish]);

  const { trackClose, trackReplay, trackShareClick, trackShareMethod } = useWrappedStoryAnalytics({
    screen: shownScreen,
    slides,
    population: document?.population,
    address: storyAddress,
    index,
  });
  const handleClose = useCallback(() => {
    trackClose();
    onClose();
  }, [onClose, trackClose]);

  const isPaused = isSpacePaused || isMenuOpen || isHidden;
  const bg = useMemo(() => (isStory ? getWrappedCardBg(card, index) : WRAPPED_STORY_BG), [card, index, isStory]);

  const cardRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const cardWaveRef = useRef<CardWaveLook | null>(null);
  const lastMoveAt = useRef(0);
  const aimWave = (step: number, isBack = false) => {
    cardWaveRef.current = cardWaveLook(step, isBack);
  };
  const canMove = () => {
    const now = performance.now();
    if (now - lastMoveAt.current < NAV_LOCK_MS) return false;
    lastMoveAt.current = now;
    return true;
  };

  const goNext = useCallback(() => {
    // an open question moves on only by its own answer, Lock in or the wish's Skip
    if (!isStory || !card || phase === "input") return;
    if (index < cards.length - 1 && canMove()) {
      playWrappedSound("next");
      aimWave(index);
      setIndex(index + 1);
      setIsSpacePaused(false);
    }
  }, [card, cards.length, index, isStory, phase]);

  const goPrev = useCallback(() => {
    if (!isStory || !canMove()) return;
    playWrappedSound("back");
    aimWave(index - 1, true);
    if (index > 0) {
      setIndex(index - 1);
    } else {
      setReplayKey((key) => key + 1);
    }
    setIsSpacePaused(false);
  }, [index, isStory]);

  const replay = useCallback(() => {
    trackReplay();
    aimWave(0);
    setAnswers({});
    setIndex(0);
    setReplayKey((key) => key + 1);
  }, [trackReplay]);

  const handleStart = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      playWrappedSound("start");
      setIndex(0);
      const cardElement = cardRef.current;
      if (!cardElement) {
        onStart();
        return;
      }
      playDitherWave(cardElement, e.currentTarget, onStart);
    },
    [onStart]
  );

  const handleSendWish = useCallback(
    (wish: string) => {
      if (!wish || !document) return;
      userAnalytics.pushEvent<WrappedWishEvent>({
        event: "WrappedWish",
        data: { ...getWrappedWishEventProps(wish), year: document.year, population: document.population },
      });
      setSentWish(wish);
    },
    [document, setSentWish]
  );

  // ← → move, Space pauses the background, Esc closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isTyping = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
      if (e.key === "Escape") {
        e.preventDefault();
        if (isTyping) (e.target as HTMLElement).blur();
        else if (isMenuOpen) setIsMenuOpen(false);
        else handleClose();
        return;
      }
      if (isTyping || isMenuOpen) return;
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
        if (isStory) setIsSpacePaused((paused) => !paused);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goNext, goPrev, handleClose, isMenuOpen, isStory]);

  useEffect(() => {
    const onVisibility = () => setIsHidden(window.document.hidden);
    window.document.addEventListener("visibilitychange", onVisibility);
    return () => window.document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // the page under the story is not drawn and can't be reached by keyboard or screen readers while it is open
  useEffect(() => {
    const body = window.document.body;
    const prevOverflow = body.style.overflow;
    body.style.overflow = "hidden";
    const root = window.document.getElementById("root");
    root?.classList.add("wrapped-under");
    root?.setAttribute("inert", "");
    cardRef.current?.focus();
    return () => {
      body.style.overflow = prevOverflow;
      root?.classList.remove("wrapped-under");
      root?.removeAttribute("inert");
    };
  }, []);

  const getShareCard = useMemo(() => {
    const shareCards = document?.cards;
    if (!document || !shareCards || !card) return undefined;
    const slide = slides.find((s) => s.kind === card.kind) ?? { kind: card.kind, isGuess: false };
    return (isUsdHidden: boolean) =>
      getWrappedStoryCard(slide, { document, cards: shareCards, slides, isMine: true, isUsdHidden, gmxAllTime });
  }, [card, document, gmxAllTime, slides]);
  const summaryType = document?.cards ? getWrappedSummaryTraderType(document.cards) : undefined;
  const guessCount = slides.filter((slide) => slide.isGuess).length;
  const nextYear = year + 1;
  const isConnected = Boolean(address);

  let content: ReactNode = null;
  if (shownScreen === "preparing" || shownScreen === "loading") {
    content = shownScreen === "loading" ? <LoadingView /> : <FirstScreenSkeleton isConnected={false} />;
  } else if (shownScreen === "intro") {
    content = (
      <StoryLayout
        content={
          <div className="flex flex-col items-center gap-16 text-center">
            <GmxMark className="wrapped-in h-[41.19px] w-[58.06px]" aria-label="GMX" />
            <BigTitle className="wrapped-in wrapped-d1">{withBreaks(t`Your ${year}\non GMX`)}</BigTitle>
            <Line className="wrapped-in wrapped-d2">
              {document?.cards && guessCount > 0
                ? plural(guessCount, {
                    one: "Your year in trades, plus # guess about yourself",
                    other: "Your year in trades, plus # guesses about yourself",
                  })
                : t`Your year in trades`}
            </Line>
            {address && <WalletChip address={address} />}
          </div>
        }
        action={
          isConnected ? (
            <PillButton onClick={handleStart} className="wrapped-start-grow w-full overflow-hidden">
              <Trans>Let's go</Trans>
            </PillButton>
          ) : (
            <PillButton icon={<WalletPillIcon />} onClick={onConnect}>
              <Trans>Connect wallet</Trans>
            </PillButton>
          )
        }
      />
    );
  } else if (shownScreen === "error") {
    content = (
      <StoryLayout
        content={
          <div className="flex flex-col items-center gap-16 text-center">
            <Tag className="wrapped-in">
              <Trans>Wrapped {year}</Trans>
            </Tag>
            <BigTitle className="wrapped-in wrapped-d1">{t`Your year is still loading`}</BigTitle>
            <Line className="wrapped-in wrapped-d2">{t`Check your connection and try again`}</Line>
          </div>
        }
        action={
          <PillButton onClick={onRetry}>
            <Trans>Try again</Trans>
          </PillButton>
        }
      />
    );
  } else if (shownScreen === "noTrades") {
    content = (
      <StoryLayout
        content={
          <div className="flex flex-col items-center gap-16 text-center">
            <Tag className="wrapped-in">
              <Trans>Wrapped {year}</Trans>
            </Tag>
            <BigTitle className="wrapped-in wrapped-d1">{t`Your GMX story starts in ${nextYear}`}</BigTitle>
            {referralCode && (
              <>
                <Line className="wrapped-in wrapped-d2">{t`This referral code lowers your fees from your first trade:`}</Line>
                <ReferralBlock code={referralCode} />
              </>
            )}
            {address && <WalletChip address={address} />}
          </div>
        }
        action={
          <PillButton onClick={onStartTrading}>
            <Trans>Start trading</Trans>
          </PillButton>
        }
      />
    );
  } else if (shownScreen === "shared") {
    content = (
      <SharedView
        year={year}
        link={sharedLink}
        isConnected={isConnected}
        isNonTrader={document !== undefined && !document.isTrader}
        referralCode={sharerReferralCode}
        onConnect={onConnect}
        onDare={onDare}
        onContinue={onDare}
        onStartTrading={onStartTrading}
      />
    );
  } else if (card) {
    const isLast = index === cards.length - 1;
    const nav =
      phase === "input" || card.type === "closing"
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
            year={year}
            answer={answers[card.kind]}
            onAnswer={(answer) => {
              playWrappedSound(getWrappedCardGrade(card, answer) === "right" ? "right" : "miss");
              setAnswers((prev) => ({ ...prev, [card.kind]: answer }));
            }}
            onShare={() => {
              trackShareClick();
              setIsMenuOpen(true);
            }}
            onSkip={() => {
              playWrappedSound("next");
              if (index < cards.length - 1) {
                aimWave(index);
                setIndex(index + 1);
              }
            }}
            onReplay={replay}
            sentWish={sentWish}
            onSendWish={handleSendWish}
            score={card.type === "closing" ? score : undefined}
            result={resultLines[card.kind]}
          />
        </CardSwap>
      </StoryNavContext.Provider>
    );
  }
  if (isPreloading) content = isSkeletonShown ? <FirstScreenSkeleton isConnected={isConnected} /> : null;

  const progress =
    shownScreen === "story" ? (
      <ProgressBar count={cards.length} index={index} isWaiting={phase === "input"} />
    ) : shownScreen === "loading" ? (
      <ProgressBar count={Math.max(1, cards.length)} index={-1} />
    ) : undefined;

  return (
    <Portal>
      <div
        className="wrapped-root fixed inset-0 z-[1100] select-none bg-[#020202]"
        role="dialog"
        aria-modal="true"
        aria-label={t`GMX Wrapped ${year}`}
      >
        <TitleFxFilter />
        <div className="absolute inset-0 overflow-hidden bg-[#020202] max-md:hidden">
          <div
            ref={backdropRef}
            className="absolute left-[-100px] top-[-100px] h-[calc(100%+200px)] w-[calc(100%+200px)] blur-[60px]"
          />
          <div className="absolute inset-0 bg-black/60" />
        </div>

        <div className="relative flex h-full items-center justify-center">
          <Beam
            isPaused={isPaused}
            className="absolute left-1/2 top-1/2 aspect-[9/16] h-[min(824px,calc(100dvh-76px))] -translate-x-1/2 -translate-y-1/2 max-md:hidden"
          />
          <div
            ref={cardRef}
            tabIndex={-1}
            className="relative h-full w-full touch-manipulation overflow-hidden bg-[#1f35c9] outline-none [container-type:size] md:aspect-[9/16] md:h-[min(824px,calc(100dvh-76px))] md:w-auto md:rounded-16 md:shadow-[0_0_0_1px_rgba(255,255,255,0.1)]"
            onContextMenu={(e) => e.preventDefault()}
          >
            <WrappedBackground bg={bg} isPaused={isPaused} backdropRef={backdropRef} onReady={onBgReady} />
            <TopBar year={year} progress={progress} onClose={handleClose} isBrandHidden={shownScreen === "intro"} />
            {content}
            {isMenuOpen && card && getShareCard && (
              <WrappedShareMenu
                getCard={getShareCard}
                bg={bg}
                year={year}
                account={evmAccount}
                wishText={sentWish}
                score={card.type === "closing" ? score : undefined}
                traderType={summaryType}
                suggestedCode={summaryType && evmAccount ? getWrappedSuggestedCode(summaryType, evmAccount) : undefined}
                onShareMethod={trackShareMethod}
                onClose={() => setIsMenuOpen(false)}
              />
            )}
            {isStory && isSpacePaused && !isMenuOpen && (
              <div className="pointer-events-none absolute right-16 top-[72px] z-20 rounded-full bg-black/40 px-10 py-4 text-[12px] font-medium text-white/85">
                <Trans>Paused</Trans>
              </div>
            )}
          </div>
        </div>
      </div>
    </Portal>
  );
}
