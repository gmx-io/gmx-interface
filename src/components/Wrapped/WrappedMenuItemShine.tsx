import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useTheme } from "context/ThemeContext/ThemeContext";
import { usePrefersReducedMotion } from "lib/usePrefersReducedMotion";

import { LIGHT_WAVE_COLORS, playCardWave } from "./wrappedWave";

import "./WrappedMenuItem.css";

const APPEAR_DELAY_MS = 250;
// twice the story step, so it reads as an entrance
const APPEAR_MS = 2800;
const SHINE_DELAY_MS = APPEAR_DELAY_MS + APPEAR_MS * 0.75;
// a band tilted 18° crosses the ring left → right at 35 px a second, then rests 6 s with no light
const SHINE_FROM = -50;
const SHINE_PAST = 60;
const SHINE_SPEED = 35;
const SHINE_REST_MS = 6000;
const SHINE_ALPHA = 0.7;
const TILT = (18 * Math.PI) / 180;
const HEAD = 3;
const TAIL = 40;
const CELL = 3;
const PIXEL = 2;
// the canvas reaches past the item, so pixels on its edge aren't cut
const PAD = 4;
const RING = 1.5;
const RADIUS = 8;
const INSET_Y = 1;
const PILL_STYLE = { top: INSET_Y, bottom: INSET_Y };
// the shine's colour by step, head first: deeper blues on the light theme's white card, light blues on the navy pill
const SHINE_COLORS = {
  light: ["#1a2ee0", "#2d42fc", "#5a6cff", "#8c9bff", "#b7c1ff"],
  dark: ["#c9d6ff", "#95a2fe", "#749eff", "#3b62f6", "#3b62f6"],
};

// pixel centres along the ring's centre line, every CELL px, clockwise from the top-left corner
function getRingPixels(w: number, h: number): [number, number][] {
  const x = RING / 2;
  const y = INSET_Y + RING / 2;
  const rw = w - RING;
  const rh = h - 2 * INSET_Y - RING;
  const r = RADIUS - RING / 2;
  const arc = (Math.PI * r) / 2;
  const parts = [rw - 2 * r, arc, rh - 2 * r, arc, rw - 2 * r, arc, rh - 2 * r, arc];
  const length = parts.reduce((a, b) => a + b, 0);
  const at = (distance: number): [number, number] => {
    let s = distance;
    let i = 0;
    while (i < 7 && s > parts[i]) s -= parts[i++];
    const a = s / r;
    switch (i) {
      case 0:
        return [x + r + s, y];
      case 1:
        return [x + rw - r + r * Math.sin(a), y + r - r * Math.cos(a)];
      case 2:
        return [x + rw, y + r + s];
      case 3:
        return [x + rw - r + r * Math.cos(a), y + rh - r + r * Math.sin(a)];
      case 4:
        return [x + rw - r - s, y + rh];
      case 5:
        return [x + r - r * Math.sin(a), y + rh - r + r * Math.cos(a)];
      case 6:
        return [x, y + rh - r - s];
      default:
        return [x + r - r * Math.cos(a), y + r - r * Math.sin(a)];
    }
  };
  const n = Math.round(length / CELL);
  return Array.from({ length: n }, (_, k) => at((k * length) / n));
}

// how lit a pixel is with the band's centre at c: 1 at the head, fading behind in 5 steps
function getShine(px: number, py: number, c: number, h: number) {
  const d = (px - c) * Math.cos(TILT) + (py - h / 2) * Math.sin(TILT);
  const lit = d > 0 ? 1 - d / HEAD : 1 + d / TAIL;
  return lit <= 0.1 ? 0 : Math.ceil(lit * 5) / 5;
}

/**
 * The Wrapped menu item until it is clicked: the story's wallet pill under the label with a slow pixel shine on its
 * ring. The pill comes in with the story's wave only the first time the item is seen in this browser
 */
