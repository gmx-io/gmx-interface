import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { QRCodeSVG } from "qrcode.react";
import { forwardRef, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { getReferralCodeLinkParam } from "domain/referrals/utils/referralCode";
import type { WrappedTraderType } from "domain/wrapped/types";
import { getWrappedShareLinkParams, getWrappedSharePost } from "domain/wrapped/wrappedShareLink";
import { WrappedSlideKind } from "domain/wrapped/wrappedStory";
import { useChainId } from "lib/chains";
import { downloadBlob, renderElementToBlob } from "lib/copyElementAsImage";
import { helperToast } from "lib/helperToast";
import { type ShareImageSize, WRAPPED_UTM_SOURCE } from "lib/shareImage";
import { useBreakpoints } from "lib/useBreakpoints";
import type { WrappedShareMethod } from "lib/userAnalytics/types";

import { ColorfulBanner } from "components/ColorfulBanner/ColorfulBanner";
import { CreateReferralCode } from "components/ShareModal/CreateReferralCode";
import { useShareCardActions } from "components/ShareModal/useShareCardActions";
import { useShareReferralCodeState } from "components/ShareModal/useShareReferralCodeState";
import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";

import CopyStrokeIcon from "img/ic_copy_stroke.svg?react";
import DownloadIcon from "img/ic_download2.svg?react";
import InfoIcon from "img/ic_info.svg?react";
import ShareArrowOutlineIcon from "img/ic_share_arrow_outline.svg?react";
import TelegramIcon from "img/ic_telegram.svg?react";
import XIcon from "img/ic_x.svg?react";
import GmxLogo from "img/logo_GMX.svg?react";
import CloseIcon from "img/wrapped/wrapped_ic_close.svg?react";

import { renderStill, type CardBg } from "./wrappedBackgroundRender";
import {
  WrappedAnswerContent,
  WrappedClosingContent,
  WrappedHeatmapContent,
  WrappedRankContent,
  WrappedWishThanksContent,
} from "./WrappedCardContents";
import type { WrappedGuessScore, WrappedStoryCard } from "./wrappedCards";
import { FitBox, Spinner, ValueBoostContext, WideShareContext } from "./WrappedParts";

type ShareFormat = "story" | "wide";

// Story: drawn at 360×640, saved as 1080×1920. Wide: drawn at 800×420, saved and uploaded as 1200×630, the 1.91:1
// shape X (summary_large_image) and Telegram show uncropped in a link preview
const SIZE: Record<ShareFormat, { width: number; height: number }> = {
  story: { width: 360, height: 640 },
  wide: { width: 800, height: 420 },
};
const IMAGE_SIZE: Record<ShareFormat, ShareImageSize> = {
  story: { canvasWidth: 1080, canvasHeight: 1920, pixelRatio: 1 },
  wide: { canvasWidth: 1200, canvasHeight: 630, pixelRatio: 1 },
};
// wide first: only it has the X and Telegram buttons
const FORMATS: ShareFormat[] = ["wide", "story"];
// the preview keeps one height for both formats, so the switch never jumps
const PREVIEW_HEIGHT = 300;
const PREVIEW_STYLE = { height: PREVIEW_HEIGHT };
// iPhone Safari lets share() and clipboard.write() run only right after the tap, so the image is made ahead of it
const PRERENDER_DELAY_MS = 400;

type ShareContentProps = {
  card: WrappedStoryCard;
  wishText?: string;
  score?: WrappedGuessScore;
};

function ShareContent({ card, wishText, score }: ShareContentProps) {
  switch (card.type) {
    case "show":
    case "guess":
      return <WrappedAnswerContent view={card.view} tag={card.tag} result={card.view.shareLead} isShare />;
    case "heatmap":
      return <WrappedHeatmapContent card={card} />;
    case "rank":
      return <WrappedRankContent card={card} />;
    case "wish":
      return wishText ? <WrappedWishThanksContent tag={card.tag} text={wishText} isMine /> : null;
    case "closing":
      return <WrappedClosingContent card={card} score={score} isMine />;
  }
}

// a still frame of the card's background, sharp enough for the saved image
function useStillUrl(bg: CardBg, width: number, height: number) {
  return useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.putImageData(renderStill(bg, width, height), 0, 0);
    return canvas.toDataURL("image/png");
  }, [bg, width, height]);
}

