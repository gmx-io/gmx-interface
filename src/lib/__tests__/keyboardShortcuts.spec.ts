import { afterEach, expect, it, vi } from "vitest";

import { getMarketSearchKeys, getTradeShortcut, type TradeShortcut } from "../keyboardShortcuts";

type KeyCase = KeyboardEventInit & {
  name: string;
  platform?: string;
  field?: string;
  expected: TradeShortcut | undefined;
};

const WINDOWS = "Win32";
const MAC = "MacIntel";
const CTRL = { ctrlKey: true };
const CMD = { metaKey: true };
const ALT = { altKey: true };
const SHIFT = { shiftKey: true };

afterEach(() => vi.unstubAllGlobals());

it.each<KeyCase>([
  { name: "]", key: "]", code: "BracketRight", expected: "NextPosition" },
  { name: "[", key: "[", code: "BracketLeft", expected: "PreviousPosition" },
  { name: "?", key: "?", code: "Slash", ...SHIFT, expected: "OpenShortcutList" },
  { name: "Ctrl+K", key: "k", code: "KeyK", ...CTRL, expected: "OpenMarketSearch" },
  { name: "Ctrl+K with Caps Lock", key: "K", code: "KeyK", ...CTRL, expected: "OpenMarketSearch" },
  { name: "Cmd+K on Mac", platform: MAC, key: "k", code: "KeyK", ...CMD, expected: "OpenMarketSearch" },

  { name: "] on a Russian layout", key: "ъ", code: "BracketRight", expected: "NextPosition" },
  { name: "[ on a Russian layout", key: "х", code: "BracketLeft", expected: "PreviousPosition" },
  { name: "Ctrl+K on a Russian layout", key: "л", code: "KeyK", ...CTRL, expected: "OpenMarketSearch" },
  { name: "[ on a German layout", key: "[", code: "Digit8", ...CTRL, ...ALT, expected: "PreviousPosition" },
  { name: "[ on a German Mac layout", platform: MAC, key: "[", code: "Digit5", ...ALT, expected: "PreviousPosition" },
  { name: "ü in the place of [", key: "ü", code: "BracketLeft", expected: undefined },
  { name: "Option+] on Mac", platform: MAC, key: "‘", code: "BracketRight", ...ALT, expected: undefined },

  { name: "Ctrl+K on Mac", platform: MAC, key: "k", code: "KeyK", ...CTRL, expected: undefined },
  { name: "Ctrl+Shift+K", key: "K", code: "KeyK", ...CTRL, ...SHIFT, expected: undefined },
  { name: "Ctrl+Alt+K", key: "k", code: "KeyK", ...CTRL, ...ALT, expected: undefined },
  { name: "Shift+] on a Russian layout", key: "Ъ", code: "BracketRight", ...SHIFT, expected: undefined },
  { name: "Cmd+] on Mac", platform: MAC, key: "]", code: "BracketRight", ...CMD, expected: undefined },
  { name: "Ctrl+]", key: "]", code: "BracketRight", ...CTRL, expected: undefined },

  { name: "] in a text field", field: "input", key: "]", code: "BracketRight", expected: undefined },
  { name: "? in a text area", field: "textarea", key: "?", code: "Slash", ...SHIFT, expected: undefined },
  { name: "Ctrl+K in a text field", field: "input", key: "k", code: "KeyK", ...CTRL, expected: "OpenMarketSearch" },
])("$name → $expected TRD-368", ({ platform = WINDOWS, field = "div", expected, ...keys }) => {
  vi.stubGlobal("navigator", { platform });
  const target = document.createElement(field);
  const event = new KeyboardEvent("keydown", keys);
  target.dispatchEvent(event);

  expect(getTradeShortcut(event)).toBe(expected);
});

it.each([
  { platform: MAC, expected: "⌘+K" },
  { platform: WINDOWS, expected: "Ctrl+K" },
])("market search key cap on $platform → $expected", ({ platform, expected }) => {
  vi.stubGlobal("navigator", { platform });

  expect(getMarketSearchKeys()).toBe(expected);
});
