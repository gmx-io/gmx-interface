import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

import { ARBITRUM } from "config/chains";
import { useNotificationsContext } from "context/NotificationsContext/NotificationsContextProvider";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useSyntheticsEvents } from "context/SyntheticsEvents/SyntheticsEventsProvider";
import { useArbitrumPositionsOpened } from "domain/notifications/useArbitrumPositionsOpened";
import { useIsSupportChatPopupVisible } from "domain/supportChat/clipNotificationFrame";
import { getIsPositionOpening } from "domain/synthetics/positions/utils";
import { useChainId } from "lib/chains";
import { useIsAutoReloadBlocked } from "lib/pwa/blockAutoReload";
import useIsWindowVisible from "lib/useIsWindowVisible";

import { InstallSheet } from "./InstallSheet";
import {
  closeCopyLinkCard,
  closeWelcomeCard,
  dismissInstallCard,
  recordArbitrumPositionOpened,
  startOfferTurnOn,
} from "./pwaActions";
import {
  CopyLinkCard,
  InstallCard,
  NotificationsOfferCard,
  NotificationsOnCard,
  WelcomeBanner,
  WelcomeCard,
} from "./PwaCards";
import { getCanShowInstallCard, getCanUseNotifications, getIsPwaInstallUiEnabled } from "./pwaPlatform";
import {
  getIsNudgeHidden,
  NOTIFICATIONS_OFFER_FROM_POSITION,
  resetPwaSession,
  setPwaState,
  usePwaState,
} from "./pwaStore";
import { useIsToastVisible } from "./useIsToastVisible";
import { usePwaEnvironment } from "./usePwaEnvironment";

/** The welcome card waits this long on first launch, so a restored wallet doesn't flip it between card and line. */
const WELCOME_SETTLE_MS = 1500;

/**
 * Shows at most one nudge at a time, in this order:
 * 1. Welcome card, during the first launch of the installed app only (one line instead if everything is already set up).
 * 2. "Notifications are on", right after turning them on.
 * 3. Copy link, when a wallet or messenger browser opens "Install app" from the menu.
 * 4. Notifications offer, when a position opens on Arbitrum, from the 5th one, or on the trade page once 5 have opened.
 *    It stays while the turn-on it started runs.
 * 5. Install card (Copy link in wallet browsers) after a completed trade or on a return visit by someone who traded
 *    before. Never on the first visit.
 * Once a nudge is closed or acted on, no other nudge follows in that session. Nudges wait while a transaction toast or a
 * support chat pop-up is open or an order is pending, so they never show mid-order. On Android the offer wins; the install card waits.
 * Only the notifications nudges are live; the install and welcome nudges stay behind getIsPwaInstallUiEnabled().
 */
