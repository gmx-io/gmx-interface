// Wrapped prototype (design review only): the Start wave. Tapping Start sends a pixel-dithered wave in the GMX blues
// up from the button; it covers the card, the next screen switches in under it, and a second wave opens it again
// (design review 2026-12-14: "add something similar" to a pixel dither wave between screens).
// One canvas over the card, removed when the wave is done; no React state.

const CELL = 4; // CSS px per dither pixel
// 2026-12-14 design review: "slower 2x, it's too fast switching" (was 520 + 720 ms), then "even slower" (1560 + 2160),
// then "a bit faster" (about 20% faster)
const COVER_MS = 1250;
const REVEAL_MS = 1730;
// the wave is wider than tall, so it rises like a dome from the button
const SPREAD_X = 0.72;

// light front → GMX azure → deep blue → night navy (the card's dark base)
const RAMP: [number, number, number, number][] = [
  [0, 0xd6, 0xde, 0xff],
  [0.22, 0x74, 0x9e, 0xff],
  [0.48, 0x3b, 0x62, 0xf6],
  [0.75, 0x1f, 0x35, 0xc9],
  [1, 0x08, 0x13, 0x4e],
];
const LEVELS = 12;
function toColors(ramp: [number, number, number, number][]) {
  return Array.from({ length: LEVELS }, (_, i) => {
    const t = i / (LEVELS - 1);
    let k = 1;
    while (k < ramp.length - 1 && ramp[k][0] < t) k++;
    const [p0, r0, g0, b0] = ramp[k - 1];
    const [p1, r1, g1, b1] = ramp[k];
    const u = (t - p0) / (p1 - p0 || 1);
    const mix = (a: number, b: number) => Math.round(a + (b - a) * u);
    return `rgb(${mix(r0, r1)},${mix(g0, g1)},${mix(b0, b1)})`;
  });
}
const COLORS = toColors(RAMP);
// 2026-12-17 design review (light theme, option A · light card): the menu item's entrance on the light menu. The
// dither front is GMX blue (as the light front is on dark) and the solid middle is the white card's pale blue, so no
// dark bar crosses the light menu
export const LIGHT_WAVE_COLORS = toColors([
  [0, 0x2d, 0x42, 0xfc],
  [0.35, 0x5a, 0x6c, 0xff],
  [0.7, 0x9c, 0xa9, 0xff],
  [1, 0xe8, 0xec, 0xff],
]);
const SOLID = LEVELS - 1;

// 8 x 8 ordered-dither thresholds (Bayer), 0..1
function bayer(x: number, y: number) {
  let v = 0;
  for (let i = 0; i < 3; i++) {
    const xb = (x >> i) & 1,
      yb = (y >> i) & 1;
    v = (v << 2) | ((xb ^ yb) << 1) | yb;
  }
  return (v + 0.5) / 64;
}

// the cover speeds up into the switch and the reveal starts fast, so the card is fully covered for a moment only
const easeIn = (t: number) => t * t;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

