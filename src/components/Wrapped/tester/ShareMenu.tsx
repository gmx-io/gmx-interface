// Wrapped prototype (design review only): the share window.
// Fix 5 (PM feedback 1, point 4): every card shares as a tall story image (9:16) or, since the 2026-12-15 team
// decision (Figma 706:4169 Story, 706:4194 Square), a square image (1:1) in place of the wide post image. Since the
// 2026-12-16 design review it is wide again (1.91:1, the link-preview shape) in the same poster style: shared on X,
// the link preview showed the square cut to a wide strip, losing the top and bottom of the card.
// Tester A/B: A = Wide / Story switch over one big preview, B = both previews side by side, tap one. Wide comes
// first and is the default (PM feedback 2026-12-16: only it has the X and Telegram buttons).
// The buttons follow the format: Story = the image buttons, Wide = X, Telegram, the link and the image.
import cx from "classnames";
import { toBlob } from "html-to-image";
import { QRCodeSVG } from "qrcode.react";
import { forwardRef, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { getReferralCodeLinkParam } from "domain/referrals/utils/referralCode";
import { helperToast } from "lib/helperToast";
import { useBreakpoints } from "lib/useBreakpoints";

import { ColorfulBanner } from "components/ColorfulBanner/ColorfulBanner";
import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";

import CheckIcon from "img/ic_check.svg?react";
import CopyStrokeIcon from "img/ic_copy_stroke.svg?react";
import InfoIcon from "img/ic_info.svg?react";
import ShareArrowOutlineIcon from "img/ic_share_arrow_outline.svg?react";
import XIcon from "img/ic_x.svg?react";

import GmxLogoColor from "img/logo_GMX.svg?react";
import CloseIcon from "./assets/ic_close.svg?react";
import DownloadIcon from "./assets/ic_download.svg?react";
import TelegramIcon from "./assets/ic_telegram.svg?react";
import { shot } from "./capture";
import {
  ClosingContent,
  getDareVerb,
  GuessScore,
  HeatmapContent,
  RankContent,
  RevealContent,
  ScoreContent,
  ShowContent,
  WishThanksContent,
} from "./contents";
import { EXAMPLE_REFERRAL_CODE, EXAMPLE_USED_REFERRAL_CODE, PostFacts, StoryCard } from "./data";
import { cardToMyForm, MyFormContext } from "./myForm";
import { FitBox, Spinner, ValueBoostContext, WideShareContext } from "./parts";
import { ReferralCodeBox } from "./ReferralCodeBox";
import { ReferralCase, ShareFormat, useWrappedState } from "./store";
import { paintCentreShade } from "./StoryBackground";
import { CardBg, renderStill } from "./storyBg";

// Story: drawn at 360×640, saved at 3× = 1080 × 1920. Wide: drawn at 800×420, saved at 1.5× = 1200 × 630.
const SIZE: Record<ShareFormat, { width: number; height: number; pixelRatio: number }> = {
  story: { width: 360, height: 640, pixelRatio: 3 },
  wide: { width: 800, height: 420, pixelRatio: 1.5 },
};

const FORMAT_LABEL: Record<ShareFormat, string> = { story: "Story", wide: "Wide" };

// A: the preview box keeps one height for both formats, so the switch never jumps
const PREVIEW_HEIGHT = 300;

export function cardHasUsd(card: StoryCard) {
  if (card.kind === "show") return Boolean(card.usd);
  if (card.kind === "guess") return Boolean(card.reveal.usd);
  if (card.kind === "closing") return card.stats.some((s) => s.usd);
  return false;
}

type ShareContentProps = {
  card: StoryCard;
  hideUsd: boolean;
  wishText?: string;
  score?: GuessScore;
};

// 2026-12-16 PM feedback 6.9: the share image speaks as the sharer ("62% of my trades were at night")
function ShareContent({ card, ...props }: ShareContentProps) {
  const myCard = useMemo(() => cardToMyForm(card), [card]);
  return (
    <MyFormContext.Provider value={true}>
      <ShareContentBody card={myCard} {...props} />
    </MyFormContext.Provider>
  );
}

function ShareContentBody({ card, hideUsd, wishText, score }: ShareContentProps) {
  switch (card.kind) {
    case "show":
      return <ShowContent card={card} hideUsd={hideUsd} />;
    case "guess":
      // the playful share headline in place of the card's name (design review, 2026-12-10)
      return <RevealContent tag={card.tag} reveal={card.reveal} result={card.reveal.shareLead} hideUsd={hideUsd} />;
    case "heatmap":
      return <HeatmapContent card={card} />;
    case "rank":
      return <RankContent card={card} />;
    case "wish":
      return wishText ? <WishThanksContent text={wishText} /> : null;
    case "closing":
      return <ClosingContent card={card} hideUsd={hideUsd} score={score} />;
    case "score":
      return score ? <ScoreContent score={score} /> : null;
  }
}

// A still frame of the card's background (first frame of its loop), sharp enough for the saved image
function useStillUrl(bg: CardBg, width: number, height: number) {
  const { settings } = useWrappedState();
  const { centreShade } = settings;
  return useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx?.putImageData(renderStill(bg, width, height), 0, 0);
    if (ctx) paintCentreShade(ctx, width, height, centreShade);
    return canvas.toDataURL("image/png");
  }, [bg, width, height, centreShade]);
}

