import { Trans } from "@lingui/macro";
import cx from "classnames";
import { AnimatePresence, motion } from "framer-motion";
import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { matchPath, useLocation } from "react-router-dom";
import { useLatest, useMedia } from "react-use";

import { isSolanaNetwork } from "config/chains";
import { useClosingPoolsLpNotice } from "domain/synthetics/markets/useClosingPoolsLpNotice";
import { useClosingPoolsNotices } from "domain/synthetics/markets/useClosingPoolsNotices";
import { ActiveUiFlagEvent, useUiFlagEvents } from "domain/synthetics/uiFlags/useUiFlagEvents";
import { useUiFlagsRequest } from "domain/synthetics/uiFlags/useUiFlagsRequest";
import { BREAKPOINTS } from "lib/breakpoints";
import { useChainId } from "lib/chains";
import { useSettled } from "lib/useSettled";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";

import {
  AnnouncementBanner,
  AnnouncementPlacement,
  AnnouncementPlacementProvider,
} from "components/AnnouncementBanner/AnnouncementBanner";
import { useAppUpdateBanner } from "components/AppUpdateBanner/useAppUpdateBanner";
import { BalancerProgramAnnouncement } from "components/BalancerProgramAnnouncement/BalancerProgramAnnouncement";
import { BALANCER_PROGRAM_ANNOUNCEMENT_CAMPAIGN } from "components/BalancerProgramAnnouncement/balancerProgramAnnouncementCampaign";
import { ClosingPoolsLpNoticeBanner } from "components/ClosingPoolsLpNotice/ClosingPoolsLpNoticeBanner";
import { ClosingPoolsNotice } from "components/ClosingPoolsNotice/ClosingPoolsNotice";
import { DelistingBanner } from "components/DelistingExitAnnouncements/DelistingBanner";
import { useDelistingExitAnnouncements } from "components/DelistingExitAnnouncements/useDelistingExitAnnouncements";
import { useTargetedAnnouncement } from "components/TargetedAnnouncement/useTargetedAnnouncement";
import { UsdgPoolsAnnouncement } from "components/UsdgPoolsAnnouncement/UsdgPoolsAnnouncement";
import { USDG_POOLS_ANNOUNCEMENT_CAMPAIGN } from "components/UsdgPoolsAnnouncement/usdgPoolsAnnouncementCampaign";
import { useWrappedAnnouncement, WrappedAnnouncement } from "components/Wrapped/WrappedAnnouncement";

import { setMenuNewsCount, useIsMenuNewsHidden, useNewsSlotTarget } from "./newsSlots";
import { useNewsTester } from "./tester/newsTester"; // rewards-tester
import { useWhatsNewAnnouncements } from "./useWhatsNewAnnouncements";
import { WhatsNewCard, WhatsNewToast } from "./WhatsNewToast";

const APP_UPDATE_RELOAD_LABEL = <Trans>Reload now</Trans>;
const INITIAL_LOAD_MAX_WAIT_MS = 5_000;

const MOTION_INITIAL = { opacity: 0, y: -8, height: 0, overflow: "hidden" } as const;
const MOTION_ANIMATE = {
  opacity: 1,
  y: 0,
  height: "auto",
  overflow: "visible",
  transition: { duration: 0.2, ease: "easeInOut", overflow: { delay: 0.2 } },
} as const;
const MOTION_EXIT = {
  opacity: 0,
  y: -8,
  height: 0,
  overflow: "hidden",
  transition: { duration: 0.2, ease: "easeInOut" },
} as const;

type TopRightMessage = {
  key: string;
  node: ReactNode;
};

const NO_MESSAGES: TopRightMessage[] = [];
const WRAPPED_MESSAGE_KEY = "wrapped";

