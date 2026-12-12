import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";

import type { WrappedCards, WrappedDocument } from "domain/wrapped/types";
import type { WrappedSlideKind } from "domain/wrapped/wrappedStory";
import { useChainId } from "lib/chains";
import { downloadBlob, renderElementToBlob, shareOrCopyElementAsImage } from "lib/copyElementAsImage";
import { helperToast } from "lib/helperToast";
import { useBreakpoints } from "lib/useBreakpoints";
import { userAnalytics } from "lib/userAnalytics";
import type { SharePositionActionEvent } from "lib/userAnalytics/types";

import { useShareCardActions } from "components/ShareModal/useShareCardActions";
import { useShareReferralCodeState } from "components/ShareModal/useShareReferralCodeState";
import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";

import CloseIcon from "img/ic_close.svg?react";
import CopyIcon from "img/ic_copy_stroke.svg?react";
import DownloadIcon from "img/ic_download2.svg?react";
import ShareArrowIcon from "img/ic_share_arrow_outline.svg?react";
import TelegramIcon from "img/ic_telegram.svg?react";
import XIcon from "img/ic_x.svg?react";

import { createWrappedUsdFormatter } from "./wrappedContent";
import { WrappedPostShareImage, WrappedStoryShareImage } from "./WrappedShareImages";

type ShareFormat = "story" | "post";

const STORY_IMAGE_OPTIONS = { canvasWidth: 1080, canvasHeight: 1920, pixelRatio: 1 };
const STORY_PREVIEW_SCALE = 300 / 640;
const POST_PREVIEW_SCALE = 0.74;
const STORY_PREVIEW_STYLE = { width: 360 * STORY_PREVIEW_SCALE, height: 300 };
const STORY_PREVIEW_SCALE_STYLE = { transform: `scale(${STORY_PREVIEW_SCALE})` };
const POST_PREVIEW_STYLE = { width: 460 * POST_PREVIEW_SCALE, height: 240 * POST_PREVIEW_SCALE };
const POST_PREVIEW_SCALE_STYLE = { transform: `scale(${POST_PREVIEW_SCALE})` };

function ShareAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-80 flex-col items-center gap-8 text-13 font-medium text-[#fafafad9] disabled:opacity-50"
    >
      <span className="flex size-52 items-center justify-center rounded-full bg-[#fafafa1a] text-[#fafafa] [&_svg]:size-20">
        {icon}
      </span>
      {label}
    </button>
  );
}

function FormatTab({
  isActive,
  disabled,
  onClick,
  icon,
  children,
}: {
  isActive: boolean;
  disabled: boolean;
  onClick: () => void;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cx(
        "flex flex-1 items-center justify-center gap-8 rounded-full py-8 text-14 font-medium",
        isActive ? "bg-[#fafafa] text-[#12141b]" : "text-[#fafafab3]"
      )}
    >
      {icon}
      {children}
    </button>
  );
}

type Props = {
  kind: WrappedSlideKind;
  document: WrappedDocument;
  cards: WrappedCards;
  account: string | undefined;
  backgroundIndex: number;
  onClose: () => void;
};