// score: the guess score shown with the dare (closing card in option A, score card in option B)
export type ImageProps = {
  card: StoryCard;
  bg: CardBg;
  hideUsd: boolean;
  wishText?: string;
  referral: Referral;
  score?: GuessScore;
};

// 2026-12-15 PM feedback 5 point 4 + design review "A · Like the position share": whose code the share carries, same
// order as the live position share (useShareReferralCodeState): the trader's own code, else the code they joined with,
// else none (the link just opens Wrapped and the image shows no code)
type Referral = { code?: string };

function getReferral(referralCase: ReferralCase, createdCode: string | null): Referral {
  if (createdCode) return { code: createdCode };
  if (referralCase === "own") return { code: EXAMPLE_REFERRAL_CODE };
  if (referralCase === "used") return { code: EXAMPLE_USED_REFERRAL_CODE };
  return {};
}

// 2026-12-15 PM feedback 5 + design review "Poster" (Figma "Share cards · Poster"): the card's own picture, the
// brand row top-left on every card, the card's content fitted in the middle, a big QR with the sharer's referral link
// and the code. No data note on the image.
function referralLink(
  code?: string,
  score?: GuessScore,
  shared?: { cardId: string; isUsdShown: boolean; typeName?: string }
) {
  const params = new URLSearchParams();
  // 2026-12-16 PM feedback 6.6 + design review "A · Picture on top": the link opens on the card that was shared.
  // Dev note: in the app the share saves its image under a short id (/wrapped/s/<id>); that page's link preview
  // (og:image) is the same picture and the page shows it on top
  if (shared) params.set("card", shared.cardId);
  if (shared?.isUsdShown) params.set("usd", "1");
  // 2026-12-16 PM feedback 6.7: the page names who shared it ("A Night Owl knew themselves 3 of 5")
  if (shared?.typeName) params.set("type", shared.typeName);
  if (code) params.set("ref", getReferralCodeLinkParam(code));
  // the link carries the score, so the friend's page can say "They knew themselves 3 of 5"
  if (score) params.set("score", `${score.known}-${score.total}`);
  const query = params.toString();
  return `${window.location.origin}/wrapped${query ? `?${query}` : ""}`;
}

// Figma "QR · referral link": a white tile, the code inset by 8% of the tile
function ReferralQr({ code, size }: { code?: string; size: number }) {
  const inset = Math.round(size * 0.08);
  return (
    <div
      className="shrink-0 bg-white"
      style={{ width: size, height: size, padding: inset, borderRadius: Math.round(size * 0.107) }}
    >
      <QRCodeSVG size={size - 2 * inset} value={referralLink(code)} level="M" className="block" />
    </div>
  );
}

