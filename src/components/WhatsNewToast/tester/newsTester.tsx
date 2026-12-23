// rewards-tester: LOCAL ONLY preview of the DES-112 news places. Never commit, push or put in a PR.
//
// Add ?newsTester=<mode> to /trade (it sticks for the tab until ?newsTester=off):
//   one      one news item
//   several  four news items: Wrapped, new markets, USDG pools, Update available
//   outage   Service disruption bar + several news
//   funds    Market delistings bar + several news
//   warnings both bars (outage, funds) + several news
//   closing  closing-pools notice with open orders (yellow bar) + several news
//   notice   a team notice without a link first, then several news
//   none     nothing
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";

import { appEventsData } from "config/events";
import type { ClosingPoolsNotice as ClosingPoolsNoticeData } from "domain/synthetics/markets/closingPoolsNotices";

import { AnnouncementBanner } from "components/AnnouncementBanner/AnnouncementBanner";
import { ClosingPoolsNotice } from "components/ClosingPoolsNotice/ClosingPoolsNotice";
import { DelistingBanner } from "components/DelistingExitAnnouncements/DelistingBanner";
import { UsdgPoolsAnnouncement } from "components/UsdgPoolsAnnouncement/UsdgPoolsAnnouncement";
import { WrappedAnnouncement } from "components/Wrapped/WrappedAnnouncement";

import { WhatsNewCard } from "../WhatsNewToast";

// the same shape as the container's messages (kept here, so the PR code exports nothing for the Tester)
type TopRightMessage = { key: string; node: ReactNode };

const STORAGE_KEY = "des112-news-tester";
const RELOAD_LINK = { text: "Reload now", onClick: () => undefined };
const SAMPLE_DELISTING = {
  id: "sample",
  title: "Market delistings",
  bodyText:
    "SAMPLE/USD is being delisted. Close your existing position by 15 Jan 2027, as remaining positions may be auto-closed.",
  markets: ["SAMPLE/USD"],
  link: { text: "Close positions", href: "/trade" },
};
const SAMPLE_CLOSING: ClosingPoolsNoticeData = {
  isClosed: false,
  title: "BTC/USD trading is moving to USDG pools",
  bodyText:
    "The new USDG pools have more room. Your current positions stay open: hold, add margin, reduce or close any time. Adding size is limited now and stops on 15 Jan 2027.",
  ordersCount: 2,
  ordersLeadText: "2 pending orders won't fill after 15 Jan 2027.",
  ordersActionText: "Cancel and re-place them in the USDG pools.",
  ordersMarketAddresses: [],
  seenStages: {},
};
const MODES = ["one", "several", "outage", "funds", "warnings", "closing", "notice", "none"] as const;
type Mode = (typeof MODES)[number];

function readMode(search: string): Mode | undefined {
  const fromUrl = new URLSearchParams(search).get("newsTester");
  if (fromUrl === "off") {
    sessionStorage.removeItem(STORAGE_KEY);
    return undefined;
  }
  if (fromUrl && (MODES as readonly string[]).includes(fromUrl)) {
    sessionStorage.setItem(STORAGE_KEY, fromUrl);
    return fromUrl as Mode;
  }
  const saved = sessionStorage.getItem(STORAGE_KEY);
  return saved && (MODES as readonly string[]).includes(saved) ? (saved as Mode) : undefined;
}

export function useNewsTester(): { urgent: TopRightMessage[]; news: TopRightMessage[] } | undefined {
  const { search } = useLocation();
  const mode = readMode(search);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const dismiss = useCallback((key: string) => setDismissed((list) => [...list, key]), []);

  // local dev only: the local build is older than the live config, which turns the trade button into "Page outdated"
  useEffect(() => {
    if (mode && !localStorage.getItem("required-ui-version")) localStorage.setItem("required-ui-version", "0");
  }, [mode]);

  return useMemo(() => {
    if (!mode) return undefined;

    const newMarkets = appEventsData.find((event) => event.id === "tradfi-batch-2-arbitrum-listing");

    const newsItems: TopRightMessage[] = [
      { key: "wrapped", node: <WrappedAnnouncement onDismiss={() => dismiss("wrapped")} /> },
      ...(newMarkets
        ? [
            {
              key: "whats-new-markets",
              node: <WhatsNewCard card={newMarkets} onDismiss={() => dismiss("whats-new-markets")} />,
            },
          ]
        : []),
      { key: "usdg-pools", node: <UsdgPoolsAnnouncement onDismiss={() => dismiss("usdg-pools")} /> },
      {
        key: "app-update",
        node: (
          <AnnouncementBanner
            variant="info"
            headerLabel="Update available"
            headerIcon="info"
            onClose={() => dismiss("app-update")}
            footerLink={RELOAD_LINK}
          >
            A new version of GMX is ready. Reload when you are done to switch to it.
          </AnnouncementBanner>
        ),
      },
    ];

    const outage: TopRightMessage = {
      key: "ui-flag-outage",
      node: (
        <AnnouncementBanner
          variant="error"
          headerLabel="Service disruption"
          headerIcon="alert"
          onClose={() => dismiss("ui-flag-outage")}
        >
          Trading may be temporarily unavailable. Our team is working to resolve the issue.
        </AnnouncementBanner>
      ),
    };
    const funds: TopRightMessage = {
      key: "delisting-sample",
      node: <DelistingBanner item={SAMPLE_DELISTING} onDismiss={() => dismiss("delisting-sample")} />,
    };

    const notice: TopRightMessage = {
      key: "ui-flag-notice",
      node: (
        <AnnouncementBanner
          variant="info"
          headerLabel="Scheduled upgrade"
          headerIcon="info"
          onClose={() => dismiss("ui-flag-notice")}
        >
          Trading pauses for about 10 minutes at 14:00 UTC while the contracts are upgraded
        </AnnouncementBanner>
      ),
    };
    const closing: TopRightMessage = {
      key: "closing-pools-sample",
      node: <ClosingPoolsNotice notice={SAMPLE_CLOSING} onClose={() => dismiss("closing-pools-sample")} />,
    };

    const byMode: Record<Mode, { urgent: TopRightMessage[]; news: TopRightMessage[] }> = {
      one: { urgent: [], news: newsItems.filter((item) => item.key === "whats-new-markets") },
      several: { urgent: [], news: newsItems },
      outage: { urgent: [outage], news: newsItems },
      funds: { urgent: [funds], news: newsItems },
      warnings: { urgent: [outage, funds], news: newsItems },
      closing: { urgent: [closing], news: newsItems },
      notice: { urgent: [], news: [notice, ...newsItems] },
      none: { urgent: [], news: [] },
    };

    const isKept = (item: TopRightMessage) => !dismissed.includes(item.key);
    return { urgent: byMode[mode].urgent.filter(isKept), news: byMode[mode].news.filter(isKept) };
  }, [mode, dismissed, dismiss]);
}