function EvmAnnouncementToasts({
  isTradePage,
  isAnnouncementsPage,
  appUpdate,
  uiFlagEvents,
  wrappedMessages,
  isWrappedLoading,
}: {
  isTradePage: boolean;
  isAnnouncementsPage: boolean;
  appUpdate: TopRightMessage | undefined;
  uiFlagEvents: ActiveUiFlagEvent[];
  wrappedMessages: TopRightMessage[];
  isWrappedLoading: boolean;
}) {
  const isWalletInitializing = useIsWalletInitializing();
  const { isLoading: isUiFlagsLoading } = useUiFlagsRequest();
  const delisting = useDelistingExitAnnouncements();
  const closingPools = useClosingPoolsNotices();
  const closingPoolsLp = useClosingPoolsLpNotice();
  const usdgPools = useTargetedAnnouncement(USDG_POOLS_ANNOUNCEMENT_CAMPAIGN);
  const balancerProgram = useTargetedAnnouncement(BALANCER_PROGRAM_ANNOUNCEMENT_CAMPAIGN);
  const whatsNew = useWhatsNewAnnouncements();

  const isAnySourceLoading =
    isWalletInitializing ||
    delisting.isLoading ||
    closingPools.isLoading ||
    closingPoolsLp.isLoading ||
    whatsNew.isLoading;
  const isInitialLoadSettled = useSettled(!isAnySourceLoading, INITIAL_LOAD_MAX_WAIT_MS);

  // what ranks below the Wrapped banner waits for it, so another card doesn't flash before it. Unlike useSettled,
  // each check gets its own wait: connecting a wallet starts a new one
  const [isWrappedWaitOver, setIsWrappedWaitOver] = useState(false);
  useEffect(() => {
    if (!isWrappedLoading) return;

    const timer = setTimeout(() => setIsWrappedWaitOver(true), INITIAL_LOAD_MAX_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setIsWrappedWaitOver(false);
    };
  }, [isWrappedLoading]);

  const outageWarnings: TopRightMessage[] = uiFlagEvents.filter(isOutageWarning).map(toUiFlagEventMessage);
  const isOutageWarningReady = !isUiFlagsLoading && outageWarnings.length > 0;

  const fundsNotices: TopRightMessage[] = [
    ...delisting.announcements.map((item) => ({
      key: `delisting-${item.id}`,
      node: <DelistingBanner item={item} onDismiss={delisting.dismiss} />,
    })),
    ...closingPools.notices.map((notice) => ({
      key: notice.isClosed ? "closing-pools-closed" : "closing-pools",
      node: <ClosingPoolsNotice notice={notice} onClose={() => closingPools.markSeen(notice)} />,
    })),
    ...(closingPoolsLp.notice
      ? [
          {
            key: "closing-pools-lp",
            node: <ClosingPoolsLpNoticeBanner notice={closingPoolsLp.notice} onDismiss={closingPoolsLp.dismiss} />,
          },
        ]
      : []),
  ];

  const targetedMessages: TopRightMessage[] = [
    ...(usdgPools.isVisible && !isAnnouncementsPage
      ? [{ key: "usdg-pools", node: <UsdgPoolsAnnouncement onDismiss={usdgPools.dismiss} /> }]
      : []),
    ...(balancerProgram.isVisible
      ? [{ key: "balancer-program", node: <BalancerProgramAnnouncement onDismiss={balancerProgram.dismiss} /> }]
      : []),
    ...wrappedMessages,
  ];

  const appHints: TopRightMessage[] = [
    ...(appUpdate ? [appUpdate] : []),
    ...uiFlagEvents.filter((event) => !isOutageWarning(event)).map(toUiFlagEventMessage),
  ];

  const whatsNewMessages: TopRightMessage[] =
    whatsNew.cards.length > 0 && !isAnnouncementsPage
      ? [{ key: "whats-new", node: <WhatsNewToast cards={whatsNew.cards} onDismiss={whatsNew.dismiss} /> }]
      : [];

  const message =
    isInitialLoadSettled || isOutageWarningReady
      ? [
          ...outageWarnings,
          ...fundsNotices,
          ...targetedMessages,
          ...(isWrappedLoading && !isWrappedWaitOver ? [] : [...appHints, ...whatsNewMessages]),
        ][0]
      : undefined;

  // the Trade page shows every message at once in its own place, so What's new items are paged by hand there
  const whatsNewItems: TopRightMessage[] = !isAnnouncementsPage
    ? whatsNew.cards.map((card) => ({
        key: `whats-new-${card.id}`,
        node: <WhatsNewCard card={card} onDismiss={whatsNew.dismiss} />,
      }))
    : [];
  const urgent = (isOutageWarningReady ? outageWarnings : NO_MESSAGES).concat(
    isInitialLoadSettled ? fundsNotices : NO_MESSAGES
  );
  const news: TopRightMessage[] = isInitialLoadSettled
    ? [...targetedMessages, ...(isWrappedLoading && !isWrappedWaitOver ? [] : [...appHints, ...whatsNewItems])]
    : [];

  return (
    <MessagePlacements
      isTradePage={isTradePage}
      hasAnnouncementsItem
      toastMessage={message}
      urgent={urgent}
      news={news}
    />
  );
}