// ---------- Code panel ----------
// 2026-12-16 design review (Figma "Code panel · Wide" 809:1969 / "Code panel · Story" 814:2121, from the designer's
// example cards): the brand, the QR and the code leave the corners and sit together in one navy glass panel, on the
// right of the wide image and along the bottom of the story image. No brand row at the top any more: the card's
// content gets the space.
type Rect = { left: number; top: number; width: number; height: number };

// The glass: the picture behind it blurred, a navy fill at 80% and a blue hairline that fades out downwards. The blur
// is a blurred copy of the picture (not backdrop-filter), so the saved image keeps it.
const GLASS_BLEED = 24;
function GlassPanel({
  bgSrc,
  image,
  rect,
  className,
  children,
}: {
  bgSrc: string;
  image: { width: number; height: number };
  rect: Rect;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="absolute overflow-hidden rounded-16" style={rect}>
      <img
        src={bgSrc}
        alt=""
        className="absolute max-w-none"
        style={{
          left: -rect.left - GLASS_BLEED,
          top: -rect.top - GLASS_BLEED,
          width: image.width + 2 * GLASS_BLEED,
          height: image.height + 2 * GLASS_BLEED,
          filter: "blur(20px)",
        }}
      />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(14,20,64,0.8),rgba(6,9,32,0.8))]" />
      <div className={cx("relative size-full", className)}>{children}</div>
      {/* the hairline: its own layer, faded downwards with a mask */}
      <div className="pointer-events-none absolute inset-0 rounded-16 border border-solid border-[#3B62F6]/[0.55] [mask-image:linear-gradient(180deg,#000,transparent)]" />
    </div>
  );
}

function PanelBrand({ format }: { format: ShareFormat }) {
  const isWide = format === "wide";
  return (
    <div className={cx("flex flex-col", isWide ? "items-center gap-8" : "items-start gap-6")}>
      <GmxLogoColor className={cx("w-auto text-white", isWide ? "h-[31px]" : "h-[21px]")} />
      <p
        className={cx(
          "font-medium uppercase tracking-[0.08em] text-[#EEF0FF]/[0.72]",
          isWide ? "text-[13px] leading-[17px]" : "text-[10px] leading-[14px]"
        )}
      >
        Wrapped 2026
      </p>
    </div>
  );
}

// The caption says what the code gives the friend, for the trader's own code and the one they joined with alike; with
// no code the panel says where the QR goes, so it isn't left unexplained (design call)
function PanelCode({ referral, isCentred }: { referral: Referral; isCentred?: boolean }) {
  return (
    <div className={cx("flex max-w-full flex-col gap-4", isCentred ? "items-center text-center" : "items-start")}>
      {referral.code ? (
        <>
          <p className="text-[10px] font-medium uppercase leading-[13px] tracking-[0.06em] text-[#A0A3C4]">
            Lower fees with code
          </p>
          <p className="max-w-full break-all text-[20px] font-medium leading-[26px] text-[#EEF0FF]">{referral.code}</p>
        </>
      ) : (
        <p className="text-[14px] font-medium leading-[18px] text-[#EEF0FF]">See your own Wrapped</p>
      )}
    </div>
  );
}

// The tall story image: the content centred in the space above the code panel (Figma: 38 px higher than with the
// old brand row and QR row), the panel 14 px from the edges
export const ShareImage = forwardRef<HTMLDivElement, ImageProps>(function ShareImage(
  { card, bg, hideUsd, wishText, referral, score },
  ref
) {
  const bgSrc = useStillUrl(bg, 720, 1280);
  return (
    <div
      ref={ref}
      className="wrapped-root relative overflow-hidden bg-[#1f35c9] [container-type:size]"
      style={{ width: SIZE.story.width, height: SIZE.story.height }}
    >
      <img src={bgSrc} alt="" className="absolute inset-0 size-full object-cover" />
      <FitBox className="absolute inset-x-24 top-24 h-[420px]">
        <ShareContent card={card} hideUsd={hideUsd} wishText={wishText} score={score} />
      </FitBox>
      <GlassPanel
        bgSrc={bgSrc}
        image={SIZE.story}
        rect={{ left: 14, top: 494, width: 332, height: 132 }}
        className="flex items-center justify-between gap-16 p-16"
      >
        <div className="flex min-w-0 flex-col gap-16">
          <PanelBrand format="story" />
          <PanelCode referral={referral} />
        </div>
        <ReferralQr code={referral.code} size={100} />
      </GlassPanel>
    </div>
  );
});

