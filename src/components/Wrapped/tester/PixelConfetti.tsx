// Wrapped prototype (design review only), 2026-12-14: "add confetti (but pixeled) when I answer correct". A short
// burst of square pixels in the GMX blues, white and a little mint (money gained) pops up from behind the answer and
// falls through the card. Positions snap to a pixel grid, so the pieces move in small steps like the rest of the pixel
// art. Plays once, on the right answer only; never in still shots or with reduced motion. Same day: also on a rank
// card when the trader is in the top 10% ("for high numbers let's add confetti here as well"), when the number lands.
import { useEffect, useRef } from "react";

const COLORS = ["#2D42FC", "#3B62F6", "#95A2FE", "#DCE0FF", "#FAFAFA", "#FAFAFA", "#75FAA8"];
const COUNT = 90;
const GRID = 3; // css px a piece moves by
const DURATION_MS = 2200;
const GRAVITY = 1500; // css px / s²

type Piece = { x: number; y: number; vx: number; vy: number; size: number; color: string; delay: number };

export function PixelConfetti({ delayMs = 0, originY = 0.42 }: { delayMs?: number; originY?: number } = {}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = false;

    // from the middle of the card, where the answer sits, up and out in a wide fan
    const originX = width / 2;
    const fromY = height * originY;
    const pieces: Piece[] = Array.from({ length: COUNT }, () => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.95;
      const speed = 520 + Math.random() * 620;
      return {
        x: originX + (Math.random() - 0.5) * 60,
        y: fromY + (Math.random() - 0.5) * 30,
        vx: Math.cos(angle) * speed * (width / 390),
        vy: Math.sin(angle) * speed,
        size: Math.random() < 0.7 ? 6 : 9,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        delay: Math.random() * 120,
      };
    });

    let frame = 0;
    const start = performance.now() + delayMs;
    const snap = (v: number) => Math.round(v / GRID) * GRID;
    const draw = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, width, height);
      if (elapsed < 0) {
        frame = requestAnimationFrame(draw);
        return;
      }
      for (const p of pieces) {
        const t = Math.max(0, elapsed - p.delay) / 1000;
        // air slows the burst, then gravity takes over
        const drag = Math.exp(-2.2 * t);
        const x = p.x + (p.vx * (1 - drag)) / 2.2;
        const y = p.y + (p.vy * (1 - drag)) / 2.2 + 0.5 * GRAVITY * t * t * 0.55;
        const fade = Math.min(1, Math.max(0, (DURATION_MS - elapsed) / 500));
        if (y > height + 20 || fade <= 0) continue;
        ctx.globalAlpha = fade;
        ctx.fillStyle = p.color;
        ctx.fillRect(snap(x), snap(y), p.size, p.size);
      }
      if (elapsed < DURATION_MS) frame = requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, width, height);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [delayMs, originY]);

  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 z-20 h-full w-full" />;
}
