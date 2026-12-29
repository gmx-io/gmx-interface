import cx from "classnames";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Places on the Trade page where the top-right messages render instead of floating over the page:
 * "menu" sits in the side menu under its items, "trade" sits under the market row.
 * The page marks each place with <NewsSlot />; WhatsNewToastContainer renders into it through a portal,
 * so the messages are worked out once for the whole app.
 */
export type NewsSlotName = "menu" | "trade";

type NewsSlotsState = {
  targets: Partial<Record<NewsSlotName, HTMLElement>>;
  menuNewsCount: number;
  isMenuNewsHidden: boolean;
};

let state: NewsSlotsState = { targets: {}, menuNewsCount: 0, isMenuNewsHidden: false };
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setNewsSlotTarget(name: NewsSlotName, element: HTMLElement | null) {
  if ((state.targets[name] ?? null) === element) return;
  state = { ...state, targets: { ...state.targets, [name]: element ?? undefined } };
  emit();
}

export function setMenuNewsCount(count: number) {
  if (state.menuNewsCount === count) return;
  state = { ...state, menuNewsCount: count };
  emit();
}

function setMenuNewsHidden(isHidden: boolean) {
  if (state.isMenuNewsHidden === isHidden) return;
  state = { ...state, isMenuNewsHidden: isHidden };
  emit();
}

export function useNewsSlotTarget(name: NewsSlotName) {
  return useSyncExternalStore(subscribe, () => state.targets[name]);
}

/** How many news items wait for the side menu */
export function useMenuNewsCount() {
  return useSyncExternalStore(subscribe, () => state.menuNewsCount);
}

/** True when the side menu can't show its news card (menu folded, or no room), so Announcements shows a dot */
export function useIsMenuNewsHidden() {
  return useSyncExternalStore(subscribe, () => state.isMenuNewsHidden);
}

export function NewsSlot({ name, className }: { name: NewsSlotName; className?: string }) {
  const ref = useCallback((element: HTMLDivElement | null) => setNewsSlotTarget(name, element), [name]);

  return <div ref={ref} className={className} data-qa={`news-slot-${name}`} />;
}

/**
 * The free space in the side menu between its items and the bottom links.
 * The news card sits at the bottom of it, right above Install app, and shows only when it fits.
 * On short screens it hides and Announcements gets a dot, like a folded menu,
 * so the card never pushes Install app and Settings off the screen.
 */
export function MenuNewsArea({ isCollapsed }: { isCollapsed: boolean }) {
  const areaRef = useRef<HTMLDivElement>(null);
  const [hasRoom, setHasRoom] = useState(true);

  useLayoutEffect(() => {
    const area = areaRef.current;
    const slot = area?.firstElementChild as HTMLElement | null | undefined;
    if (!area || !slot) return;

    // the card stays laid out while hidden (visibility only), so its height can still be measured
    const measure = () => setHasRoom(slot.offsetHeight <= area.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    observer.observe(slot);
    measure();

    return () => observer.disconnect();
  }, [isCollapsed]);

  const isHidden = isCollapsed || !hasRoom;
  useEffect(() => setMenuNewsHidden(isHidden), [isHidden]);
  useEffect(() => () => setMenuNewsHidden(false), []);

  return (
    <div ref={areaRef} className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
      {!isCollapsed && <NewsSlot name="menu" className={cx("pb-8 pt-12 empty:hidden", { invisible: !hasRoom })} />}
    </div>
  );
}
