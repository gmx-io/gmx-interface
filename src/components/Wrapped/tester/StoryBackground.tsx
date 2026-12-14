// Wrapped prototype (design review only): the card's moving GMX background (one canvas, drawn by bgWorker).
// The canvas keeps its last frame while the next card's first frame is drawn, so cards cut cleanly.
import cx from "classnames";
import { RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { usePrefersReducedMotion } from "lib/usePrefersReducedMotion";

import bgUrl from "./assets/story-bg-a.jpg";
import { isFigmaCapture, isStillShot } from "./capture";
import { CardBg } from "./storyBg";

const PLACEHOLDER_DIM = { a: 0.8, b: 0.72, c: 0.6 };
// 2026-12-10 Figma design reference: two blurred near-black ovals behind the content, a wide one at 40%
// and a tall one at 10%, so the middle goes to dark navy and the blue picture stays at the top and the corners.
// Sizes are the reference's, as a share of the 390 x 844 card; Figma layer blur 44 = CSS blur 22.
const CENTRE_DARK = [
  { width: "181%", height: "47%", opacity: 0.4 },
  { width: "117%", height: "77.6%", opacity: 0.1 },
];

// 2026-12-10 design review, after removing the ovals: "more darker bg, especially in the center", then "add more darker colors
// from the palette". One smooth radial shade in the palette's dark colours over the moving picture (in Figma: a rectangle
// with the radial colour style "Wrapped/Centre shade").
// a (picked in design review, default): Deep Cobalt #101629 in the middle, fading through Midnight Ink #08134E, the edges keep their blue
// b: Obsidian #020202 core, then Deep Cobalt and Midnight Ink, and the edges get a Midnight Ink tint too
export type CentreShade = "off" | "a" | "b";
type ShadeStop = [offset: number, rgb: string, alpha: number];
// one spec for the screen (CSS) and the saved share image (canvas); radii are a share of the card's width and height
const CENTRE_SHADE: Record<Exclude<CentreShade, "off">, { rx: number; ry: number; cy: number; stops: ShadeStop[] }> = {
  a: {
    rx: 1,
    ry: 0.6,
    cy: 0.47,
    stops: [
      [0, "16, 22, 41", 0.95],
      [0.55, "8, 19, 78", 0.75],
      [1, "8, 19, 78", 0],
    ],
  },
  b: {
    rx: 1,
    ry: 0.62,
    cy: 0.47,
    stops: [
      [0, "2, 2, 2", 0.85],
      [0.35, "16, 22, 41", 0.85],
      [0.7, "8, 19, 78", 0.7],
      [1, "8, 19, 78", 0.45],
    ],
  },
};

function centreShadeCss(shade: Exclude<CentreShade, "off">) {
  const { rx, ry, cy, stops } = CENTRE_SHADE[shade];
  const colours = stops.map(([offset, rgb, alpha]) => `rgba(${rgb}, ${alpha}) ${offset * 100}%`).join(", ");
  return `radial-gradient(ellipse ${rx * 100}% ${ry * 100}% at 50% ${cy * 100}%, ${colours})`;
}

// the saved share image gets the same shade, so it matches the screen
export function paintCentreShade(ctx: CanvasRenderingContext2D, width: number, height: number, shade: CentreShade) {
  if (shade === "off") return;
  const { rx, ry, cy, stops } = CENTRE_SHADE[shade];
  ctx.save();
  ctx.translate(width / 2, height * cy);
  ctx.scale(rx * width, ry * height);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  stops.forEach(([offset, rgb, alpha]) => gradient.addColorStop(offset, `rgba(${rgb}, ${alpha})`));
  ctx.fillStyle = gradient;
  ctx.fillRect(-0.5 / rx, -cy / ry, 1 / rx, 1 / ry);
  ctx.restore();
}

// 2026-12-14 design review "switch faster between steps": 400 ms (was 800 ms)
const BG_FADE_MS = 400;
// carousel: how often the main card's moving background is copied for its faint copy (the one that leaves on a turn)
const RING_FRAME_EVERY_MS = 500;

// 2026-12-14 carousel, design review: "when the main card goes down I see for a second very hard color switching". Every faint
// card shows its own card's background (it showed one shared picture of the main card, which switched to the next
// card's colours mid-move). `looks` are drawn ahead as stills; while a story card is in the middle (`frameKey`) its
// live frame is copied now and then, so the copy that leaves carries the frame it left on.
export type RingPictures = {
  looks: { key: string; bg: CardBg }[];
  frameKey?: string;
  // the card is swinging in from the side (its faint copy showed its own colours, so its look switches at once)
  isTurning?: boolean;
  onPicture: (key: string, url: string) => void;
};

export function StoryBackground({
  bg,
  isPaused,
  backdropRef,
  isCentreDark,
  centreShade = "off",
  onSnapshot,
  onReady,
  ring,
}: {
  bg: CardBg;
  isPaused: boolean;
  backdropRef?: RefObject<HTMLDivElement>;
  isCentreDark?: boolean;
  centreShade?: CentreShade;
  // 2026-12-14 carousel: a picture of the current frame, for the faint cards beside the main one
  onSnapshot?: (url: string) => void;
  // 2026-12-14 preload: the first frame is drawn (the story's first screen waits for it, preload.ts)
  onReady?: () => void;
  ring?: RingPictures;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [hasFrame, setHasFrame] = useState(false);
  // shot mode: the frame as a picture (Figma can't read a canvas drawn by a worker)
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const isStill = usePrefersReducedMotion();
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const ringRef = useRef(ring);
  ringRef.current = ring;

  // canvases are made here (not in JSX) because a canvas can be handed to a worker only once
  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof OffscreenCanvas === "undefined") {
      // no drawn background here (the placeholder stays): nothing to wait for
      onReadyRef.current?.();
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 size-full [image-rendering:pixelated]";
    host.appendChild(canvas);
    let mirrorCanvas: HTMLCanvasElement | null = null;
    const backdrop = backdropRef?.current;
    if (backdrop) {
      mirrorCanvas = document.createElement("canvas");
      mirrorCanvas.className = "absolute inset-0 size-full";
      backdrop.appendChild(mirrorCanvas);
    }
    const worker = new Worker(new URL("./bgWorker.ts", import.meta.url), { type: "module" });
    let mirrorImg: HTMLImageElement | null = null;
    let snapshotTimer: number | undefined;
    const toDataUrl = (blob: Blob) =>
      new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
      });
    worker.onmessage = (event: MessageEvent<{ type: string; blob?: Blob; mirrorBlob?: Blob; key?: string }>) => {
      if (event.data.type === "picture" && event.data.blob && event.data.key) {
        const { blob, key } = event.data;
        // shot mode keeps pictures as data URLs (Figma reads those); otherwise a blob URL, decoded before it's handed
        // over, so a card that switches to it shows it on the very next frame
        if (isStillShot) {
          void toDataUrl(blob).then((url) => ringRef.current?.onPicture(key, url));
          return;
        }
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.src = url;
        img
          .decode()
          .catch(() => undefined)
          .then(() => {
            if (ringRef.current) ringRef.current.onPicture(key, url);
            else URL.revokeObjectURL(url);
          });
        return;
      }
      if (event.data.type === "ready") {
        setHasFrame(true);
        // the worker's frame reaches the screen a frame or two after its message: wait for it, so the first screen
        // never starts on the bare ground
        requestAnimationFrame(() => requestAnimationFrame(() => onReadyRef.current?.()));
        if (isStillShot) {
          window.clearTimeout(snapshotTimer);
          snapshotTimer = window.setTimeout(() => worker.postMessage({ type: "snapshot" }), 250);
        }
      }
      if (event.data.type === "snapshot" && event.data.blob) {
        const { blob, mirrorBlob } = event.data;
        void toDataUrl(blob).then((url) => {
          setSnapshot(url);
          onSnapshotRef.current?.(url);
          canvas.style.display = "none";
        });
        if (mirrorBlob && backdrop && mirrorCanvas) {
          const mirrorEl = mirrorCanvas;
          void toDataUrl(mirrorBlob).then((url) => {
            mirrorImg?.remove();
            mirrorImg = document.createElement("img");
            mirrorImg.alt = "";
            mirrorImg.src = url;
            mirrorImg.className = "absolute inset-0 size-full";
            backdrop.appendChild(mirrorImg);
            mirrorEl.style.display = "none";
          });
        }
      }
      if (event.data.type === "stats")
        (window as unknown as { __wrappedBgStats?: unknown }).__wrappedBgStats = event.data;
    };
    const offscreen = canvas.transferControlToOffscreen();
    const offMirror = mirrorCanvas?.transferControlToOffscreen();
    if (offMirror) {
      offMirror.width = 60;
      offMirror.height = 107;
    }
    worker.postMessage(
      { type: "init", canvas: offscreen, mirror: offMirror },
      offMirror ? [offscreen, offMirror] : [offscreen]
    );
    workerRef.current = worker;
    return () => {
      window.clearTimeout(snapshotTimer);
      worker.terminate();
      workerRef.current = null;
      canvas.remove();
      mirrorCanvas?.remove();
      mirrorImg?.remove();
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

  // 2026-12-14 design review (A · soft cross-fade): a new card's look fades in over the old one; the first look,
  // a resize, still shots and reduced motion switch straight away
  const lastBg = useRef<CardBg | null>(null);
  useEffect(() => {
    if (!size || !workerRef.current) return;
    const scale = bg.style === "experiment" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const isNewLook = lastBg.current !== null && lastBg.current !== bg;
    lastBg.current = bg;
    const fadeMs = isNewLook && !isStillShot ? BG_FADE_MS : 0;
    const frameKey = ringRef.current?.frameKey;
    const cut = Boolean(ringRef.current?.isTurning);
    workerRef.current.postMessage({
      type: "start",
      bg,
      width: size.width,
      height: size.height,
      isStill,
      scale,
      fadeMs,
      // carousel turn: the card flies in from the side in its own colours (its faint copy showed them), so its look
      // switches at once; only the blurred backdrop behind it fades
      cut,
      frameKey,
      framesEveryMs: frameKey && !isStill && !isStillShot ? RING_FRAME_EVERY_MS : 0,
    });
  }, [bg, size, isStill]);

  // carousel: every card's look as a still, at the card's size (each is drawn once; the worker skips ones it has sent).
  // They start a second after the first frame, so the opening screen's background never waits for them.
  const ringLooks = ring?.looks;
  useEffect(() => {
    const worker = workerRef.current;
    if (!size || !worker || !hasFrame || !ringLooks?.length) return;
    // the worker uses the scale only for the Experiment style, as for the main card
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const timer = window.setTimeout(
      () => worker.postMessage({ type: "stills", looks: ringLooks, width: size.width, height: size.height, scale }),
      isStillShot ? 0 : 1000
    );
    return () => window.clearTimeout(timer);
  }, [ringLooks, size, hasFrame]);

  useEffect(() => {
    workerRef.current?.postMessage({ type: isPaused ? "pause" : "resume" });
  }, [isPaused]);

  return (
    <div
      ref={hostRef}
      className={cx(
        "pointer-events-none absolute inset-0 overflow-hidden",
        bg.tone === "night" ? "bg-[#08134E]" : "bg-[#1f35c9]"
      )}
    >
      {/* look A as a placeholder until the first frame is drawn */}
      {/* night: the plain dark base is closer to the first frame than the light look-A picture */}
      {!hasFrame && bg.tone !== "night" && (
        <img
          src={bgUrl}
          alt=""
          className="absolute inset-0 size-full object-cover"
          // the darker tones dim the placeholder too, so the first frame doesn't flash lighter
          style={{
            filter: bg.tone && bg.tone !== "before" ? `brightness(${PLACEHOLDER_DIM[bg.tone]})` : undefined,
          }}
        />
      )}
      {snapshot && <img src={snapshot} alt="" className="absolute inset-0 size-full [image-rendering:pixelated]" />}
      {/* Figma capture: the ovals are added in Figma as blurred ellipses (editable), like the designer's reference */}
      {isCentreDark &&
        !isFigmaCapture &&
        CENTRE_DARK.map(({ width, height, opacity }) => (
          <div
            key={width}
            className="absolute left-1/2 top-[47%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] bg-[#020202] blur-[22px]"
            style={{ width, height, opacity }}
          />
        ))}
      {/* Figma capture: the shade is put back in Figma as a rectangle with the "Wrapped/Centre shade" style */}
      {centreShade !== "off" && !isFigmaCapture && (
        <div className="absolute inset-0" style={{ backgroundImage: centreShadeCss(centreShade) }} />
      )}
    </div>
  );
}