export function WrappedMenuItemShine({
  children,
  isIntroSeen,
  onIntroStart,
}: {
  children: ReactNode;
  isIntroSeen: boolean;
  onIntroStart: () => void;
}) {
  const itemRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  // a near-white copy of the item over the menu's own one, shown where the pill is
  const litRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isStill = usePrefersReducedMotion();
  const { theme } = useTheme();
  const [size, setSize] = useState<{ w: number; h: number }>();
  const isVisible = Boolean(size?.w && size.h);
  // read when the wave or a shine frame starts, so marking the intro seen or switching the theme doesn't restart them
  const latestRef = useRef({ isIntroSeen, onIntroStart, theme });
  latestRef.current = { isIntroSeen, onIntroStart, theme };

  // the copy can't take focus or clicks (React 18 has no inert prop)
  useLayoutEffect(() => {
    litRef.current?.setAttribute("inert", "");
  }, []);

  useLayoutEffect(() => {
    const el = itemRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      setSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // the entrance, once per browser: the hidden desktop menu on a phone (no size) doesn't use it up
  useLayoutEffect(() => {
    const back = backRef.current;
    const pill = pillRef.current;
    const lit = litRef.current;
    if (!back || !pill || !lit || isStill || !isVisible || latestRef.current.isIntroSeen) return;
    const mirror = () => {
      for (const prop of ["mask-image", "-webkit-mask-image"]) {
        const value = pill.style.getPropertyValue(prop);
        if (value) lit.style.setProperty(prop, value);
        else lit.style.removeProperty(prop);
      }
      lit.style.opacity = pill.style.opacity;
    };
    pill.style.opacity = "0";
    mirror();
    let stop: (() => void) | undefined;
    let frame = 0;
    const timer = window.setTimeout(() => {
      latestRef.current.onIntroStart();
      const ghost = document.createElement("div");
      ghost.style.cssText = "position:absolute;inset:0;pointer-events:none";
      back.appendChild(ghost);
      pill.style.opacity = "";
      const follow = () => {
        mirror();
        frame = requestAnimationFrame(follow);
      };
      follow();
      stop = playCardWave(
        back,
        pill,
        ghost,
        { shape: "sweep", angle: 90 },
        () => {
          cancelAnimationFrame(frame);
          mirror();
        },
        APPEAR_MS,
        latestRef.current.theme === "dark" ? undefined : LIGHT_WAVE_COLORS
      );
    }, APPEAR_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      stop?.();
      pill.style.opacity = "";
      mirror();
    };
  }, [isStill, isVisible]);

  // the pixel shine: drawn only while the band crosses the item, idle during the rest
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size || !isVisible || isStill) return;
    const { w, h } = size;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round((w + 2 * PAD) * dpr);
    canvas.height = Math.round((h + 2 * PAD) * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const pixels = getRingPixels(w, h).map(([px, py]) => ({
      px,
      py,
      x: Math.round(px - PIXEL / 2),
      y: Math.round(py - PIXEL / 2),
    }));
    const lapMs = ((w - SHINE_FROM + SHINE_PAST) / SHINE_SPEED) * 1000;
    let frame = 0;
    let timer = 0;
    const clear = () => {
      ctx.setTransform(dpr, 0, 0, dpr, PAD * dpr, PAD * dpr);
      ctx.clearRect(-PAD, -PAD, w + 2 * PAD, h + 2 * PAD);
    };
    const lap = () => {
      const start = performance.now();
      const tick = (now: number) => {
        const elapsed = now - start;
        clear();
        if (elapsed >= lapMs) {
          timer = window.setTimeout(lap, SHINE_REST_MS);
          return;
        }
        const c = SHINE_FROM + (elapsed / 1000) * SHINE_SPEED;
        const ramp = SHINE_COLORS[latestRef.current.theme];
        for (const p of pixels) {
          const lit = getShine(p.px, p.py, c, h);
          if (!lit) continue;
          ctx.fillStyle = ramp[Math.round((1 - lit) * 5)] || ramp[4];
          ctx.globalAlpha = lit * SHINE_ALPHA;
          ctx.fillRect(p.x, p.y, PIXEL, PIXEL);
        }
        ctx.globalAlpha = 1;
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    timer = window.setTimeout(lap, latestRef.current.isIntroSeen ? 0 : SHINE_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [isStill, isVisible, size]);

  const canvasStyle = useMemo(
    () => size && { left: -PAD, top: -PAD, width: size.w + 2 * PAD, height: size.h + 2 * PAD },
    [size]
  );

  return (
    <div ref={itemRef} className="wrapped-shine-item relative">
      <div ref={backRef} aria-hidden className="pointer-events-none absolute inset-0 z-0">
        <div ref={pillRef} className="wrapped-shine-pill absolute inset-x-0" style={PILL_STYLE} />
      </div>
      <div className="relative z-[1]">{children}</div>
      <div ref={litRef} aria-hidden className="wrapped-shine-lit pointer-events-none absolute inset-0 z-[1]">
        {children}
      </div>
      {canvasStyle && (
        <canvas ref={canvasRef} aria-hidden className="pointer-events-none absolute z-[2]" style={canvasStyle} />
      )}
    </div>
  );
}
