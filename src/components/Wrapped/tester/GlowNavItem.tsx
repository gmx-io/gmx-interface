// Wrapped prototype (design review only): menu item option B "Shine" (2026-12-16 design review).
// The item has the story's wallet pill look (wrapped.css .wrapped-shine-item): navy fill, the turning 1.5 px blue
// ring, near-white text and icon, with the menu's 8 px corners. The pill (navy fill + ring) appears once with the
// story's step transition (ditherWave.ts › playCardWave, the left → right sweep, 2.8 s, twice the story step so it
// reads as an entrance); the label and icon stay in front the whole time and turn near-white right where the pill
// comes in (a near-white copy of the item on top, masked like the pill) (2026-12-16 design review: the entrance is
// for the blue part and the pixels only).
// Then light sweeps its ring like a shine on a button stroke: a band tilted 18° crosses it left → right at a steady
// 55 px a second, lighting the top and bottom edges together, then the end, looping with no pause. The light is drawn
// as a small trail of square pixels on the ring (2 px, 3 px apart): a white head and a tail that fades over 56 px in
// steps, cooling from light blue to GMX cobalt, so it matches the story's pixel style.
// In the light theme the pill is a white card with GMX blue text and a deeper blue trail (wrapped.css, 2026-12-17
// design review, option A · light card).
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { usePrefersReducedMotion } from "lib/usePrefersReducedMotion";

import { LIGHT_WAVE_COLORS, playCardWave } from "./ditherWave";

import "./wrapped.css";

const APPEAR_DELAY = 250; // ms after the item mounts (page load, phone menu opening)
// twice the story step's 1.4 s, so it reads as an entrance
const APPEAR_MS = 2800;
// the shine starts when the wave has nearly passed
const SHINE_DELAY = APPEAR_DELAY + APPEAR_MS * 0.75;
// the band's centre runs from 50 px before the item to past it, tilted 18°. 2026-12-16 design review (more subtle,
// option A · calmer): 35 px a second (was 55), then a 6 s rest with no light before the next lap
const SHINE_FROM = -50;
const SHINE_PAST = 60; // far enough that the tail clears the item before the rest
const SHINE_SPEED = 35;
const SHINE_REST = 6; // s
const SHINE_ALPHA = 0.7; // the brightest pixel's opacity (was 1)
const TILT = (18 * Math.PI) / 180;
// the trail along the band's direction: a sharp head, then a tail fading out behind it
const HEAD = 3;
const TAIL = 40; // about 13 pixels (was 18)
const CELL = 3; // px between pixels along the ring
const PIXEL = 2; // px, one pixel (1 px gap)
const PAD = 4; // the canvas reaches this far past the item, so ring pixels on its edge aren't cut
const RING = 1.5; // the pill's ring (border) width
const RADIUS = 8; // the menu's rounded-8, as the selected item, not a full pill
const INSET_Y = 1; // the pill is the item's highlighted zone, 1 px inside the button top and bottom

