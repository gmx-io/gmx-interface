import { RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { usePrefersReducedMotion } from "lib/usePrefersReducedMotion";

import type { WrappedBackgroundMessage } from "./wrappedBackground.worker";
import type { CardBg } from "./wrappedBackgroundRender";

// the card switches in 250 ms, the background drifts over to the next look behind it, so it never cuts
const BG_FADE_MS = 1200;
const MIRROR_SIZE = { width: 60, height: 107 };

/**
 * The card's moving background: one canvas drawn by a worker. It keeps its last frame while the next look's first
 * frame is drawn. `backdropRef` gets a small copy of every frame for the blurred backdrop around the desktop card
 */
export function WrappedBackground({
  bg,
  isPaused,
  backdropRef,
  onReady,
}: {
  bg: CardBg;
  isPaused: boolean;
  backdropRef?: RefObject<HTMLDivElement>;
  onReady?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const isStill = usePrefersReducedMotion();
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  // canvases are made here, not in JSX, because a canvas can be handed to a worker only once
  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof OffscreenCanvas === "undefined" || typeof Worker === "undefined") {
      onReadyRef.current?.();
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 size-full [image-rendering:pixelated]";
    host.appendChild(canvas);
    const backdrop = backdropRef?.current;
    let mirrorCanvas: HTMLCanvasElement | null = null;
    if (backdrop) {
      mirrorCanvas = document.createElement("canvas");
      mirrorCanvas.className = "absolute inset-0 size-full";
      backdrop.appendChild(mirrorCanvas);
    }
    const worker = new Worker(new URL("./wrappedBackground.worker", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ type: string }>) => {
      if (event.data.type === "ready") {
        // the worker's frame reaches the screen a frame or two after its message
        requestAnimationFrame(() => requestAnimationFrame(() => onReadyRef.current?.()));
      }
    };
    worker.onerror = () => onReadyRef.current?.();
    const offscreen = canvas.transferControlToOffscreen();
    const offMirror = mirrorCanvas?.transferControlToOffscreen();
    if (offMirror) {
      offMirror.width = MIRROR_SIZE.width;
      offMirror.height = MIRROR_SIZE.height;
    }
    const init: WrappedBackgroundMessage = { type: "init", canvas: offscreen, mirror: offMirror };
    worker.postMessage(init, offMirror ? [offscreen, offMirror] : [offscreen]);
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
      canvas.remove();
      mirrorCanvas?.remove();
    };
  }, [backdropRef]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => {
      const rect = host.getBoundingClientRect();
      setSize((prev) =>
        prev && Math.round(prev.width) === Math.round(rect.width) && Math.round(prev.height) === Math.round(rect.height)
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // a new card's look fades in over the old one; the first look, a resize and reduced motion switch at once
  const lastBg = useRef<CardBg | null>(null);
  useEffect(() => {
    if (!size || !workerRef.current) return;
    const isNewLook = lastBg.current !== null && lastBg.current !== bg;
    lastBg.current = bg;
    const message: WrappedBackgroundMessage = {
      type: "start",
      bg,
      width: size.width,
      height: size.height,
      isStill,
      scale: Math.min(2, window.devicePixelRatio || 1),
      fadeMs: isNewLook ? BG_FADE_MS : 0,
    };
    workerRef.current.postMessage(message);
  }, [bg, size, isStill]);

  useEffect(() => {
    const message: WrappedBackgroundMessage = { type: isPaused ? "pause" : "resume" };
    workerRef.current?.postMessage(message);
  }, [isPaused]);

  return <div ref={hostRef} className="pointer-events-none absolute inset-0 overflow-hidden bg-[#08134E]" />;
}