// 2026-12-16 design review (Figma "Share cards · Poster", the designer's example cards): on the wide image the
// text-led cards line up on the left at 40 px, the picture-led cards sit centred in the space left of the panel and
// a little larger, Long vs short and the heatmap take their own wide shape (WideShareContext)
const WIDE_START_CARDS = ["volume", "days", "streak", "win-rate", "funding", "toolkit", "referral", "age", "big-win"];

function getWideFit(card: StoryCard) {
  if (card.kind === "heatmap") return { box: "left-40 top-[60px] h-[300px] w-[518px]", maxScale: 1, isStart: true };
  if (card.kind === "guess" && card.reveal.icon) {
    return { box: "left-40 top-[62px] h-[296px] w-[466px]", maxScale: 4 / 3, isStart: true };
  }
  if (WIDE_START_CARDS.includes(card.id)) {
    return { box: "wrapped-share-start left-40 top-40 h-[340px] w-[500px]", maxScale: 4 / 3, isStart: true };
  }
  return { box: "left-30 top-[46px] h-[328px] w-[500px]", maxScale: 1.5, isStart: false };
}

// The wide image, 1200 × 630, the shape link previews show whole: the content on the left, the code panel on the
// right over a band that blurs the picture more and more towards the edge (Figma: progressive blur 0 → 16 px and a
// dark wash). X lays the site's title over the preview's bottom-left corner, so nothing important sits there.
export const WideShareImage = forwardRef<HTMLDivElement, ImageProps>(function WideShareImage(
  { card, bg, hideUsd, wishText, referral, score },
  ref
) {
  const bgSrc = useStillUrl(bg, 1200, 630);
  const fit = getWideFit(card);
  return (
    <div
      ref={ref}
      // its own size box, like the story image: the card's spacing reads this image's height on every screen
      className="wrapped-root relative overflow-hidden bg-[#1f35c9] [container-type:size]"
      style={{ width: SIZE.wide.width, height: SIZE.wide.height }}
    >
      <img src={bgSrc} alt="" className="absolute inset-0 size-full object-cover" />
      <WideShareContext.Provider value={true}>
        <ValueBoostContext.Provider value={1.25}>
          <FitBox className={cx("absolute", fit.box)} maxScale={fit.maxScale} align={fit.isStart ? "start" : "center"}>
            <ShareContent card={card} hideUsd={hideUsd} wishText={wishText} score={score} />
          </FitBox>
        </ValueBoostContext.Provider>
      </WideShareContext.Provider>
      <div className="absolute inset-y-0 left-[540px] w-[260px] overflow-hidden">
        <div className="absolute inset-0 [mask-image:linear-gradient(90deg,transparent,#000)]">
          <img
            src={bgSrc}
            alt=""
            className="absolute max-w-none"
            style={{
              left: -540 - GLASS_BLEED,
              top: -GLASS_BLEED,
              width: SIZE.wide.width + 2 * GLASS_BLEED,
              height: SIZE.wide.height + 2 * GLASS_BLEED,
              filter: "blur(16px)",
            }}
          />
        </div>
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(4,5,13,0),rgba(4,5,13,0.45))]" />
      </div>
      <GlassPanel
        bgSrc={bgSrc}
        image={SIZE.wide}
        rect={{ left: 580, top: 20, width: 200, height: 380 }}
        className="flex flex-col items-center justify-center gap-32 px-20 py-24"
      >
        <PanelBrand format="wide" />
        <div className="flex max-w-full flex-col items-center gap-16">
          <ReferralQr code={referral.code} size={120} />
          <PanelCode referral={referral} isCentred />
        </div>
      </GlassPanel>
    </div>
  );
});

