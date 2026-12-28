export type TradeShortcut = "OpenMarketSearch" | "NextPosition" | "PreviousPosition" | "OpenShortcutList";

const SHORTCUT_BY_KEY: Partial<Record<string, TradeShortcut>> = {
  "]": "NextPosition",
  "[": "PreviousPosition",
  "?": "OpenShortcutList",
};

const LATIN_KEY_BY_CODE: Partial<Record<string, string>> = {
  BracketRight: "]",
  BracketLeft: "[",
  KeyK: "k",
};

const LAST_LATIN_CHARACTER = "\u024f";

const TEXT_FIELD =
  'input:not([type="checkbox"], [type="radio"], [type="range"]), textarea, select, [contenteditable]:not([contenteditable="false"])';

const CHART_DIALOG = "[data-dialog-name]";

function getIsMac() {
  return /^(Mac|iP)/.test(window.navigator.platform);
}

export function getMarketSearchKeys() {
  return getIsMac() ? "Cmd+K" : "Ctrl+K";
}

function isTextField(target: EventTarget | null) {
  return Boolean((target as Element | null)?.closest?.(TEXT_FIELD));
}

function getLatinKey({ key, code, altKey, shiftKey }: KeyboardEvent) {
  const isNonLatinLayout = !altKey && !shiftKey && key > LAST_LATIN_CHARACTER;

  return (isNonLatinLayout && LATIN_KEY_BY_CODE[code]) || key;
}

export function getTradeShortcut(event: KeyboardEvent): TradeShortcut | undefined {
  const { ctrlKey, metaKey, altKey, shiftKey } = event;
  const key = getLatinKey(event);

  if (key === "k" || key === "K") {
    const isCommandPressed = getIsMac() ? metaKey && !ctrlKey : ctrlKey && !metaKey;

    return isCommandPressed && !altKey && !shiftKey ? "OpenMarketSearch" : undefined;
  }

  const isAltGraph = ctrlKey && altKey;

  if (metaKey || (ctrlKey && !isAltGraph) || isTextField(event.target)) {
    return undefined;
  }

  return SHORTCUT_BY_KEY[key];
}

export function isPositionShortcut(event: KeyboardEvent) {
  const shortcut = getTradeShortcut(event);

  return shortcut === "NextPosition" || shortcut === "PreviousPosition";
}

export function forwardTradeShortcutFromChart(event: KeyboardEvent) {
  const { document: chartDocument } = event.currentTarget as Window;
  const shortcut = getTradeShortcut(event);
  const isHiddenByChart = Boolean(chartDocument.fullscreenElement) && !isPositionShortcut(event);

  if (!shortcut || isHiddenByChart || chartDocument.querySelector(CHART_DIALOG)) {
    return;
  }

  const pageEvent = new KeyboardEvent("keydown", event);
  window.dispatchEvent(pageEvent);

  if (pageEvent.defaultPrevented) {
    event.preventDefault();

    if (shortcut === "OpenShortcutList") window.focus();
  }
}
