import { openBrowserInstallDialog } from "./installPrompt";
import { PwaPlatform } from "./pwaPlatform";
import { getDismissedNudge, setPwaState } from "./pwaStore";

/** "Install app" in the menu and the button on the install card both start here. */
export async function startInstall(platform: PwaPlatform, source: "menu" | "card") {
  if (source === "menu") {
    setPwaState({ isMenuDotSeen: true });
  }

  if (platform === "in-app") {
    setPwaState({ isCopyLinkCardOpen: true });
    return;
  }

  if (platform === "android-chrome" || platform === "desktop-chromium") {
    const outcome = await openBrowserInstallDialog();

    if (outcome === "dismissed" && source === "card") {
      // Cancelling the browser's dialog counts as closing the card.
      dismissInstallCard();
    }

    if (outcome !== "unavailable") {
      return;
    }
  }

  if (source === "card") {
    // iPhone can't report the install, so opening the steps counts as acting on the card, like ✕.
    dismissInstallCard();
  }

  // iPhone, Mac Safari, or a browser that hasn't offered its dialog: show the steps.
  setPwaState({ isInstallSheetOpen: true });
}

export function dismissInstallCard() {
  setPwaState((prev) => ({ installCard: getDismissedNudge(prev.installCard), isNudgeDoneThisSession: true }));
}

export function dismissNotificationsOffer() {
  setPwaState((prev) => ({
    notificationsOffer: getDismissedNudge(prev.notificationsOffer),
    isNudgeDoneThisSession: true,
  }));
}

export function closeCopyLinkCard() {
  setPwaState({ isCopyLinkCardOpen: false, isNudgeDoneThisSession: true });
}

export function closeNotificationsOnCard() {
  setPwaState({ isNotificationsOnCardVisible: false, isNudgeDoneThisSession: true });
}

/** The offer's turn-on runs in the Notifications tab's state; PwaLayer shows its result. */
export function startOfferTurnOn() {
  setPwaState({ offerTurnOn: "requested", isNudgeDoneThisSession: true });
}

export function closeWelcomeCard() {
  setPwaState({ isWelcomeClosed: true, isNudgeDoneThisSession: true });
}

/** Moment for the install card. The build task calls this when an order executes for the connected account. */
export function recordCompletedTrade() {
  setPwaState({ hasCompletedTrade: true });
}

/** Moment for the notifications offer: a position opened on Arbitrum. The offer appears from the 5th one. */
export function recordArbitrumPositionOpened({ account, orderKey }: { account: string; orderKey: string }) {
  setPwaState((prev) =>
    prev.arbitrumPositionsOpenedThisSession.some((opening) => opening.orderKey === orderKey)
      ? {}
      : { arbitrumPositionsOpenedThisSession: [...prev.arbitrumPositionsOpenedThisSession, { account, orderKey }] }
  );
}
