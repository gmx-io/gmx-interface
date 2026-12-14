// Wrapped prototype (design review only): the share window.
// Fix 5 (PM feedback 1, point 4): every card shares as a tall story image (9:16) or a wide post image (today's GMX
// share card shape). Tester A/B: A = Story / Post switch over one big preview, B = both previews side by side, tap one.
// The buttons follow the format: an X or Telegram post shows the link preview, which is always the wide image.
import cx from "classnames";
import { toBlob } from "html-to-image";
import { QRCodeSVG } from "qrcode.react";
import { forwardRef, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMedia } from "react-use";

import { helperToast } from "lib/helperToast";
import { useBreakpoints } from "lib/useBreakpoints";

import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";

import CheckIcon from "img/ic_check.svg?react";
import CopyStrokeIcon from "img/ic_copy_stroke.svg?react";
import ShareArrowOutlineIcon from "img/ic_share_arrow_outline.svg?react";
import XIcon from "img/ic_x.svg?react";

import GmxLogo from "./assets/gmx_logo.svg?react";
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
import { DATA_NOTE, EXAMPLE_REFERRAL_CODE, StoryCard } from "./data";
import { NoteText, Spinner, WideContext } from "./parts";
import { ShareFormat, useWrappedState } from "./store";
import { paintCentreShade } from "./StoryBackground";
import { CardBg, renderStill } from "./storyBg";

// Story: drawn at 360×640, saved at 3× = 1080 × 1920. Post: drawn at 736×384 (the 460 × 240 share card shape),
// saved at 1.25× = 920 × 480.
const SIZE: Record<ShareFormat, { width: number; height: number; pixelRatio: number }> = {
  story: { width: 360, height: 640, pixelRatio: 3 },
  post: { width: 736, height: 384, pixelRatio: 1.25 },
};

const FORMAT_LABEL: Record<ShareFormat, string> = { story: "Story", post: "Post" };
const FORMAT_HINT: Record<ShareFormat, string> = {
  story: "For stories · 1080 × 1920",
  post: "For posts · your shared link shows this image",
};

// A: the preview box keeps one height for both formats, so the switch never jumps
const PREVIEW_HEIGHT = 300;

export function cardHasUsd(card: StoryCard) {
  if (card.kind === "show") return Boolean(card.usd);
  if (card.kind === "guess") return Boolean(card.reveal.usd);
  if (card.kind === "closing") return card.stats.some((s) => s.usd);
  return false;
}

function ShareContent({
  card,
  hideUsd,
  wishText,
  score,
}: {
  card: StoryCard;
  hideUsd: boolean;
  wishText?: string;
  score?: GuessScore;
}) {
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
type ImageProps = {
  card: StoryCard;
  bg: CardBg;
  hideUsd: boolean;
  wishText?: string;
  referralCode: string;
  score?: GuessScore;
};

function ReferralCode({ code }: { code: string }) {
  return (
    <div className="flex shrink-0 flex-col gap-4">
      <p className="text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-white/70">Referral code</p>
      <p className="text-[16px] font-medium leading-[20px] text-[#FAFAFA]">{code}</p>
    </div>
  );
}

function ReferralQr({ code }: { code: string }) {
  return (
    <QRCodeSVG size={44} value={`${window.location.origin}/?ref=${code}`} className="shrink-0 rounded-4 bg-white p-4" />
  );
}

// The tall story image
export const ShareImage = forwardRef<HTMLDivElement, ImageProps>(function ShareImage(
  { card, bg, hideUsd, wishText, referralCode, score },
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
      <div className="absolute inset-0 flex flex-col px-20 pb-16 pt-20">
        <div className="flex items-center gap-8">
          <GmxLogo className="h-[15px] w-[56px]" />
          <span className="text-[13px] font-medium leading-[16px] text-white/85">Wrapped 2026</span>
        </div>
        {/* 2026-12-14 design review: "the content part should be centred here": centred between the logo row and the
            referral row (was pushed down onto the referral row) */}
        <div className="flex min-h-0 flex-1 flex-col justify-center py-24">
          <ShareContent card={card} hideUsd={hideUsd} wishText={wishText} score={score} />
        </div>
        <div className="flex items-end justify-between gap-12">
          <ReferralCode code={referralCode} />
          <ReferralQr code={referralCode} />
        </div>
        <p className="mt-12 text-[10px] leading-[14px] text-white/70">
          <NoteText text={DATA_NOTE} />
        </p>
      </div>
    </div>
  );
});