type ImageProps = ShareContentProps & { bg: CardBg; year: number; referralCode?: string };

function getWrappedLink(code?: string) {
  const params = new URLSearchParams();
  if (code) params.set("ref", getReferralCodeLinkParam(code));
  params.set("utm_source", WRAPPED_UTM_SOURCE);
  return `${window.location.origin}/wrapped?${params.toString()}`;
}

function ReferralQr({ code, size }: { code?: string; size: number }) {
  const inset = Math.round(size * 0.08);
  const style = useMemo(
    () => ({ width: size, height: size, padding: inset, borderRadius: Math.round(size * 0.107) }),
    [inset, size]
  );
  return (
    <div className="shrink-0 bg-white" style={style}>
      <QRCodeSVG size={size - 2 * inset} value={getWrappedLink(code)} level="M" className="block" />
    </div>
  );
}

type Rect = { left: number; top: number; width: number; height: number };

// the picture behind the panel blurred: a blurred copy, not backdrop-filter, so the saved image keeps it
const GLASS_BLEED = 24;

/** The navy glass panel that holds the brand, the QR and the code */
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
  const blurStyle = useMemo(
    () => ({
      left: -rect.left - GLASS_BLEED,
      top: -rect.top - GLASS_BLEED,
      width: image.width + 2 * GLASS_BLEED,
      height: image.height + 2 * GLASS_BLEED,
      filter: "blur(20px)",
    }),
    [image.height, image.width, rect.left, rect.top]
  );
  return (
    <div className="absolute overflow-hidden rounded-16" style={rect}>
      <img src={bgSrc} alt="" className="absolute max-w-none" style={blurStyle} />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(14,20,64,0.8),rgba(6,9,32,0.8))]" />
      <div className={cx("relative size-full", className)}>{children}</div>
      <div className="pointer-events-none absolute inset-0 rounded-16 border border-solid border-[#3B62F6]/[0.55] [mask-image:linear-gradient(180deg,#000,transparent)]" />
    </div>
  );
}

function PanelBrand({ format, year }: { format: ShareFormat; year: number }) {
  const isWide = format === "wide";
  return (
    <div className={cx("flex flex-col", isWide ? "items-center gap-8" : "items-start gap-6")}>
      <GmxLogo className={cx("w-auto text-white", isWide ? "h-[31px]" : "h-[21px]")} aria-label="GMX" />
      <p
        className={cx(
          "font-medium uppercase tracking-[0.08em] text-[#EEF0FF]/[0.72]",
          isWide ? "text-[13px] leading-[17px]" : "text-[10px] leading-[14px]"
        )}
      >
        <Trans>Wrapped {year}</Trans>
      </p>
    </div>
  );
}

// with no code the panel says where the QR goes, so it isn't left unexplained
function PanelCode({ code, isCentred }: { code?: string; isCentred?: boolean }) {
  return (
    <div className={cx("flex max-w-full flex-col gap-4", isCentred ? "items-center text-center" : "items-start")}>
      {code ? (
        <>
          <p className="text-[10px] font-medium uppercase leading-[13px] tracking-[0.06em] text-[#A0A3C4]">
            <Trans>Lower fees with code</Trans>
          </p>
          <p className="max-w-full break-all text-[20px] font-medium leading-[26px] text-[#EEF0FF]">{code}</p>
        </>
      ) : (
        <p className="text-[14px] font-medium leading-[18px] text-[#EEF0FF]">
          <Trans>See your own Wrapped</Trans>
        </p>
      )}
    </div>
  );
}

const STORY_PANEL_RECT: Rect = { left: 14, top: 494, width: 332, height: 132 };