export function playDitherWave(card: HTMLElement, from: HTMLElement, onCovered: () => void) {
  if (card.querySelector("canvas[data-dither-wave]")) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    onCovered();
    return;
  }
  const box = card.getBoundingClientRect();
  const btn = from.getBoundingClientRect();
  const W = box.width,
    H = box.height;
  const ox = btn.left + btn.width / 2 - box.left,
    oy = btn.top + btn.height / 2 - box.top;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvas = document.createElement("canvas");
  canvas.dataset.ditherWave = "";
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;z-index:80;pointer-events:none";
  card.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    canvas.remove();
    onCovered();
    return;
  }
  ctx.scale(dpr, dpr);

  const cols = Math.ceil(W / CELL),
    rows = Math.ceil(H / CELL);
  const dist = new Float32Array(cols * rows),
    thr = new Float32Array(cols * rows);
  let far = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const dx = (i * CELL + CELL / 2 - ox) * SPREAD_X,
        dy = j * CELL + CELL / 2 - oy;
      const d = Math.sqrt(dx * dx + dy * dy);
      dist[j * cols + i] = d;
      thr[j * cols + i] = bayer(i & 7, j & 7);
      if (d > far) far = d;
    }
  }
  // a wide band, so the wave reads as a dithered gradient rather than a flat fill
  const band = 0.75 * H;
  const paths = Array.from({ length: LEVELS }, () => new Path2D());

  // cover: the first wave's front; open: the second wave's front (0 until it starts)
  const draw = (cover: number, open: number) => {
    for (let k = 0; k < LEVELS; k++) paths[k] = new Path2D();
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const n = j * cols + i;
        // 0 at a wave's front, 1 a band behind it
        const a = (cover - dist[n]) / band,
          b = (open - dist[n]) / band;
        // the second wave clears the card behind its front
        if (b >= 1 || (b > 0 && b >= thr[n])) continue;
        let level: number;
        if (b > 0) {
          // its dithered edge: bright where it has just opened, navy ahead
          level = Math.min(SOLID - 1, Math.floor((1 - b) * (LEVELS - 1)));
        } else if (a >= 1) {
          level = SOLID;
        } else if (a > 0 && a > thr[n]) {
          level = Math.min(SOLID - 1, Math.floor(a * (LEVELS - 1)));
        } else continue;
        const size = level === SOLID ? CELL : CELL - 1;
        paths[level].rect(i * CELL, j * CELL, size, size);
      }
    }
    ctx.clearRect(0, 0, W, H);
    for (let k = 0; k < LEVELS; k++) {
      ctx.fillStyle = COLORS[k];
      ctx.fill(paths[k]);
    }
  };

  const total = far + band;
  // for design review recordings: window.__ditherWaveSlow = 4 plays it 4 times slower
  const slow = (window as unknown as { __ditherWaveSlow?: number }).__ditherWaveSlow || 1;
  const coverMs = COVER_MS * slow,
    revealMs = REVEAL_MS * slow;
  // the screen switches, and the second wave starts, once the middle of the card is fully covered (90% of the
  // cover), so the two waves overlap and there's no flat pause between them
  const switchAt = 0.9 * coverMs;
  const start = performance.now();
  let covered = false;
  const tick = (now: number) => {
    if (!canvas.isConnected) return;
    const t = now - start;
    const cover = easeIn(Math.min(1, t / coverMs)) * total;
    if (t >= switchAt && !covered) {
      covered = true;
      onCovered();
    }
    const r = (t - switchAt) / revealMs;
    if (r >= 1) {
      canvas.remove();
      return;
    }
    draw(cover, r > 0 ? easeOut(r) * total : 0);
    requestAnimationFrame(tick);
  };
  draw(0, 0);
  requestAnimationFrame(tick);
}

// ---------- Between story cards: one wave ----------
// 2026-12-15 design review ("the team likes our pixel transition … create similar for other transitions … only one
// wave of pixels, not two"; then "Yes, all cards"; then "I would like to have them different, and maybe even the
// starting point in a different position, not only where the button is"). One band of pixels crosses the card: its
// front comes in light, its middle is solid night blue, its back edge opens light again. The old card stays ahead of
// the band and the next card is behind it; they swap under its solid middle, so the switch never shows. Every step has
// its own shape and starting point (CARD_WAVE_LOOKS); same pixels, colours and timing everywhere.
const CARD_WAVE_MS = 1400;
// the band's width, of the card's height
const CARD_BAND = 0.55;
// how much of the band is solid in the middle (1.7 → the middle 41%)
const CARD_CORE = 1.7;
// the soft edge of the swap, hidden under the solid middle
const CARD_SWAP_EDGE = 16;
// a ragged sweep: each group of pixel columns starts up to this much (of the card's height) later, like drips
const RAGGED = 0.14;
const RAGGED_COLUMNS = 3;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ripple: a ring grows out of a point; iris: a ring closes in on a point (x, y: 0..1 of the card);
// sweep: a straight front crosses the card (angle as in CSS: 90 = left → right, 180 = top → bottom)
export type CardWaveLook =
  | { shape: "ripple" | "iris"; x: number; y: number }
  | { shape: "sweep"; angle: number; isRagged?: boolean };