// The wide post image: the same parts, with the text on the left and the card's picture on the right
export const WideShareImage = forwardRef<HTMLDivElement, ImageProps>(function WideShareImage(
  { card, bg, hideUsd, wishText, referralCode, score },
  ref
) {
  const bgSrc = useStillUrl(bg, 920, 480);
  return (
    <div
      ref={ref}
      className="wrapped-root relative overflow-hidden bg-[#1f35c9]"
      style={{ width: SIZE.post.width, height: SIZE.post.height }}
    >
      <img src={bgSrc} alt="" className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-0 flex flex-col px-32 pb-20 pt-24">
        <div className="flex items-center gap-10">
          <GmxLogo className="h-[20px] w-[75px]" />
          <span className="text-[17px] font-medium leading-[20px] text-white/85">Wrapped 2026</span>
        </div>
        <div className="flex min-h-0 flex-1 items-center py-12">
          <WideContext.Provider value>
            <ShareContent card={card} hideUsd={hideUsd} wishText={wishText} score={score} />
          </WideContext.Provider>
        </div>
        <div className="flex items-end gap-16">
          <ReferralCode code={referralCode} />
          <p className="min-w-0 flex-1 pb-2 text-right text-[11px] leading-[14px] text-white/70">
            <NoteText text={DATA_NOTE} />
          </p>
          <ReferralQr code={referralCode} />
        </div>
      </div>
    </div>
  );
});

// ---------- Share window parts ----------
function useWidth<T extends HTMLElement>() {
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

// A: Story / Post switch
function FormatSwitch({ value, onChange }: { value: ShareFormat; onChange: (format: ShareFormat) => void }) {
  return (
    <div role="tablist" aria-label="Image format" className="flex rounded-full bg-white/10 p-4">
      {(["story", "post"] as const).map((format) => (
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
  onClose,
}: {
  card: StoryCard;
  bg: CardBg;
  wishText?: string;
  score?: GuessScore;
  onClose: () => void;
}) {
  const { isMobile } = useBreakpoints();
  const isPhone = useMedia("(max-width: 767px)");
  const { settings } = useWrappedState();
  const isSwitch = settings.shareChooser === "tabs";
  // phones start on the story image, computers on the post image
  const [format, setFormat] = useState<ShareFormat>(shot?.format ?? (isPhone ? "story" : "post"));
  // 2026-12-14 design review: "make this toggle on by default", $ amounts are on the image unless turned off
  const [showUsd, setShowUsd] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const storyRef = useRef<HTMLDivElement>(null);
  const postRef = useRef<HTMLDivElement>(null);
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
    referralCode: EXAMPLE_REFERRAL_CODE,
    score: dareScore,
  };
  // the link carries the score, so the friend's page can say "They knew themselves 3 of 5"
  const link = `${window.location.origin}/wrapped?ref=${EXAMPLE_REFERRAL_CODE}${
    dareScore ? `&score=${dareScore.known}-${dareScore.total}` : ""
  }`;
  const text = dareScore
    ? `I knew myself ${dareScore.known} of ${dareScore.total} on GMX Wrapped 2026. Can you ${getDareVerb(dareScore)} that?`
    : "My GMX Wrapped 2026";

  const renderFile = useCallback(async () => {
    const node = (format === "story" ? storyRef : postRef).current;
    if (!node) throw new Error("no image");
    const blob = await toBlob(node, { pixelRatio: SIZE[format].pixelRatio, cacheBust: true });
    if (!blob) throw new Error("no image");
    return new File([blob], `gmx-wrapped-2026-${format}.png`, { type: "image/png" });
  }, [format]);

  // iPhone Safari lets share() and clipboard.write() run only right after the tap, so the image is made ahead of it
  const readyKey = `${format}-${showUsd}`;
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
        await navigator.share({ files: [file], title: text });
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
  const postImage = <WideShareImage ref={postRef} {...imageProps} />;

  let previews: ReactNode = null;
  if (areaWidth > 0 && isSwitch) {
    previews = (
      <div className="relative flex items-center justify-center" style={{ height: PREVIEW_HEIGHT }}>
        {format === "story" ? (
          <Scaled format="story" width={(PREVIEW_HEIGHT * SIZE.story.width) / SIZE.story.height}>
            {storyImage}
          </Scaled>
        ) : (
          <Scaled format="post" width={areaWidth}>
            {postImage}
          </Scaled>
        )}
        {isGenerating && <GeneratingBadge />}
      </div>
    );
  } else if (areaWidth > 0) {
    // tiles add 3px around each preview; 12px between them
    const storyWidth = Math.round(areaWidth * 0.28);
    const postWidth = areaWidth - storyWidth - 24;
    previews = (
      <div className="relative flex items-end justify-between">
        <PreviewTile format="story" isSelected={format === "story"} onSelect={() => setFormat("story")}>
          <Scaled format="story" width={storyWidth}>
            {storyImage}
          </Scaled>
        </PreviewTile>
        <PreviewTile format="post" isSelected={format === "post"} onSelect={() => setFormat("post")}>
          <Scaled format="post" width={postWidth}>
            {postImage}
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

        <div className="flex flex-col gap-10">
          <div ref={areaRef} className="w-full">
            {previews}
          </div>
          <p className="text-center text-[13px] leading-[18px] text-white/70">{FORMAT_HINT[format]}</p>
        </div>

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

        <div className="flex justify-center gap-8">
          {actions.map((action) => (
            <ShareAction
              key={action.key}
              icon={action.icon}
              label={action.label}
              onClick={action.onClick}
              disabled={isGenerating}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