function getPostText(facts: PostFacts = {}, score?: GuessScore) {
  const { typeName, volumeTop } = facts;
  const who = [
    typeName && (volumeTop ? `Certified ${typeName}.` : `Certified ${typeName} on GMX.`),
    volumeTop && `Top ${volumeTop}% by volume on GMX.`,
  ]
    .filter(Boolean)
    .join(" ");
  const end = score
    ? `I knew myself ${score.known} of ${score.total}. Can you ${getDareVerb(score)} that?`
    : "See your own GMX Wrapped 2026:";
  return who ? `${who} ${end}` : end;
}

// 2026-12-16 PM feedback 6.2: "Skip creating a referral code? Earn rewards by sharing your referral code" was
// confusing; now it says what skipping costs. 5% = the trader rebate of a new code (tier 1), same as "Create your code".
// Dev note: the live SkipReferralCodeBanner (position + performance share) could take the same text.
function SkipCodeNote({ onClose }: { onClose: () => void }) {
  return (
    <ColorfulBanner color="blue" icon={InfoIcon} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <span className="font-medium text-blue-300">Share without a code?</span>
        <span className="text-blue-100">Friends who join through you won't earn you 5% back.</span>
      </div>
    </ColorfulBanner>
  );
}

// ---------- Share window parts ----------
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

