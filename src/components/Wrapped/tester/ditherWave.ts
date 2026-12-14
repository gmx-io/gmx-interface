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
const COLORS = Array.from({ length: LEVELS }, (_, i) => {
  const t = i / (LEVELS - 1);
  let k = 1;
  while (k < RAMP.length - 1 && RAMP[k][0] < t) k++;
  const [p0, r0, g0, b0] = RAMP[k - 1];
  const [p1, r1, g1, b1] = RAMP[k];
  const u = (t - p0) / (p1 - p0 || 1);
  const mix = (a: number, b: number) => Math.round(a + (b - a) * u);
  return `rgb(${mix(r0, r1)},${mix(g0, g1)},${mix(b0, b1)})`;
});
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
