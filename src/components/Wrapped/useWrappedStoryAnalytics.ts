import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getWrappedNonTraderViewData, sendWrappedAction, WrappedPassTracker } from "domain/wrapped/wrappedAnalytics";
import type { WrappedSlide } from "domain/wrapped/wrappedStory";
import type { WrappedPopulation, WrappedShareMethod } from "lib/userAnalytics/types";

import type { WrappedScreen } from "./WrappedStory";

type Params = {
  screen: WrappedScreen;
  slides: WrappedSlide[];
  population: WrappedPopulation | undefined;
  /** the story starts over for another wallet */
  address: string | undefined;
  index: number;
};

export function useWrappedStoryAnalytics({ screen, slides, population, address, index }: Params) {
  const slidesKey = slides.map((slide) => `${slide.kind}:${slide.isGuess}`).join();
  const tracker = useMemo(
    () => (population ? new WrappedPassTracker(slides, population) : undefined),
    // a refetch gives new slide objects; the tracker keeps its pass while the story stays the same
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [address, population, slidesKey]
  );
  const trackerRef = useRef(tracker);
  trackerRef.current = tracker;
  const [passKey, setPassKey] = useState(0);
  const isStory = screen === "story";

  useEffect(() => {
    if (!isStory || !tracker) return;
    for (const data of tracker.viewCard(index)) {
      sendWrappedAction(data);
    }
  }, [index, isStory, passKey, tracker]);

  const isNonTraderViewSent = useRef(false);
  useEffect(() => {
    if (screen !== "noTrades" || !population || isNonTraderViewSent.current) return;
    isNonTraderViewSent.current = true;
    sendWrappedAction(getWrappedNonTraderViewData(population));
  }, [population, screen]);

  useEffect(() => {
    const onPageHide = () =>
      sendWrappedAction(trackerRef.current?.leave("tabClosed"), { instantSend: true, keepalive: true });
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      for (const data of trackerRef.current?.restore() ?? []) {
        sendWrappedAction(data);
      }
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      // the story unmounts on a route change; Close has already sent its own bounce by then
      sendWrappedAction(trackerRef.current?.leave("navigateAway"), { instantSend: true });
    };
  }, []);

  const trackClose = useCallback(() => {
    sendWrappedAction(trackerRef.current?.leave("closeButton"), { instantSend: true });
  }, []);

  const trackReplay = useCallback(() => {
    sendWrappedAction(trackerRef.current?.replay());
    setPassKey((key) => key + 1);
  }, []);

  const trackShareClick = useCallback(() => {
    sendWrappedAction(trackerRef.current?.clickShare(index));
  }, [index]);

  const trackShareMethod = useCallback(
    (method: WrappedShareMethod, hasReferralCode: boolean) => {
      sendWrappedAction(trackerRef.current?.pickShareMethod(index, method, hasReferralCode), { instantSend: true });
    },
    [index]
  );

  return { trackClose, trackReplay, trackShareClick, trackShareMethod };
}
