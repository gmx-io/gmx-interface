import { useEffect } from "react";
import { useLatest } from "react-use";

import { getTradeShortcut, isPositionShortcut, type TradeShortcut } from "lib/keyboardShortcuts";
import { sendKeyboardShortcutEvent } from "lib/userAnalytics";
import { walletRequestTracker } from "lib/wallets/walletRequestTracker";

import { hasOpenList, hasOpenModal, isComposingKey } from "components/Modal/useModalKeyboard";

export function useTradeShortcuts(handlers: Partial<Record<TradeShortcut, () => void>>) {
  const latestHandlers = useLatest(handlers);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const shortcut = getTradeShortcut(event);
      const handler = shortcut && latestHandlers.current[shortcut];

      if (!handler || event.defaultPrevented || isComposingKey(event)) return;

      event.preventDefault();

      if (event.repeat || hasOpenModal() || walletRequestTracker.hasPending()) return;

      if (isPositionShortcut(event) && !hasOpenList()) {
        document.querySelector<HTMLElement>(":focus:not(iframe)")?.blur();
      }

      handler();
      sendKeyboardShortcutEvent(shortcut);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [latestHandlers]);
}