export function WhatsNewToastContainer() {
  const { networkId } = useChainId();
  const { pathname } = useLocation();
  const isAnnouncementsPage = pathname === "/announcements";
  // the Trade page only: the Traders pages ("/traders") keep the floating card
  const isTradePage = matchPath(pathname, { path: "/trade/:tradeType?", exact: true }) !== null;
  const [isScrolled, setIsScrolled] = useState(false);
  const { isVisible: isAppUpdateVisible, dismiss: dismissAppUpdate, applyUpdate, reportShown } = useAppUpdateBanner();
  const appUpdate: TopRightMessage | undefined = isAppUpdateVisible
    ? {
        key: "app-update",
        node: <AppUpdateCard onShow={reportShown} onClose={dismissAppUpdate} onReload={applyUpdate} />,
      }
    : undefined;
  const uiFlagEvents = useUiFlagEvents();
  const wrappedAnnouncement = useWrappedAnnouncement();
  const wrappedMessages: TopRightMessage[] = wrappedAnnouncement.isVisible
    ? [{ key: WRAPPED_MESSAGE_KEY, node: <WrappedAnnouncement onDismiss={wrappedAnnouncement.dismiss} /> }]
    : [];
  // the floating card shows the first Solana message; the Trade page places get the same two lists
  const solanaUrgent = uiFlagEvents.filter(isOutageWarning).map(toUiFlagEventMessage);
  const solanaNews = wrappedMessages.concat(
    appUpdate ? [appUpdate] : NO_MESSAGES,
    uiFlagEvents.filter((event) => !isOutageWarning(event)).map(toUiFlagEventMessage)
  );
  const solanaMessages = [...solanaUrgent, ...solanaNews];

  useEffect(() => {
    setIsScrolled(false);
  }, [pathname]);

  useEffect(() => {
    const onScroll = (e: Event) => {
      const target = e.target;
      if (target instanceof HTMLElement) {
        // the capture-phase listener catches every scrollable element; only the page wrapper
        // (data-page-scroller) should move the toast, not inner widgets
        if (!target.hasAttribute("data-page-scroller")) return;
        setIsScrolled(target.scrollTop > 60);
      } else {
        setIsScrolled(window.scrollY > 60);
      }
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, []);

  return (
    <div
      className={cx(
        "pointer-events-none fixed right-[calc(14px+var(--safe-area-inset-right))] top-[calc(56px+var(--safe-area-inset-top))] z-[801] transition-transform duration-200 will-change-transform",
        isScrolled && "-translate-y-[40px]"
      )}
      data-qa="whats-new-toast-container"
    >
      <div className="flex w-[400px] max-w-[calc(100vw-28px)] flex-col">
        {isSolanaNetwork(networkId) ? (
          <MessagePlacements
            isTradePage={isTradePage}
            hasAnnouncementsItem={false}
            toastMessage={solanaMessages[0]}
            urgent={solanaUrgent}
            news={solanaNews}
          />
        ) : (
          <EvmAnnouncementToasts
            isTradePage={isTradePage}
            isAnnouncementsPage={isAnnouncementsPage}
            appUpdate={appUpdate}
            uiFlagEvents={uiFlagEvents}
            wrappedMessages={wrappedMessages}
            isWrappedLoading={wrappedAnnouncement.isLoading}
          />
        )}
      </div>
    </div>
  );
}

function AppUpdateCard({
  onShow,
  onClose,
  onReload,
}: {
  onShow: () => void;
  onClose: () => void;
  onReload: () => void;
}) {
  const footerLink = useMemo(() => ({ text: APP_UPDATE_RELOAD_LABEL, onClick: onReload }), [onReload]);

  useEffect(() => {
    onShow();
  }, [onShow]);

  return (
    <AnnouncementBanner
      className="pointer-events-auto"
      variant="info"
      headerLabel={<Trans>Update available</Trans>}
      headerIcon="info"
      onClose={onClose}
      footerLink={footerLink}
    >
      <Trans>A new version of GMX is ready. Reload when you are done to switch to it.</Trans>
    </AnnouncementBanner>
  );
}

/**
 * On the Trade page nothing floats over trading: news goes to the side menu card on computers (side menu shown)
 * and to a strip under the market row on phones and tablets; outage warnings and funds notices go to a bar
 * under the market row on every screen, and on phones they come before news (one strip at a time).
 * Other pages keep the floating top-right card.
 */
function MessagePlacements({
  isTradePage,
  hasAnnouncementsItem,
  toastMessage,
  urgent,
  news,
}: {
  isTradePage: boolean;
  /** The side menu has Announcements, where a hidden menu card shows as a dot (the Solana menu doesn't) */
  hasAnnouncementsItem: boolean;
  toastMessage: TopRightMessage | undefined;
  urgent: TopRightMessage[];
  news: TopRightMessage[];
}) {
  const newsTester = useNewsTester(); // rewards-tester
  if (newsTester) ({ toastMessage, urgent, news } = { toastMessage: undefined, ...newsTester }); // rewards-tester
  const isSideMenuShown = useMedia(`(min-width: ${BREAKPOINTS.tablet}px)`);
  const menuTarget = useNewsSlotTarget("menu");
  const tradeTarget = useNewsSlotTarget("trade");
  const isMenuNewsHidden = useIsMenuNewsHidden();
  // the Trade page marks its news place; until it is on the page (while the page loads) the floating card stays
  const pageTarget = isTradePage ? tradeTarget : undefined;
  // the side menu already has its own highlighted Wrapped item right above, so its card skips Wrapped
  const menuNews = news.filter((item) => item.key !== WRAPPED_MESSAGE_KEY);
  const menuNewsCount = pageTarget && isSideMenuShown ? menuNews.length : 0;
  // with no Announcements item for the dot, news from a hidden menu card goes to the strip instead
  const isMenuNewsInStrip = isSideMenuShown && isMenuNewsHidden && !hasAnnouncementsItem;

  useEffect(() => {
    setMenuNewsCount(menuNewsCount);
  }, [menuNewsCount]);
  useEffect(() => () => setMenuNewsCount(0), []);

  if (!pageTarget) {
    return <TopRightMessageSlot message={toastMessage} />;
  }

  const isBar = urgent.length > 0;
  const stripNews = !isSideMenuShown ? news : isMenuNewsInStrip ? menuNews : NO_MESSAGES;

  return (
    <>
      {menuTarget && isSideMenuShown && createPortal(<PagedMessages placement="menu" items={menuNews} />, menuTarget)}
      {createPortal(
        <PagedMessages
          key={isBar ? "bar" : "strip"}
          placement={isBar ? "bar" : "strip"}
          items={isBar ? urgent : stripNews}
        />,
        pageTarget
      )}
    </>
  );
}

function PagedMessages({ placement, items }: { placement: AnnouncementPlacement; items: TopRightMessage[] }) {
  // the pager remembers the item shown, so a message that arrives before it doesn't replace it;
  // when the item shown is closed, the one that takes its place shows
  const [shown, setShown] = useState<{ key: string; index: number }>();
  const latestItems = useLatest(items);
  const count = items.length;
  const keyIndex = shown ? items.findIndex((item) => item.key === shown.key) : -1;
  const index = keyIndex >= 0 ? keyIndex : Math.max(0, Math.min(shown?.index ?? 0, count - 1));
  const current = items[index];
  const currentKey = current?.key;
  const boxRef = useRef<HTMLDivElement>(null);
  // the next item is drawn anew, so keyboard focus moves to the same pager button in it
  const pagerFocus = useRef<"prev" | "next">();

  useEffect(() => {
    if (currentKey === undefined) {
      if (shown) setShown(undefined);
    } else if (shown?.key !== currentKey || shown?.index !== index) {
      setShown({ key: currentKey, index });
    }
  }, [currentKey, index, shown]);

  useEffect(() => {
    const button = pagerFocus.current;
    pagerFocus.current = undefined;
    if (button) boxRef.current?.querySelector<HTMLElement>(`[data-pager="${button}"]`)?.focus();
  }, [currentKey]);

  const pager = useMemo(() => {
    if (count < 2) return undefined;
    const show = (nextIndex: number, button: "prev" | "next") => {
      const item = latestItems.current[nextIndex];
      if (!item) return;
      if (boxRef.current?.contains(document.activeElement)) pagerFocus.current = button;
      setShown({ key: item.key, index: nextIndex });
    };
    return {
      index,
      count,
      onPrev: () => show(Math.max(0, index - 1), "prev"),
      onNext: () => show(Math.min(count - 1, index + 1), "next"),
    };
  }, [count, index, latestItems]);
  const placementValue = useMemo(() => ({ placement, pager }), [placement, pager]);

  return (
    <AnnouncementPlacementProvider value={placementValue}>
      <AnimatePresence initial={false}>
        {current && (
          <motion.div
            ref={boxRef}
            key="slot"
            initial={MOTION_INITIAL}
            animate={MOTION_ANIMATE}
            exit={MOTION_EXIT}
            data-qa={`news-${placement}`}
          >
            <div key={current.key}>{current.node}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </AnnouncementPlacementProvider>
  );
}

function TopRightMessageSlot({ message }: { message: TopRightMessage | undefined }) {
  return (
    <AnimatePresence initial={false} mode="wait">
      {message && (
        <motion.div key={message.key} initial={MOTION_INITIAL} animate={MOTION_ANIMATE} exit={MOTION_EXIT}>
          {message.node}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function isOutageWarning(event: ActiveUiFlagEvent) {
  return event.data.variant === "warning" || event.data.variant === "error";
}

function toUiFlagEventMessage(event: ActiveUiFlagEvent): TopRightMessage {
  return {
    key: `ui-flag-${event.data.id}`,
    node: (
      <AnnouncementBanner
        className="pointer-events-auto"
        variant={event.data.variant}
        headerLabel={event.data.title}
        headerIcon="alert"
        onClose={event.dismiss}
      >
        {event.data.content}
      </AnnouncementBanner>
    ),
  };
}