export function WrappedShareSheet({ kind, document, cards, account, backgroundIndex, onClose }: Props) {
  const { chainId } = useChainId();
  const { isMobile } = useBreakpoints();
  const [format, setFormat] = useState<ShareFormat>("story");
  const [showAmounts, setShowAmounts] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const storyRef = useRef<HTMLDivElement>(null);
  const postRef = useRef<HTMLDivElement>(null);

  const { shareAffiliateCode, code } = useShareReferralCodeState({
    chainId,
    account,
    isOpen: true,
    source: "wrapped",
  });

  const fileName = `gmx-wrapped-${document.year}.jpg`;
  const tweetText = t`My ${document.year} on GMX`;

  const { isUploading, uploadError, handleCopy, handleCopyImage, handleShareTwitter, handleShareTelegram } =
    useShareCardActions({ cardRef: postRef, shareAffiliateCode, source: "wrapped", fileName, tweetText });

  const formatUsd = useMemo(() => createWrappedUsdFormatter(!showAmounts), [showAmounts]);
  const imageProps = { kind, document, cards, formatUsd, referralCode: code, backgroundIndex };

  const trackStoryAction = useCallback(
    (action: SharePositionActionEvent["data"]["action"]) =>
      userAnalytics.pushEvent<SharePositionActionEvent>({
        event: "SharePositionAction",
        data: { action, source: "wrapped", hasReferralCode: Boolean(code) },
      }),
    [code]
  );

  const handleShareStory = useCallback(async () => {
    if (!storyRef.current) return;

    trackStoryAction(isMobile ? "ShareImage" : "CopyImage");
    setIsSaving(true);
    try {
      await shareOrCopyElementAsImage({
        element: storyRef.current,
        isMobile,
        fileName,
        extraOptions: STORY_IMAGE_OPTIONS,
      });
    } finally {
      setIsSaving(false);
    }
  }, [fileName, isMobile, trackStoryAction]);

  const handleSaveStory = useCallback(async () => {
    if (!storyRef.current) return;

    trackStoryAction("SaveImage");
    setIsSaving(true);
    try {
      downloadBlob(await renderElementToBlob(storyRef.current, STORY_IMAGE_OPTIONS), fileName);
    } catch {
      helperToast.error(t`Failed to export image`);
    } finally {
      setIsSaving(false);
    }
  }, [fileName, trackStoryAction]);

  const isBusy = isUploading || isSaving;

  return (
    <div className="absolute inset-0 z-10 flex flex-col justify-end bg-[#00000080]" onClick={onClose}>
      <div
        role="dialog"
        aria-label={t`Share`}
        className="flex flex-col gap-16 rounded-t-16 bg-[#121421] px-16 pb-20 pt-12 shadow-[0_-8px_40px_#00000066]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span className="text-20 font-medium text-[#fafafa]">
            <Trans>Share</Trans>
          </span>
          <button
            type="button"
            aria-label={t`Close`}
            onClick={onClose}
            className="flex size-40 items-center justify-center rounded-full text-[#fafafa] hover:bg-[#fafafa1a]"
          >
            <CloseIcon className="size-20" />
          </button>
        </div>

        <div className="flex rounded-full bg-[#fafafa1a] p-4">
          <FormatTab
            isActive={format === "story"}
            disabled={isBusy}
            onClick={() => setFormat("story")}
            icon={<span className="border-current h-14 w-9 rounded-[2px] border" />}
          >
            <Trans>Story</Trans>
          </FormatTab>
          <FormatTab
            isActive={format === "post"}
            disabled={isBusy}
            onClick={() => setFormat("post")}
            icon={<span className="border-current h-9 w-16 rounded-[2px] border" />}
          >
            <Trans>Post</Trans>
          </FormatTab>
        </div>

        <div className="flex flex-col items-center gap-8">
          <div className="flex h-[300px] items-center justify-center">
            {format === "story" ? (
              <div className="overflow-hidden rounded-8" style={STORY_PREVIEW_STYLE}>
                <div className="origin-top-left" style={STORY_PREVIEW_SCALE_STYLE}>
                  <WrappedStoryShareImage ref={storyRef} {...imageProps} />
                </div>
              </div>
            ) : (
              <div className="overflow-hidden rounded-8" style={POST_PREVIEW_STYLE}>
                <div className="origin-top-left" style={POST_PREVIEW_SCALE_STYLE}>
                  <WrappedPostShareImage ref={postRef} {...imageProps} />
                </div>
              </div>
            )}
          </div>
          <span className="text-13 text-[#fafafab3]">
            {format === "story" ? (
              <Trans>For stories · 1080 × 1920</Trans>
            ) : (
              <Trans>For posts · your shared link shows this image</Trans>
            )}
          </span>
        </div>

        <div className="rounded-12 bg-[#fafafa0d] px-12 py-10">
          <ToggleSwitch isChecked={showAmounts} setIsChecked={setShowAmounts} disabled={isBusy}>
            <span className="flex flex-col">
              <span className="text-14 font-medium text-[#fafafa]">
                <Trans>Show $ amounts</Trans>
              </span>
              <span className="text-12 text-[#fafafa99]">
                <Trans>Off: $ amounts show as $••••</Trans>
              </span>
            </span>
          </ToggleSwitch>
        </div>

        {uploadError && <span className="text-center text-13 text-red-400">{uploadError}</span>}

        <div className="flex justify-center gap-4">
          {format === "story" ? (
            <>
              <ShareAction
                icon={<ShareArrowIcon />}
                label={isMobile ? <Trans>Share</Trans> : <Trans>Copy image</Trans>}
                onClick={handleShareStory}
                disabled={isBusy}
              />
              <ShareAction
                icon={<DownloadIcon />}
                label={<Trans>Save image</Trans>}
                onClick={handleSaveStory}
                disabled={isBusy}
              />
            </>
          ) : (
            <>
              <ShareAction icon={<XIcon />} label="X" onClick={handleShareTwitter} disabled={isBusy} />
              <ShareAction
                icon={<TelegramIcon />}
                label={<Trans>Telegram</Trans>}
                onClick={handleShareTelegram}
                disabled={isBusy}
              />
              <ShareAction
                icon={<CopyIcon />}
                label={<Trans>Copy link</Trans>}
                onClick={handleCopy}
                disabled={isBusy}
              />
              <ShareAction
                icon={isMobile ? <ShareArrowIcon /> : <CopyIcon />}
                label={isMobile ? <Trans>Share</Trans> : <Trans>Copy image</Trans>}
                onClick={handleCopyImage}
                disabled={isBusy}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