const StoryShareImage = forwardRef<HTMLDivElement, ImageProps>(function StoryShareImage(
  { bg, year, referralCode, ...content },
  ref
) {
  const bgSrc = useStillUrl(bg, 720, 1280);
  return (
    <div
      ref={ref}
      className="wrapped-root relative overflow-hidden bg-[#1f35c9] [container-type:size]"
      style={SIZE.story}
    >
      <img src={bgSrc} alt="" className="absolute inset-0 size-full object-cover" />
      <FitBox className="absolute inset-x-24 top-24 h-[420px]">
        <ShareContent {...content} />
      </FitBox>
      <GlassPanel
        bgSrc={bgSrc}
        image={SIZE.story}
        rect={STORY_PANEL_RECT}
        className="flex items-center justify-between gap-16 p-16"
      >
        <div className="flex min-w-0 flex-col gap-16">
          <PanelBrand format="story" year={year} />
          <PanelCode code={referralCode} />
        </div>
        <ReferralQr code={referralCode} size={100} />
      </GlassPanel>
    </div>
  );
});

// text-led cards line up on the left of the wide image; picture-led ones sit centred left of the panel
const WIDE_START_KINDS: WrappedSlideKind[] = [
  WrappedSlideKind.Volume,
  WrappedSlideKind.DaysActive,
  WrappedSlideKind.Streak,
  WrappedSlideKind.WinRate,
  WrappedSlideKind.Funding,
  WrappedSlideKind.Toolkit,
  WrappedSlideKind.ReferralSavings,
  WrappedSlideKind.TradingAge,
];

function getWideFit(card: WrappedStoryCard) {
  if (card.type === "heatmap") return { box: "left-40 top-[60px] h-[300px] w-[518px]", maxScale: 1, isStart: true };
  if ((card.type === "guess" || card.type === "show") && card.view.icon) {
    return { box: "left-40 top-[62px] h-[296px] w-[466px]", maxScale: 4 / 3, isStart: true };
  }
  if (WIDE_START_KINDS.includes(card.kind)) {
    return { box: "wrapped-share-start left-40 top-40 h-[340px] w-[500px]", maxScale: 4 / 3, isStart: true };
  }
  return { box: "left-30 top-[46px] h-[328px] w-[500px]", maxScale: 1.5, isStart: false };
}

const WIDE_PANEL_RECT: Rect = { left: 580, top: 20, width: 200, height: 380 };
const WIDE_EDGE_LEFT = 540;

// the content on the left, the code panel on the right over a band that blurs the picture towards the edge. X lays
// the site's title over the preview's bottom-left corner, so nothing important sits there
const WideShareImage = forwardRef<HTMLDivElement, ImageProps>(function WideShareImage(
  { bg, year, referralCode, ...content },
  ref
) {
  const bgSrc = useStillUrl(bg, 1200, 630);
  const fit = getWideFit(content.card);
  const edgeStyle = useMemo(
    () => ({
      left: -WIDE_EDGE_LEFT - GLASS_BLEED,
      top: -GLASS_BLEED,
      width: SIZE.wide.width + 2 * GLASS_BLEED,
      height: SIZE.wide.height + 2 * GLASS_BLEED,
      filter: "blur(16px)",
    }),
    []
  );
  return (
    <div
      ref={ref}
      className="wrapped-root relative overflow-hidden bg-[#1f35c9] [container-type:size]"
      style={SIZE.wide}
    >
      <img src={bgSrc} alt="" className="absolute inset-0 size-full object-cover" />
      <WideShareContext.Provider value={true}>
        <ValueBoostContext.Provider value={1.25}>
          <FitBox className={cx("absolute", fit.box)} maxScale={fit.maxScale} align={fit.isStart ? "start" : "center"}>
            <ShareContent {...content} />
          </FitBox>
        </ValueBoostContext.Provider>
      </WideShareContext.Provider>
      <div className="absolute inset-y-0 left-[540px] w-[260px] overflow-hidden">
        <div className="absolute inset-0 [mask-image:linear-gradient(90deg,transparent,#000)]">
          <img src={bgSrc} alt="" className="absolute max-w-none" style={edgeStyle} />
        </div>
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(4,5,13,0),rgba(4,5,13,0.45))]" />
      </div>
      <GlassPanel
        bgSrc={bgSrc}
        image={SIZE.wide}
        rect={WIDE_PANEL_RECT}
        className="flex flex-col items-center justify-center gap-32 px-20 py-24"
      >
        <PanelBrand format="wide" year={year} />
        <div className="flex max-w-full flex-col items-center gap-16">
          <ReferralQr code={referralCode} size={120} />
          <PanelCode code={referralCode} isCentred />
        </div>
      </GlassPanel>
    </div>
  );
});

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

