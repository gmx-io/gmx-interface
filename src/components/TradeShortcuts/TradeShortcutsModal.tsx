import { Trans } from "@lingui/macro";
import type { ReactNode } from "react";
import { useKey } from "react-use";

import { getMarketSearchKeys } from "lib/keyboardShortcuts";
import { sendKeyboardShortcutEvent } from "lib/userAnalytics";

import { KeyCap } from "components/KeyCap/KeyCap";
import Modal from "components/Modal/Modal";

export function TradeShortcutsModal({
  isVisible,
  setIsVisible,
}: {
  isVisible: boolean;
  setIsVisible: (isVisible: boolean) => void;
}) {
  useKey("Escape", () => isVisible && sendKeyboardShortcutEvent("CloseShortcutList"), { options: { capture: true } }, [
    isVisible,
  ]);

  return (
    <Modal
      isVisible={isVisible}
      setIsVisible={setIsVisible}
      label={<Trans>Keyboard shortcuts</Trans>}
      contentClassName="w-[420px]"
      qa="trade-shortcuts-modal"
    >
      <div className="flex flex-col gap-32 text-14">
        <TradeShortcutGroup title={<Trans>Market search</Trans>}>
          <TradeShortcutRow action={<Trans>Open market search</Trans>}>
            <KeyCap>{getMarketSearchKeys()}</KeyCap>
          </TradeShortcutRow>
          <TradeShortcutRow action={<Trans>Move through the market list</Trans>}>
            <KeyCap>↑</KeyCap>
            <KeyCap>↓</KeyCap>
          </TradeShortcutRow>
          <TradeShortcutRow action={<Trans>Open the highlighted market</Trans>}>
            <KeyCap>Enter</KeyCap>
          </TradeShortcutRow>
        </TradeShortcutGroup>
        <TradeShortcutGroup title={<Trans>Positions</Trans>}>
          <TradeShortcutRow action={<Trans>Go to the next open position</Trans>}>
            <KeyCap>]</KeyCap>
          </TradeShortcutRow>
          <TradeShortcutRow action={<Trans>Go to the previous open position</Trans>}>
            <KeyCap>[</KeyCap>
          </TradeShortcutRow>
        </TradeShortcutGroup>
        <TradeShortcutGroup title={<Trans>This list</Trans>}>
          <TradeShortcutRow action={<Trans>Open this list</Trans>}>
            <KeyCap>?</KeyCap>
          </TradeShortcutRow>
          <TradeShortcutRow action={<Trans>Close this list</Trans>}>
            <KeyCap>Esc</KeyCap>
          </TradeShortcutRow>
        </TradeShortcutGroup>
      </div>
    </Modal>
  );
}

function TradeShortcutGroup({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-16">
      <div className="font-medium text-typography-primary">{title}</div>
      <div className="flex flex-col gap-8">{children}</div>
    </div>
  );
}

function TradeShortcutRow({ action, children }: { action: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-16">
      <div className="text-typography-secondary">{action}</div>
      <div className="flex shrink-0 gap-4">{children}</div>
    </div>
  );
}
