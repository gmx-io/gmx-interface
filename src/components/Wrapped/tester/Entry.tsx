// Wrapped prototype (design review only): ways into Wrapped from the app (menu item, announcement card).
import type { ComponentType, ReactNode } from "react";

import { isDevelopment } from "config/env";

import { AnnouncementBanner } from "components/AnnouncementBanner/AnnouncementBanner";

import sparkleIcon from "img/sparkle.svg";

import { GlowNavItem } from "./GlowNavItem";
import { useWrappedState, wrapped } from "./store";

export function WrappedGiftIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <rect x="3" y="7.25" width="14" height="3.75" rx="1" />
      <path d="M4.5 11v5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-5" />
      <path d="M10 7.25V17" />
      <path d="M10 7.25C9.4 4.9 8.2 3.4 7 3.6c-1.4.3-1 3 3 3.65Z" />
      <path d="M10 7.25c.6-2.35 1.8-3.85 3-3.65 1.4.3 1 3-3 3.65Z" />
    </svg>
  );
}

type NavItemLike = ComponentType<{
  icon: ReactNode;
  label: ReactNode;
  isCollapsed: boolean | undefined;
  onClick?: () => void;
}>;

// Way in A: an item in the side menu (desktop) and in the phone menu
export function WrappedNavEntry({
  NavItem,
  isCollapsed,
  onMenuItemClick,
}: {
  NavItem: NavItemLike;
  isCollapsed: boolean | undefined;
  onMenuItemClick?: () => void;
}) {
  const { settings, isSeen } = useWrappedState();
  if (!isDevelopment()) return null;
  // 2026-12-16 design review: two looks (Tester "Menu item"). A: gift + blue star, as before. B: "Shine": no star,
  // the wallet pill look, in with the story's pixel step wave, then a pixel trail of light sweeps its ring (GlowNavItem.tsx).
  // anything but A, so a saved older value ("garland") shows B too
  // Once the trader has gone through Wrapped (reached the closing card), every decoration goes: a plain menu item with
  // the line gift, like the others (2026-12-16 design review; Tester "Watched Wrapped")
  const isGlow = !isSeen && settings.menuItem !== "star";
  const isStar = !isSeen && settings.menuItem === "star";
  const item = (
    <NavItem
      icon={<WrappedGiftIcon className="size-20" />}
      label={
        !isStar ? (
          "Wrapped 2026"
        ) : (
          <span className="inline-flex items-center gap-4">
            Wrapped 2026
            <img className="h-10" src={sparkleIcon} alt="" />
          </span>
        )
      }
      isCollapsed={isCollapsed}
      onClick={() => {
        onMenuItemClick?.();
        wrapped.open("app");
      }}
    />
  );
  return isGlow ? <GlowNavItem>{item}</GlowNavItem> : item;
}

// Way in B: Wrapped joins the app's top-right message slot (one message at a time) as a campaign card.
// Priority stays the app's: outage warnings and funds notices first, then campaigns (Wrapped), then What's new.
export function WrappedAnnouncement() {
  return (
    <AnnouncementBanner
      className="pointer-events-auto"
      variant="info"
      headerLabel="GMX Wrapped 2026"
      headerIcon={<WrappedGiftIcon className="size-16" />}
      onClose={wrapped.dismissEntry}
      footerLink={{ text: "Open Wrapped", onClick: () => wrapped.open("app") }}
    >
      Your 2026 on GMX is ready: volume, ranks, trader type and a few guesses
    </AnnouncementBanner>
  );
}

export function useWrappedTopRightMessages(): { key: string; node: ReactNode }[] {
  const { isOpen, settings, isEntryDismissed } = useWrappedState();
  if (!isDevelopment() || isOpen || settings.entry !== "b" || isEntryDismissed) return [];
  return [{ key: "wrapped-2026", node: <WrappedAnnouncement /> }];
}