// pixel centres along the ring's centre line, every CELL px, clockwise from the top-left corner's end
function ringPixels(w: number, h: number): [number, number][] {
  // the ring's centre line: half the ring in from the pill's edge
  const x = RING / 2,
    y = INSET_Y + RING / 2,
    rw = w - RING,
    rh = h - 2 * INSET_Y - RING,
    r = RADIUS - RING / 2;
  const arc = (Math.PI * r) / 2;
  const parts = [rw - 2 * r, arc, rh - 2 * r, arc, rw - 2 * r, arc, rh - 2 * r, arc];
  const length = parts.reduce((a, b) => a + b, 0);
  const at = (s: number): [number, number] => {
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

// how lit a pixel is, with the band's centre at c: 1 at the head, fading behind, in 5 steps (0.2 … 1)
export function shineAt(px: number, py: number, c: number, h: number) {
  const d = (px - c) * Math.cos(TILT) + (py - h / 2) * Math.sin(TILT);
  const lit = d > 0 ? 1 - d / HEAD : 1 + d / TAIL;
  return lit <= 0.1 ? 0 : Math.ceil(lit * 5) / 5;
}

export function GlowNavItem({ children }: { children: ReactNode }) {
  const itemRef = useRef<HTMLDivElement>(null);
  // the layer under the label that holds the pill and the wave's pixels
  const backRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  // the near-white copy of the item over the menu's own one, shown where the pill is
  const litRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isStill = usePrefersReducedMotion();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  // the copy can't take focus or clicks (React 18 has no inert prop)
  useLayoutEffect(() => {
    litRef.current?.setAttribute("inert", "");
  }, []);

  useLayoutEffect(() => {
    const el = itemRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width),
        h = Math.round(r.height);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // appear once: the pill is hidden until the wave starts, then revealed behind its band; the near-white copy of
  // the label follows the same mask, so the label turns light exactly where the pill is; the label never hides
  useLayoutEffect(() => {
    const back = backRef.current,
      pill = pillRef.current,
      lit = litRef.current;
    if (!back || !pill || !lit || isStill) return;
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
    let raf = 0;
    const timer = window.setTimeout(() => {
      const ghost = document.createElement("div");
      ghost.style.cssText = "position:absolute;inset:0;pointer-events:none";
      back.appendChild(ghost);
      pill.style.opacity = "";
      const follow = () => {
        mirror();
        raf = requestAnimationFrame(follow);
      };
      follow();
      stop = playCardWave(
        back,
        pill,
        ghost,
        { shape: "sweep", angle: 90 },
        () => {
          cancelAnimationFrame(raf);
          mirror();
        },
        APPEAR_MS,
        // the light theme's white card comes in with a light wave (no dark bar on the light menu)
        document.documentElement.classList.contains("dark") ? undefined : LIGHT_WAVE_COLORS
      );
    }, APPEAR_DELAY);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
      stop?.();
      pill.style.opacity = "";
      mirror();
    };
  }, [isStill]);

  // the pixel shine
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size || isStill) return;
    const { w, h } = size;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round((w + 2 * PAD) * dpr);
    canvas.height = Math.round((h + 2 * PAD) * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const pixels = ringPixels(w, h).map(([px, py]) => ({
      px,
      py,
      x: Math.round(px - PIXEL / 2),
      y: Math.round(py - PIXEL / 2),
    }));
    const span = w - SHINE_FROM + SHINE_PAST;
    const start = performance.now() + SHINE_DELAY;
    let raf = 0;
    const frame = (now: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, PAD * dpr, PAD * dpr);
      ctx.clearRect(-PAD, -PAD, w + 2 * PAD, h + 2 * PAD);
      const t = (now - start) / 1000;
      if (t >= 0) {
        // one lap, then the rest: the band's centre is past the item for SHINE_REST seconds
        const c = SHINE_FROM + (t % (span / SHINE_SPEED + SHINE_REST)) * SHINE_SPEED;
        // one colour per step, head first (wrapped.css: --wrapped-shine-1 … 5)
        const css = getComputedStyle(canvas);
        const ramp = [1, 2, 3, 4, 5].map((i) => css.getPropertyValue(`--wrapped-shine-${i}`).trim());
        for (const p of pixels) {
          const lit = shineAt(p.px, p.py, c, h);
          if (!lit) continue;
          ctx.fillStyle = ramp[Math.round((1 - lit) * 5)] || ramp[4];
          ctx.globalAlpha = lit * SHINE_ALPHA;
          ctx.fillRect(p.x, p.y, PIXEL, PIXEL);
        }
        ctx.globalAlpha = 1;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [size, isStill]);

  return (
    <div ref={itemRef} className="wrapped-shine-item relative">
      <div ref={backRef} aria-hidden className="pointer-events-none absolute inset-0 z-0">
        <div
          ref={pillRef}
          className="wrapped-shine-pill absolute inset-x-0"
          style={{ top: INSET_Y, bottom: INSET_Y }}
        />
      </div>
      <div className="relative z-[1]">{children}</div>
      {/* the near-white copy: not focusable, not read out, clicks go to the item below */}
      <div ref={litRef} aria-hidden className="wrapped-shine-lit pointer-events-none absolute inset-0 z-[1]">
        {children}
      </div>
      {size && (
        <canvas
          ref={canvasRef}
          aria-hidden
          className="wrapped-shine-pixels pointer-events-none absolute z-[2]"
          style={{ left: -PAD, top: -PAD, width: size.w + 2 * PAD, height: size.h + 2 * PAD }}
        />
      )}
    </div>
  );
}
