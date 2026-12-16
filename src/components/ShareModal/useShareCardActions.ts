import { t } from "@lingui/macro";
import { useCallback, useRef, useState } from "react";
import { useCopyToClipboard } from "react-use";

import type { AffiliateCodesState } from "domain/referrals";
import { getReferralCodeLinkParam } from "domain/referrals/utils/referralCode";
import { shareOrCopyElementAsImage } from "lib/copyElementAsImage";
import { helperToast } from "lib/helperToast";
import { getTwitterIntentURL } from "lib/legacy";
import { getShareURL, ShareImageSize, uploadElementAsShareImage, WrappedShareLinkParams } from "lib/shareImage";
import { useBreakpoints } from "lib/useBreakpoints";
import { userAnalytics } from "lib/userAnalytics";
import { SharePositionActionEvent, SharePositionActionSource } from "lib/userAnalytics/types";

type Params = {
  cardRef: React.RefObject<HTMLDivElement>;
  shareAffiliateCode: AffiliateCodesState;
  /** null: the caller sends its own analytics events */
  source: SharePositionActionSource | null;
  fileName: string;
  /** a function gets the share link and returns the whole post with the link in it */
  tweetText: string | ((url: string) => string);
  onShareAction?: () => void;
  onUploadingChange?: (isUploading: boolean) => void;
  /** the size the image is uploaded and copied at; the uploaded image is the link preview */
  imageSize?: ShareImageSize;
  /** links to the Wrapped page instead of the position share */
  wrappedLinkParams?: WrappedShareLinkParams;
};

export function getShareIntentURLs(url: string, tweetText: Params["tweetText"]) {
  if (typeof tweetText === "function") {
    // X and Telegram put their url param before or after the text: a post that holds the link keeps its own order
    const post = tweetText(url);
    return { x: getTwitterIntentURL(post), telegram: `https://t.me/share/url?url=${encodeURIComponent(post)}` };
  }

  return {
    x: getTwitterIntentURL(tweetText, url),
    telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(tweetText)}`,
  };
}

export function useShareCardActions({
  cardRef,
  shareAffiliateCode,
  source,
  fileName,
  tweetText,
  onShareAction,
  onUploadingChange,
  imageSize,
  wrappedLinkParams,
}: Params) {
  const hasReferralCode = Boolean(shareAffiliateCode.code);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [, copyToClipboard] = useCopyToClipboard();
  const { isMobile } = useBreakpoints();
  const pendingOperationsCount = useRef(0);

  const trackAction = useCallback(
    (action: SharePositionActionEvent["data"]["action"], isInstant = false) => {
      if (source === null) return;
      userAnalytics.pushEvent<SharePositionActionEvent>(
        { event: "SharePositionAction", data: { action, source, hasReferralCode } },
        { instantSend: isInstant }
      );
    },
    [hasReferralCode, source]
  );

  const startOperation = useCallback(() => {
    pendingOperationsCount.current += 1;
    setIsUploading(true);
    onUploadingChange?.(true);
  }, [onUploadingChange]);

  const finishOperation = useCallback(() => {
    pendingOperationsCount.current = Math.max(0, pendingOperationsCount.current - 1);
    if (pendingOperationsCount.current === 0) {
      setIsUploading(false);
      onUploadingChange?.(false);
    }
  }, [onUploadingChange]);

  const uploadAndGetShareUrl = useCallback(async (): Promise<string | undefined> => {
    const element = cardRef.current;
    if (!element) return undefined;

    startOperation();
    setUploadError(null);
    element.classList.add("image-capture-in-progress");
    try {
      const imageInfo = await uploadElementAsShareImage(element, imageSize);
      const ref =
        shareAffiliateCode.success && shareAffiliateCode.code
          ? getReferralCodeLinkParam(shareAffiliateCode.code)
          : undefined;
      return wrappedLinkParams
        ? getShareURL(imageInfo.id, ref, "wrapped", wrappedLinkParams)
        : getShareURL(imageInfo.id, ref);
    } catch {
      setUploadError(t`Image generation failed. Refresh and try again.`);
      return undefined;
    } finally {
      element.classList.remove("image-capture-in-progress");
      finishOperation();
    }
  }, [cardRef, finishOperation, imageSize, shareAffiliateCode, startOperation, wrappedLinkParams]);

  const handleCopyImage = useCallback(async () => {
    const element = cardRef.current;
    onShareAction?.();
    if (!element) return;
    trackAction(isMobile ? "ShareImage" : "CopyImage");

    startOperation();
    try {
      await shareOrCopyElementAsImage({ element, isMobile, fileName, extraOptions: imageSize });
    } finally {
      finishOperation();
    }
  }, [cardRef, fileName, finishOperation, imageSize, isMobile, onShareAction, startOperation, trackAction]);

  const handleCopy = useCallback(async () => {
    onShareAction?.();

    trackAction("Copy");

    const url = await uploadAndGetShareUrl();
    if (url) {
      copyToClipboard(url);
      helperToast.success(t`Link copied to clipboard`);
    }
  }, [copyToClipboard, onShareAction, trackAction, uploadAndGetShareUrl]);

  const handleShareTwitter = useCallback(async () => {
    onShareAction?.();
    trackAction("ShareTwitter", true);

    const url = await uploadAndGetShareUrl();
    if (!url) {
      return;
    }

    window.open(getShareIntentURLs(url, tweetText).x, "_blank", "noopener,noreferrer");
  }, [onShareAction, trackAction, tweetText, uploadAndGetShareUrl]);

  const handleShareTelegram = useCallback(async () => {
    onShareAction?.();
    trackAction("ShareTelegram", true);

    const url = await uploadAndGetShareUrl();
    if (!url) {
      return;
    }

    window.open(getShareIntentURLs(url, tweetText).telegram, "_blank", "noopener,noreferrer");
  }, [onShareAction, trackAction, tweetText, uploadAndGetShareUrl]);

  return { isUploading, uploadError, handleCopy, handleCopyImage, handleShareTwitter, handleShareTelegram };
}