function Scaled({ format, width, children }: { format: ShareFormat; width: number; children: ReactNode }) {
  const scale = width / SIZE[format].width;
  const boxStyle = useMemo(() => ({ width, height: SIZE[format].height * scale }), [format, scale, width]);
  const scaleStyle = useMemo(() => ({ transform: `scale(${scale})` }), [scale]);
  return (
    <div className="relative shrink-0 overflow-hidden rounded-8" style={boxStyle}>
      <div className="origin-top-left" style={scaleStyle}>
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

function FormatSwitch({ value, onChange }: { value: ShareFormat; onChange: (format: ShareFormat) => void }) {
  const labels: Record<ShareFormat, string> = { story: t`Story`, wide: t`Wide` };
  return (
    <div role="tablist" aria-label={t`Image format`} className="flex rounded-full bg-white/10 p-4">
      {FORMATS.map((format) => (
        <button
          key={format}
          type="button"
          role="tab"
          aria-selected={value === format}
          onClick={() => onChange(format)}
          className={cx(
            "flex flex-1 items-center justify-center gap-8 rounded-full py-8 text-[14px] font-medium leading-[18px]",
            value === format ? "bg-[#FAFAFA] text-[#12141B]" : "text-white/70 hover:text-white"
          )}
        >
          <FormatIcon format={format} />
          {labels[format]}
        </button>
      ))}
    </div>
  );
}

function ShareAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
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

export function WrappedShareMenu({
  getCard,
  bg,
  year,
  account,
  wishText,
  score,
  traderType,
  suggestedCode,
  onShareMethod,
  onClose,
}: {
  /** the card as the share image says it: in the sharer's voice, $ amounts shown or hidden */
  getCard: (isUsdHidden: boolean) => WrappedStoryCard;
  bg: CardBg;
  year: number;
  /** the EVM account; Solana wallets have no referral codes */
  account: string | undefined;
  wishText?: string;
  /** the guess score, on the card that carries the dare */
  score?: WrappedGuessScore;
  traderType?: WrappedTraderType;
  /** a code made from the trader's type, filled into "Create your code" */
  suggestedCode?: string;
  onShareMethod: (method: WrappedShareMethod, hasReferralCode: boolean) => void;
  onClose: () => void;
}) {
  const { chainId } = useChainId();
  const { isMobile } = useBreakpoints();
  const [format, setFormat] = useState<ShareFormat>("wide");
  // $ amounts start hidden, so pseudonymous traders and whales don't drop out here
  const [isUsdShown, setIsUsdShown] = useState(false);
  const [isRendering, setIsRendering] = useState(false);
  const storyRef = useRef<HTMLDivElement>(null);
  const wideRef = useRef<HTMLDivElement>(null);
  const [areaRef, areaWidth] = useWidth<HTMLDivElement>();
  const card = useMemo(() => getCard(!isUsdShown), [getCard, isUsdShown]);
  const isEvm = account !== undefined;

  const {
    shareAffiliateCode,
    code,
    isReferralCodeLoading,
    isReferralCodeFailed,
    shouldShowCreateReferralCard,
    shouldPromptToCreateReferralCode,
    shouldShowSkipReferralCodeBanner,
    closeCreateReferralCodeInfoMessage,
    handleReferralCodeSuccess,
    handlePromptToCreateReferralCode,
  } = useShareReferralCodeState({ chainId, account, isOpen: true, source: null });
  const referralCode = isEvm ? code : undefined;
  const fileName = `gmx-wrapped-${year}-${format}.png`;
  const getPost = useCallback((url: string) => getWrappedSharePost(url, year), [year]);
  const wrappedLinkParams = useMemo(
    () => getWrappedShareLinkParams(card.kind, traderType, score),
    [card.kind, traderType, score]
  );

  const { isUploading, uploadError, handleCopy, handleShareTwitter, handleShareTelegram } = useShareCardActions({
    cardRef: wideRef,
    shareAffiliateCode,
    source: null,
    fileName,
    tweetText: getPost,
    imageSize: IMAGE_SIZE.wide,
    wrappedLinkParams,
  });

  const trackShareMethod = (method: WrappedShareMethod) => onShareMethod(method, Boolean(referralCode));

  const renderFile = useCallback(async () => {
    const node = (format === "story" ? storyRef : wideRef).current;
    if (!node) throw new Error("no share image");
    const blob = await renderElementToBlob(node, { ...IMAGE_SIZE[format], type: "image/png" });
    return new File([blob], fileName, { type: "image/png" });
  }, [fileName, format]);

  // card is a new object when its content changes: $ amounts shown or hidden, the all-time totals loaded
  const readyKey = `${format}-${referralCode ?? ""}`;
  const [ready, setReady] = useState<{ key: string; card: WrappedStoryCard; file: File }>();
  useEffect(() => {
    let isActive = true;
    const timer = window.setTimeout(() => {
      renderFile()
        .then((file) => isActive && setReady({ key: readyKey, card, file }))
        .catch(() => undefined);
    }, PRERENDER_DELAY_MS);
    return () => {
      isActive = false;
      window.clearTimeout(timer);
    };
  }, [card, readyKey, renderFile]);
  const readyFile = ready?.key === readyKey && ready.card === card ? ready.file : undefined;

  const withFile = useCallback(
    async (use: (file: File) => Promise<void> | void) => {
      setIsRendering(true);
      try {
        await use(readyFile ?? (await renderFile()));
      } catch (error) {
        if ((error as Error)?.name !== "AbortError") {
          helperToast.error(t`Image generation failed. Refresh and try again.`);
        }
      } finally {
        setIsRendering(false);
      }
    },
    [readyFile, renderFile]
  );

  const downloadImage = () => withFile((file) => downloadBlob(file, file.name));

  const saveImage = () => {
    trackShareMethod("downloadImage");
    return downloadImage();
  };

  const shareImage = () => {
    trackShareMethod("nativeShare");
    return withFile(async (file) => {
      if (!navigator.canShare?.({ files: [file] })) {
        downloadBlob(file, file.name);
        return;
      }
      try {
        await navigator.share({ files: [file] });
      } catch (error) {
        // the browser refused the share (too long after the tap): save the image instead
        if ((error as Error)?.name === "NotAllowedError") downloadBlob(file, file.name);
        else throw error;
      }
    });
  };

  const copyImage = async () => {
    trackShareMethod("copyImage");
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      await downloadImage();
      return;
    }
    setIsRendering(true);
    try {
      // a promise inside the clipboard item keeps Safari's "right after the tap" rule while the image is made
      const image: Promise<Blob> = readyFile ? Promise.resolve(readyFile) : renderFile();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      helperToast.success(t`Image copied`);
    } catch {
      helperToast.error(t`Couldn't copy the image. Use Save image instead.`);
    } finally {
      setIsRendering(false);
    }
  };

  // like the position share: with no code, the first tap asks once, the next one shares
  const askFirst =
    (action: () => void | Promise<void>) =>
    (e: React.MouseEvent<HTMLButtonElement>): void => {
      if (isEvm && shouldPromptToCreateReferralCode) {
        handlePromptToCreateReferralCode(e);
        return;
      }
      void action();
    };

  const imageAction = isMobile
    ? { key: "share", icon: <ShareArrowOutlineIcon className="size-20" />, label: t`Share`, onClick: shareImage }
    : { key: "copy", icon: <CopyStrokeIcon className="size-20" />, label: t`Copy image`, onClick: copyImage };
  const actions =
    format === "story"
      ? [
          imageAction,
          { key: "save", icon: <DownloadIcon className="size-20" />, label: t`Save image`, onClick: saveImage },
        ]
      : [
          {
            key: "x",
            icon: <XIcon className="size-20" />,
            label: "X",
            onClick: () => {
              trackShareMethod("x");
              return handleShareTwitter();
            },
          },
          {
            key: "telegram",
            icon: <TelegramIcon className="size-20" />,
            label: "Telegram",
            onClick: () => {
              trackShareMethod("telegram");
              return handleShareTelegram();
            },
          },
          {
            key: "link",
            icon: <CopyStrokeIcon className="size-20" />,
            label: t`Copy link`,
            onClick: () => {
              trackShareMethod("copyLink");
              return handleCopy();
            },
          },
          imageAction,
        ];
  const isBusy = isRendering || isUploading;
  const imageProps: ImageProps = { card, bg, year, referralCode, wishText, score };

  const preview =
    areaWidth > 0 &&
    (format === "story" ? (
      <Scaled format="story" width={(PREVIEW_HEIGHT * SIZE.story.width) / SIZE.story.height}>
        <StoryShareImage ref={storyRef} {...imageProps} />
      </Scaled>
    ) : (
      <Scaled format="wide" width={Math.min(areaWidth, (PREVIEW_HEIGHT * SIZE.wide.width) / SIZE.wide.height)}>
        <WideShareImage ref={wideRef} {...imageProps} />
      </Scaled>
    ));

  return (
    <div className="absolute inset-0 z-40">
      <div className="wrapped-fade absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        role="dialog"
        aria-label={t`Share`}
        className="wrapped-sheet absolute inset-x-0 bottom-0 flex max-h-full flex-col gap-16 overflow-y-auto rounded-t-16 bg-[#121421] px-16 pb-[max(20px,env(safe-area-inset-bottom))] pt-12 text-[#FAFAFA] shadow-[0_-8px_40px_rgba(0,0,0,0.4)]"
      >
        <div className="flex items-center justify-between">
          <p className="text-[20px] font-medium leading-[24px]">
            <Trans>Share</Trans>
          </p>
          <button
            type="button"
            aria-label={t`Close`}
            onClick={onClose}
            className="flex size-40 items-center justify-center rounded-full hover:bg-white/10"
          >
            <CloseIcon className="size-24" />
          </button>
        </div>

        <FormatSwitch value={format} onChange={setFormat} />

        <div ref={areaRef} className="relative flex w-full items-center justify-center" style={PREVIEW_STYLE}>
          {preview}
          {isBusy && (
            <div className="absolute left-1/2 top-0 z-10 flex -translate-x-1/2 items-center gap-6 whitespace-nowrap rounded-b-8 bg-[#22243a] px-8 py-6 text-[12px] font-medium">
              <Spinner className="size-12 border" />
              <Trans>Generating shareable image...</Trans>
            </div>
          )}
        </div>

        {isEvm && shouldShowCreateReferralCard && (
          <CreateReferralCode onSuccess={handleReferralCodeSuccess} initialCode={suggestedCode} variant="wrapped" />
        )}

        {card.hasUsd && (
          <div className="flex flex-col gap-2 rounded-12 bg-white/[0.06] px-12 py-10">
            <ToggleSwitch
              isChecked={isUsdShown}
              setIsChecked={setIsUsdShown}
              disabled={isBusy}
              textClassName="text-[14px] font-medium"
            >
              <Trans>Show $ amounts</Trans>
            </ToggleSwitch>
            <p className="text-[12px] leading-[16px] text-white/60">
              {isUsdShown ? t`$ amounts are on the image` : t`Off: $ amounts show as $••••`}
            </p>
          </div>
        )}

        {isEvm && shouldShowSkipReferralCodeBanner && (
          <ColorfulBanner color="blue" icon={InfoIcon} onClose={closeCreateReferralCodeInfoMessage}>
            <div className="flex flex-col gap-4">
              <span className="font-medium text-blue-text">
                <Trans>Share without a code?</Trans>
              </span>
              <span className="text-blue-100">
                <Trans>Friends who join through you won't earn you 5% back.</Trans>
              </span>
            </div>
          </ColorfulBanner>
        )}

        {uploadError && <p className="text-center text-[13px] text-red-text">{uploadError}</p>}
        {isEvm && isReferralCodeFailed && (
          <p className="text-center text-[13px] text-red-text">
            <Trans>
              Couldn't load your referral code, so shared links won't include it. Reopen this window to try again.
            </Trans>
          </p>
        )}

        <div className="flex justify-center gap-8">
          {actions.map((action) => (
            <ShareAction
              key={action.key}
              icon={action.icon}
              label={action.label}
              onClick={askFirst(action.onClick)}
              disabled={isBusy || isReferralCodeLoading}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
