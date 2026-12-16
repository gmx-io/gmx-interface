import { t, Trans } from "@lingui/macro";
import { useCallback } from "react";
import { useLocation } from "react-router-dom";

import { getIsFlagEnabled } from "config/ab";
import { WRAPPED_ANNOUNCEMENT_DISMISSED_KEY } from "config/localStorage";
import { sendWrappedAction } from "domain/wrapped/wrappedAnalytics";
import { WRAPPED_YEAR } from "domain/wrapped/wrappedStory";
import { useLocalStorageSerializeKey } from "lib/localStorage";

import { AnnouncementBanner } from "components/AnnouncementBanner/AnnouncementBanner";

import GiftIcon from "img/ic_gift.svg?react";

const OPEN_WRAPPED_LINK = {
  text: <Trans>Open Wrapped</Trans>,
  to: "/wrapped",
  onClick: () => sendWrappedAction({ action: "wrappedClick", source: "campaignCard" }),
};

export function useWrappedAnnouncement() {
  const { pathname } = useLocation();
  const [isDismissed, setIsDismissed] = useLocalStorageSerializeKey(WRAPPED_ANNOUNCEMENT_DISMISSED_KEY, false);
  const dismiss = useCallback(() => setIsDismissed(true), [setIsDismissed]);

  return {
    isVisible: getIsFlagEnabled("wrapped2026") && !isDismissed && pathname.startsWith("/trade"),
    dismiss,
  };
}

export function WrappedAnnouncement({ onDismiss }: { onDismiss: () => void }) {
  return (
    <AnnouncementBanner
      className="pointer-events-auto"
      variant="info"
      headerLabel={t`GMX Wrapped ${WRAPPED_YEAR}`}
      headerIcon={<GiftIcon className="size-16" />}
      onClose={onDismiss}
      footerLink={OPEN_WRAPPED_LINK}
    >
      <Trans>Your {WRAPPED_YEAR} on GMX is ready: volume, ranks, trader type and a few guesses</Trans>
    </AnnouncementBanner>
  );
}