export function PwaLayer() {
  const env = usePwaEnvironment();
  const state = usePwaState();
  const { platform, isInstalled } = env;
  const isInstallUiEnabled = getIsPwaInstallUiEnabled();
  const { status: notificationsStatus, turnOn } = useNotificationsContext();
  const { openSettingsTab } = useSettings();
  const { networkId } = useChainId();
  const { pathname } = useLocation();
  const isTradePage = pathname.startsWith("/trade");
  const isWindowVisible = useIsWindowVisible();
  const isToastVisible = useIsToastVisible();
  const isOrderPending = useIsAutoReloadBlocked();
  // Support chat pop-ups sit where the cards are.
  const isSupportChatPopupVisible = useIsSupportChatPopupVisible();
  const isHeld = isToastVisible || isOrderPending || isSupportChatPopupVisible;

  const setIsInstallSheetOpen = useCallback((isOpen: boolean) => setPwaState({ isInstallSheetOpen: isOpen }), []);

  // A new account starts a new session: its moments and closed nudges don't carry over.
  const previousAccount = useRef(env.account);
  useEffect(() => {
    if (previousAccount.current !== env.account) {
      previousAccount.current = env.account;
      resetPwaSession();
    }
  }, [env.account]);

  const isEverythingSetUp = env.isSignedIn && env.isFunded && env.isOneClickOn;
  const isWelcomeCandidate =
    isInstallUiEnabled &&
    isInstalled &&
    !state.isWelcomeClosed &&
    (state.welcomeShownAt === null || state.isWelcomeSessionActive);
  const [welcomeVariant, setWelcomeVariant] = useState<"card" | "banner" | null>(null);

  useEffect(() => {
    if (isInstallUiEnabled && isInstalled && !state.isWelcomeClosed && state.welcomeShownAt === null) {
      setPwaState({ welcomeShownAt: Date.now(), isWelcomeSessionActive: true });
    }
  }, [isInstallUiEnabled, isInstalled, state.isWelcomeClosed, state.welcomeShownAt]);

  useEffect(() => {
    if (!isWelcomeCandidate) {
      setWelcomeVariant(null);
      return;
    }
    if (welcomeVariant) return;

    const timer = window.setTimeout(() => setWelcomeVariant(isEverythingSetUp ? "banner" : "card"), WELCOME_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [isWelcomeCandidate, welcomeVariant, isEverythingSetUp]);

  // The card's job is done once every step is: it closes by itself instead of turning into the line.
  useEffect(() => {
    if (welcomeVariant === "card" && isEverythingSetUp) {
      closeWelcomeCard();
    }
  }, [welcomeVariant, isEverythingSetUp]);

  useRecordArbitrumPositionsOpened();

  // The session resets in an effect after an account switch, so one render can still hold the previous account's.
  const orderKeysOpenedThisSession = useMemo(
    () =>
      state.arbitrumPositionsOpenedThisSession
        .filter((opening) => opening.account === env.account)
        .map((opening) => opening.orderKey),
    [env.account, state.arbitrumPositionsOpenedThisSession]
  );

  // Only while the browser has never answered GMX's prompt. A refused prompt makes it "blocked", which ends the offer.
  // The trade page also checks the count, for a 5th opening that wasn't seen live (another page, in the background, or
  // before a reload).
  const isOfferCandidate =
    !state.isNudgeDoneThisSession &&
    networkId === ARBITRUM &&
    getCanUseNotifications(platform, isInstalled) &&
    notificationsStatus === "notAsked" &&
    (orderKeysOpenedThisSession.length > 0 || isTradePage) &&
    !getIsNudgeHidden(state.notificationsOffer);
  const positionsOpenedBefore = useArbitrumPositionsOpened({
    account: env.account,
    limit: NOTIFICATIONS_OFFER_FROM_POSITION,
    isEnabled: isOfferCandidate,
    openingsSeenCount: orderKeysOpenedThisSession.length,
    isInView: isTradePage && isWindowVisible,
  });
  // The indexer can lag behind a position that just opened, so this session's openings are added by their order keys.
  const positionsOpenedCount = useMemo(
    () => positionsOpenedBefore && new Set([...positionsOpenedBefore, ...orderKeysOpenedThisSession]).size,
    [positionsOpenedBefore, orderKeysOpenedThisSession]
  );

  const handleTurnOnNotifications = useCallback(() => {
    turnOn("notificationsOffer");
    startOfferTurnOn();
  }, [turnOn]);

  // "Notifications are on" only once the Notifications tab shows them on. Its failures and the device limit are explained
  // in the tab, so Settings opens there.
  useEffect(() => {
    if (state.offerTurnOn === undefined) return;

    if (notificationsStatus === "turningOn") {
      if (state.offerTurnOn === "requested") {
        setPwaState({ offerTurnOn: "running" });
      }
      return;
    }

    if (state.offerTurnOn !== "running") return;

    setPwaState({ offerTurnOn: undefined, isNotificationsOnCardVisible: notificationsStatus === "on" });

    if (notificationsStatus === "turnOnFailed" || notificationsStatus === "limitReached") {
      openSettingsTab("notifications", "notificationsOffer");
    }
  }, [notificationsStatus, openSettingsTab, state.offerTurnOn]);

  const isOfferTurningOn = state.offerTurnOn !== undefined && notificationsStatus === "turningOn";

  let card: ReactNode = null;

  if (isWelcomeCandidate) {
    if (welcomeVariant && !isHeld) {
      card = welcomeVariant === "banner" ? <WelcomeBanner /> : <WelcomeCard env={env} />;
    }
  } else if (state.isNotificationsOnCardVisible) {
    card = <NotificationsOnCard />;
  } else if (isInstallUiEnabled && state.isCopyLinkCardOpen) {
    card = <CopyLinkCard onClose={closeCopyLinkCard} />;
  } else if (isOfferTurningOn) {
    if (!isHeld && !getIsNudgeHidden(state.notificationsOffer)) {
      card = <NotificationsOfferCard isTurningOn onTurnOn={handleTurnOnNotifications} />;
    }
  } else if (!state.isNudgeDoneThisSession && !isHeld) {
    if (
      isOfferCandidate &&
      positionsOpenedCount !== undefined &&
      positionsOpenedCount >= NOTIFICATIONS_OFFER_FROM_POSITION
    ) {
      card = <NotificationsOfferCard onTurnOn={handleTurnOnNotifications} />;
    } else if (
      isInstallUiEnabled &&
      !isInstalled &&
      !state.hasInstalled &&
      state.hasCompletedTrade &&
      !getIsNudgeHidden(state.installCard)
    ) {
      if (platform === "in-app") {
        card = <CopyLinkCard onClose={dismissInstallCard} />;
      } else if (getCanShowInstallCard(platform)) {
        card = <InstallCard platform={platform} />;
      }
    }
  }

  return (
    <>
      {card}
      {isInstallUiEnabled && (
        <InstallSheet
          platform={platform}
          iosVersion={env.iosVersion}
          isVisible={state.isInstallSheetOpen}
          setIsVisible={setIsInstallSheetOpen}
        />
      )}
    </>
  );
}

/** Positions that open on Arbitrum for the connected account while the app is open, from the contract events. */
function useRecordArbitrumPositionsOpened() {
  const { chainId } = useChainId();
  const { positionIncreaseEvents } = useSyntheticsEvents();
  // Events already in the list were counted when they arrived; the list starts empty after a network switch.
  const recordedCountRef = useRef(positionIncreaseEvents?.length ?? 0);

  useEffect(() => {
    if (!positionIncreaseEvents) return;

    const newEvents = positionIncreaseEvents.slice(recordedCountRef.current);
    recordedCountRef.current = positionIncreaseEvents.length;

    if (chainId !== ARBITRUM) return;

    for (const event of newEvents) {
      if (getIsPositionOpening(event)) {
        recordArbitrumPositionOpened({ account: event.account, orderKey: event.orderKey });
      }
    }
  }, [chainId, positionIncreaseEvents]);
}