// Shows a share image at a given width (the saved image keeps its full size)
function Scaled({ format, width, children }: { format: ShareFormat; width: number; children: ReactNode }) {
  const scale = width / SIZE[format].width;
  return (
    <div
      data-wrapped-preview={format}
      className="relative shrink-0 overflow-hidden rounded-8"
      style={{ width, height: SIZE[format].height * scale }}
    >
      <div className="origin-top-left" style={{ transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}

function FormatIcon({ format }: { format: ShareFormat }) {
  return (
    <span
      aria-hidden
      className={cx(
        "border-current inline-block shrink-0 rounded-[2px] border-[1.5px]",
        format === "story" ? "h-[14px] w-[9px]" : "h-[9px] w-[16px]"
      )}
    />
  );
}

// A: Wide / Story switch (wide first, PM feedback 2026-12-16)
function FormatSwitch({ value, onChange }: { value: ShareFormat; onChange: (format: ShareFormat) => void }) {
  return (
    <div role="tablist" aria-label="Image format" className="flex rounded-full bg-white/10 p-4">
      {(["wide", "story"] as const).map((format) => (
        <button
          key={format}
          type="button"
          role="tab"
          aria-selected={value === format}
          data-wrapped-interactive
          onClick={() => onChange(format)}
          className={cx(
            "flex flex-1 items-center justify-center gap-8 rounded-full py-8 text-[14px] font-medium leading-[18px]",
            value === format ? "bg-[#FAFAFA] text-[#12141B]" : "text-white/70 hover:text-white"
          )}
        >
          <FormatIcon format={format} />
          {FORMAT_LABEL[format]}
        </button>
      ))}
    </div>
  );
}

// B: one of the two previews, tap to choose it
function PreviewTile({
  format,
  isSelected,
  onSelect,
  children,
}: {
  format: ShareFormat;
  isSelected: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-wrapped-interactive
      aria-pressed={isSelected}
      onClick={onSelect}
      className="group flex flex-col items-center gap-8"
    >
      <span
        className={cx(
          "relative block rounded-[11px] p-[3px]",
          isSelected ? "ring-2 ring-[#FAFAFA]" : "ring-1 ring-white/15 group-hover:ring-white/40"
        )}
      >
        {children}
        {isSelected && (
          <span className="absolute -right-8 -top-8 flex size-22 items-center justify-center rounded-full bg-[#FAFAFA] text-[#12141B]">
            <CheckIcon className="size-12" />
          </span>
        )}
      </span>
      <span
        className={cx(
          "flex items-center gap-6 text-[13px] font-medium leading-[16px]",
          isSelected ? "text-[#FAFAFA]" : "text-white/60"
        )}
      >
        <FormatIcon format={format} />
        {FORMAT_LABEL[format]}
      </span>
    </button>
  );
}

function GeneratingBadge() {
  return (
    <div className="absolute left-1/2 top-0 z-10 flex -translate-x-1/2 items-center gap-6 whitespace-nowrap rounded-b-8 bg-[#22243a] px-8 py-6 text-[12px] font-medium">
      <Spinner className="size-12 border" />
      Generating shareable image...
    </div>
  );
}

type Action = { key: string; icon: ReactNode; label: string; onClick: () => void };

function ShareAction({ icon, label, onClick, disabled }: Omit<Action, "key"> & { disabled?: boolean }) {
  return (
    <button
      type="button"
      data-wrapped-interactive
      onClick={onClick}
      disabled={disabled}
      className="group flex w-[80px] shrink-0 flex-col items-center gap-8 text-[13px] font-medium leading-[16px] text-white/85 disabled:opacity-50"
    >
      <span className="flex size-52 items-center justify-center rounded-full bg-white/10 text-[#FAFAFA] group-hover:bg-white/20 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-white">
        {icon}
      </span>
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ShareMenu({
  card,
  bg,
  wishText,
  score,
  suggestedCode,
  postFacts,
  onClose,
}: {
  card: StoryCard;
  bg: CardBg;
  wishText?: string;
  score?: GuessScore;
  // a code made from the trader's type, filled into "Create your code"
  suggestedCode?: string;
  // who the trader is, for the X / Telegram post
  postFacts?: PostFacts;
  onClose: () => void;
}) {
  const { isMobile } = useBreakpoints();
  const { settings, createdReferralCode } = useWrappedState();
  const isSwitch = settings.shareChooser === "tabs";
  const referral = getReferral(settings.referral, createdReferralCode);
  // 2026-12-16 PM feedback: the story image has no X or Telegram buttons, so the wide image comes first and is chosen
  // by default on every screen (phones started on the story before)
  const [format, setFormat] = useState<ShareFormat>(shot?.format ?? "wide");
  // 2026-12-16 PM feedback 6.4 + design review "A · Hidden at first": $ amounts start hidden ($••••) on both images, so
  // pseudonymous traders and whales don't drop out here; one tap on the switch shows them (was on by default, 2026-12-14)
  const [showUsd, setShowUsd] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const storyRef = useRef<HTMLDivElement>(null);
  const wideRef = useRef<HTMLDivElement>(null);
  const [areaRef, areaWidth] = useWidth<HTMLDivElement>();
  const hasUsd = cardHasUsd(card);
  // fix 5 decision 3: the card that carries the guess score turns the share into a dare
  const dareScore =
    score && ((card.kind === "closing" && settings.dare === "closing") || card.kind === "score") ? score : undefined;
  const imageProps: ImageProps = {
    card,
    bg,
    hideUsd: hasUsd && !showUsd,
    wishText,
    referral,
    score: dareScore,
  };
  // the X / Telegram / copied link: the trader's code (if any) and the dare score
  const link = referralLink(referral.code, dareScore, {
    cardId: card.id,
    isUsdShown: hasUsd && showUsd,
    typeName: postFacts?.typeName,
  });
  // like the position share: with no code, the first tap on any share button asks once ("Skip creating a referral
  // code?") and the next tap shares; closing that note stops the ask (the app remembers it in local storage)
  const hasNoCode = !referral.code;
  const [isAskShown, setIsAskShown] = useState(false);
  const [isAskClosed, setIsAskClosed] = useState(false);
  // on short phones the note pushes the buttons below the edge: bring them back into view
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sheet = sheetRef.current;
    if (isAskShown && sheet) sheet.scrollTo({ top: sheet.scrollHeight, behavior: "smooth" });
  }, [isAskShown]);
  const askFirst = (action: () => void) => () => {
    if (hasNoCode && !isAskShown && !isAskClosed) {
      setIsAskShown(true);
      return;
    }
    action();
  };
  // 2026-12-16 PM feedback 6.5: the post comes written, e.g. "Certified Night Owl. Top 2% by volume on GMX. I knew
  // myself 3 of 5. Can you beat that?" + the link (X and Telegram add it at the end)
  const text = getPostText(postFacts, dareScore);

  const renderFile = useCallback(async () => {
    const node = (format === "story" ? storyRef : wideRef).current;
    if (!node) throw new Error("no image");
    const blob = await toBlob(node, { pixelRatio: SIZE[format].pixelRatio, cacheBust: true });
    if (!blob) throw new Error("no image");
    return new File([blob], `gmx-wrapped-2026-${format}.png`, { type: "image/png" });
  }, [format]);

  // iPhone Safari lets share() and clipboard.write() run only right after the tap, so the image is made ahead of it
  const readyKey = `${format}-${showUsd}-${referral.code ?? ""}`;
  const [ready, setReady] = useState<{ key: string; file: File }>();
  useEffect(() => {
    let isActive = true;
    const timer = window.setTimeout(() => {
      renderFile()
        .then((file) => isActive && setReady({ key: readyKey, file }))
        .catch(() => undefined);
    }, 400);
    return () => {
      isActive = false;
      window.clearTimeout(timer);
    };
  }, [readyKey, renderFile]);
  const readyFile = ready?.key === readyKey ? ready.file : undefined;

  const withImage = useCallback(
    async (use: (file: File) => Promise<void>) => {
      setIsGenerating(true);
      try {
        // a ready image is used at once, still inside the tap
        await use(readyFile ?? (await renderFile()));
      } catch (e) {
        if ((e as Error)?.name !== "AbortError") {
          helperToast.error("Image generation failed. Refresh and try again.");
        }
      } finally {
        setIsGenerating(false);
      }
    },
    [readyFile, renderFile]
  );

  const saveImage = () => withImage(async (file) => download(file));
  const shareImage = () =>
    withImage(async (file) => {
      if (!navigator.canShare?.({ files: [file] })) {
        download(file);
        return;
      }
      try {
        await navigator.share({ files: [file], title: text, text: `${text} ${link}` });
      } catch (e) {
        // the browser refused the share (too long after the tap): save the image instead
        if ((e as Error)?.name === "NotAllowedError") download(file);
        else throw e;
      }
    });
  const copyImage = async () => {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      saveImage();
      return;
    }
    setIsGenerating(true);
    try {
      // a promise inside the clipboard item keeps Safari's "right after the tap" rule while the image is made
      const image: Promise<Blob> = readyFile ? Promise.resolve(readyFile) : renderFile();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      helperToast.success("Image copied");
    } catch {
      helperToast.error("Couldn't copy the image. Use Save image instead.");
    } finally {
      setIsGenerating(false);
    }
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      helperToast.success("Link copied");
    } catch {
      helperToast.error("Couldn't copy the link");
    }
  };
  const shareOnX = () =>
    window.open(
      `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`,
      "_blank",
      "noopener,noreferrer"
    );
  const shareOnTelegram = () =>
    window.open(
      `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );

  const imageAction: Action = isMobile
    ? { key: "share", icon: <ShareArrowOutlineIcon className="size-20" />, label: "Share", onClick: shareImage }
    : { key: "copy", icon: <CopyStrokeIcon className="size-20" />, label: "Copy image", onClick: copyImage };
  const actions: Action[] =
    format === "story"
      ? [
          imageAction,
          { key: "save", icon: <DownloadIcon className="size-20" />, label: "Save image", onClick: saveImage },
        ]
      : [
          { key: "x", icon: <XIcon className="size-20" />, label: "X", onClick: shareOnX },
          { key: "telegram", icon: <TelegramIcon className="size-20" />, label: "Telegram", onClick: shareOnTelegram },
          { key: "link", icon: <CopyStrokeIcon className="size-20" />, label: "Copy link", onClick: copyLink },
          imageAction,
        ];

  const storyImage = <ShareImage ref={storyRef} {...imageProps} />;
  const wideImage = <WideShareImage ref={wideRef} {...imageProps} />;

  let previews: ReactNode = null;
  if (areaWidth > 0 && isSwitch) {
    previews = (
      <div className="relative flex items-center justify-center" style={{ height: PREVIEW_HEIGHT }}>
        {format === "story" ? (
          <Scaled format="story" width={(PREVIEW_HEIGHT * SIZE.story.width) / SIZE.story.height}>
            {storyImage}
          </Scaled>
        ) : (
          <Scaled format="wide" width={Math.min(areaWidth, (PREVIEW_HEIGHT * SIZE.wide.width) / SIZE.wide.height)}>
            {wideImage}
          </Scaled>
        )}
        {isGenerating && <GeneratingBadge />}
      </div>
    );
  } else if (areaWidth > 0) {
    // tiles add 3px around each preview; 12px between them; both previews the same height
    const storyRatio = SIZE.story.height / SIZE.story.width;
    const wideRatio = SIZE.wide.width / SIZE.wide.height;
    const storyWidth = Math.floor((areaWidth - 24) / (1 + storyRatio * wideRatio));
    const wideWidth = Math.floor(storyWidth * storyRatio * wideRatio);
    previews = (
      <div className="relative flex items-end justify-between">
        <PreviewTile format="wide" isSelected={format === "wide"} onSelect={() => setFormat("wide")}>
          <Scaled format="wide" width={wideWidth}>
            {wideImage}
          </Scaled>
        </PreviewTile>
        <PreviewTile format="story" isSelected={format === "story"} onSelect={() => setFormat("story")}>
          <Scaled format="story" width={storyWidth}>
            {storyImage}
          </Scaled>
        </PreviewTile>
        {isGenerating && <GeneratingBadge />}
      </div>
    );
  }

  return (
    <div className="absolute inset-0 z-40" data-wrapped-interactive>
      <div className="wrapped-fade absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        ref={sheetRef}
        role="dialog"
        aria-label="Share"
        className="wrapped-sheet absolute inset-x-0 bottom-0 flex max-h-full flex-col gap-16 overflow-y-auto rounded-t-16 bg-[#121421] px-16 pb-[max(20px,env(safe-area-inset-bottom))] pt-12 text-[#FAFAFA] shadow-[0_-8px_40px_rgba(0,0,0,0.4)]"
      >
        <div className="flex items-center justify-between">
          <p className="text-[20px] font-medium leading-[24px]">Share</p>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-40 items-center justify-center rounded-full hover:bg-white/10"
          >
            <CloseIcon className="size-24" />
          </button>
        </div>

        {isSwitch && <FormatSwitch value={format} onChange={setFormat} />}

        {/* 2026-12-15 PM feedback 5: no captions under the preview (size / "your shared link shows this image") */}
        <div ref={areaRef} className="w-full">
          {previews}
        </div>

        {/* like the position share: no code yet → offer to make one, right under the image */}
        {hasNoCode && <ReferralCodeBox suggestedCode={suggestedCode} />}

        {hasUsd && (
          <div className="flex flex-col gap-2 rounded-12 bg-white/[0.06] px-12 py-10" data-wrapped-interactive>
            <ToggleSwitch isChecked={showUsd} setIsChecked={setShowUsd} textClassName="text-[14px] font-medium">
              Show $ amounts
            </ToggleSwitch>
            <p className="text-[12px] leading-[16px] text-white/60">
              {showUsd ? "$ amounts are on the image" : "Off: $ amounts show as $••••"}
            </p>
          </div>
        )}

        {hasNoCode && isAskShown && !isAskClosed && <SkipCodeNote onClose={() => setIsAskClosed(true)} />}

        <div className="flex justify-center gap-8">
          {actions.map((action) => (
            <ShareAction
              key={action.key}
              icon={action.icon}
              label={action.label}
              onClick={askFirst(action.onClick)}
              disabled={isGenerating}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
