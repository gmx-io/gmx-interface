import { useEffect, useSyncExternalStore } from "react";

type ShortcutListState = { isAvailable: boolean; isVisible: boolean };

let state: ShortcutListState = { isAvailable: false, isVisible: false };
const listeners = new Set<() => void>();

function update(next: Partial<ShortcutListState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function getState() {
  return state;
}

export function setShortcutListVisible(isVisible: boolean) {
  update({ isVisible });
}

export function useShortcutList() {
  return useSyncExternalStore(subscribe, getState);
}

// The trade page owns the shortcut list. While it is on screen, the Settings window can open the list too.
export function useProvideShortcutList() {
  useEffect(() => {
    update({ isAvailable: true });

    return () => update({ isAvailable: false, isVisible: false });
  }, []);
}