// one per step, in story order, then round again; going back plays the same step's look in reverse
export const CARD_WAVE_LOOKS: CardWaveLook[] = [
  { shape: "ripple", x: 0.5, y: 1 }, // rises from the bottom
  { shape: "sweep", angle: 90 }, // left → right
  { shape: "ripple", x: 1, y: 0 }, // from the top-right corner
  { shape: "sweep", angle: 180, isRagged: true }, // drips down from the top
  { shape: "iris", x: 0.5, y: 0.45 }, // closes in on the middle
  { shape: "sweep", angle: 45 }, // bottom-left → top-right
  { shape: "ripple", x: 0.5, y: 0.4 }, // out of the middle
];

// the look of the step from card `step` to the next one; isBack plays it in reverse (ripple ↔ iris, sweeps turned round)
export function cardWaveLook(step: number, isBack = false): CardWaveLook {
  const n = CARD_WAVE_LOOKS.length;
  const look = CARD_WAVE_LOOKS[((step % n) + n) % n];
  if (!isBack) return look;
  if (look.shape === "sweep") return { ...look, angle: (look.angle + 180) % 360 };
  return { ...look, shape: look.shape === "ripple" ? "iris" : "ripple" };
}

const columnDelay = (group: number) => {
  const v = Math.sin(group * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
};

// card: the story card (the wave is drawn over it); live: the next card's content; ghost: the still copy of the old
// one, removed when the wave is done. Returns a stop function (a tap during the wave ends it at once).
export function playCardWave(
  card: HTMLElement,
  live: HTMLElement,
  ghost: HTMLElement,
  look: CardWaveLook,
  // called once when the wave is over (played out, or stopped by a newer tap)
  onEnd?: () => void,
  // another length than the story steps' (the Glow menu item, GlowNavItem.tsx)
  durationMs: number = CARD_WAVE_MS,
  // other colours (the menu item in the light theme: LIGHT_WAVE_COLORS)
  colors: string[] = COLORS
) {
  const box = card.getBoundingClientRect();
  const W = box.width,
    H = box.height;
  const liveBox = live.getBoundingClientRect();
  const lw = liveBox.width,
    lh = liveBox.height;
  // the card's top-left corner, in the live layer's own pixels
  const offX = box.left - liveBox.left,
    offY = box.top - liveBox.top;

  const cols = Math.ceil(W / CELL),
    rows = Math.ceil(H / CELL);
  const dist = new Float32Array(cols * rows),
    thr = new Float32Array(cols * rows);

  // how far each pixel is from where the wave starts
  const ox = look.shape === "sweep" ? 0 : look.x * W,
    oy = look.shape === "sweep" ? 0 : look.y * H;
  const ring = (x: number, y: number) => Math.hypot((x - ox) * SPREAD_X, y - oy);
  const rad = look.shape === "sweep" ? (look.angle * Math.PI) / 180 : 0;
  const dirX = Math.sin(rad),
    dirY = -Math.cos(rad);
  const across = Math.abs(W * dirX) + Math.abs(H * dirY);
  const ragged = look.shape === "sweep" && look.isRagged ? RAGGED * H : 0;
  const maxRing = Math.max(ring(0, 0), ring(W, 0), ring(0, H), ring(W, H));
  let far = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * CELL + CELL / 2,
        y = j * CELL + CELL / 2;
      let d: number;
      if (look.shape === "ripple") d = ring(x, y);
      else if (look.shape === "iris") d = maxRing - ring(x, y);
      else {
        d = (x - W / 2) * dirX + (y - H / 2) * dirY + across / 2;
        if (ragged) d += columnDelay(Math.floor(i / RAGGED_COLUMNS)) * ragged;
      }
      dist[j * cols + i] = d;
      thr[j * cols + i] = bayer(i & 7, j & 7);
      if (d > far) far = d;
    }
  }
  const band = CARD_BAND * H;
  const total = far + band;

  // the swap line follows the band's middle, as a CSS mask of the same shape (behind it: the next card)
  const size = total + band;
  const ellipse = `${size / SPREAD_X}px ${size}px at ${ox + offX}px ${oy + offY}px`;
  const liveAcross = Math.abs(lw * dirX) + Math.abs(lh * dirY);
  // the card's middle line, measured along the sweep in the live layer
  const shift = (offX + W / 2 - lw / 2) * dirX + (offY + H / 2 - lh / 2) * dirY;
  const setMask = (el: HTMLElement, value: string) => {
    el.style.setProperty("mask-image", value);
    el.style.setProperty("-webkit-mask-image", value);
  };
  const setMasks = (swap: number) => {
    let inside: string, outside: string;
    if (look.shape === "sweep") {
      // straight line; a ragged one swaps at the middle of its drips (still under the solid part)
      const at = swap - ragged / 2 - across / 2 + shift + liveAcross / 2;
      const a = ((at - CARD_SWAP_EDGE / 2) / liveAcross) * 100,
        b = ((at + CARD_SWAP_EDGE / 2) / liveAcross) * 100;
      inside = `linear-gradient(${look.angle}deg, #000 ${a}%, transparent ${b}%)`;
      outside = `linear-gradient(${look.angle}deg, transparent ${a}%, #000 ${b}%)`;
    } else {
      // ripple: the next card inside the growing ring; iris: outside the closing one
      const radius = look.shape === "ripple" ? swap : maxRing - swap;
      const a = (Math.max(0, radius - CARD_SWAP_EDGE / 2) / size) * 100,
        b = (Math.max(0, radius + CARD_SWAP_EDGE / 2) / size) * 100;
      const near = `radial-gradient(${ellipse}, #000 ${a}%, transparent ${b}%)`;
      const away = `radial-gradient(${ellipse}, transparent ${a}%, #000 ${b}%)`;
      inside = look.shape === "ripple" ? near : away;
      outside = look.shape === "ripple" ? away : near;
    }
    setMask(live, inside);
    setMask(ghost, outside);
  };

  let canvas: HTMLCanvasElement | null = document.createElement("canvas");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.dataset.ditherWave = "";
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;z-index:80;pointer-events:none";
  card.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  let isDone = false;
  const stop = () => {
    if (isDone) return;
    isDone = true;
    canvas?.remove();
    canvas = null;
    live.style.removeProperty("mask-image");
    live.style.removeProperty("-webkit-mask-image");
    ghost.remove();
    onEnd?.();
  };
  if (!ctx) {
    stop();
    return stop;
  }
  ctx.scale(dpr, dpr);

  const paths = Array.from({ length: LEVELS }, () => new Path2D());
  const draw = (front: number) => {
    for (let k = 0; k < LEVELS; k++) paths[k] = new Path2D();
    for (let n = 0; n < dist.length; n++) {
      // 0 at the band's front, 1 at its back edge
      const u = (front - dist[n]) / band;
      if (u <= 0 || u >= 1) continue;
      // 0 at both edges, 1 in the middle
      const t = 1 - Math.abs(2 * u - 1);
      // 0 at the edges, 1 where the solid middle starts: the dither gets denser and darker towards it
      const e = CARD_CORE * t;
      const isSolid = e >= 1;
      if (!isSolid && e <= thr[n]) continue;
      // like the Start wave: the solid part is one night blue, the steps from light to deep blue are in the dither
      const level = isSolid ? SOLID : Math.min(SOLID - 1, Math.floor(e * (LEVELS - 1)));
      const s = isSolid ? CELL : CELL - 1;
      const i = n % cols,
        j = (n - i) / cols;
      paths[level].rect(i * CELL, j * CELL, s, s);
    }
    ctx.clearRect(0, 0, W, H);
    for (let k = 0; k < LEVELS; k++) {
      ctx.fillStyle = colors[k];
      ctx.fill(paths[k]);
    }
  };

  // for design review recordings: window.__ditherWaveSlow = 4 plays it 4 times slower
  const slow = (window as unknown as { __ditherWaveSlow?: number }).__ditherWaveSlow || 1;
  const ms = durationMs * slow;
  const start = performance.now();
  const tick = (now: number) => {
    if (isDone) return;
    const p = (now - start) / ms;
    if (p >= 1) {
      stop();
      return;
    }
    const front = easeInOut(p) * total;
    setMasks(front - band / 2);
    draw(front);
    requestAnimationFrame(tick);
  };
  // before the first paint: the next card hidden, the old one whole
  setMasks(-band);
  draw(0);
  requestAnimationFrame(tick);
  return stop;
}
