// Prototype of GMX Wrapped 2026 for design review only (never merged). Shows on dev and preview builds, never on gmx.io.
import { useEffect } from "react";
import { useLocation } from "react-router-dom";

import { isDevelopment } from "config/env";

import { shot, SHOT_WISH_TEXT } from "./capture";
import { useWrappedState, wrapped } from "./store";
import { StoryOverlay } from "./StoryOverlay";
import { WrappedTesterPanel } from "./TesterPanel";

export { useWrappedTopRightMessages, WrappedNavEntry } from "./Entry";

function WrappedRootInner() {
  const { isOpen } = useWrappedState();
  const { pathname } = useLocation();

  // a shared link opens the story frame with the "shared with you" card
  useEffect(() => {
    if (pathname === "/wrapped") wrapped.open("link");
  }, [pathname]);

  // shot mode (Figma capture): jump straight to one screen
  useEffect(() => {
    if (!shot) return;
    wrapped.setSettings({ isPanelOpen: false, ...shot.settings });
    if (shot.state === "thanks") wrapped.saveWish(SHOT_WISH_TEXT);
    else wrapped.resetWish();
    if (shot.screen === "app") {
      wrapped.resetEntry();
      return;
    }
    wrapped.open(shot.screen === "shared" ? "link" : "app");
  }, []);

  return (
    <>
      {isOpen && <StoryOverlay />}
      {!isOpen && !shot && <WrappedTesterPanel />}
    </>
  );
}

export function WrappedRoot() {
  if (!isDevelopment()) return null;
  // for local screenshot scripts
  (window as unknown as { __wrappedTester?: typeof wrapped }).__wrappedTester = wrapped;
  return <WrappedRootInner />;
}
