// The story backgrounds, drawn live: sand grain, small round dots in patches and fine specks over the GMX night
// gradient. Every moving part follows a circle in time, so the loop flows back into its first frame. Every card has
// its own composition (look) and seed; the way in and the closing card use look 0
export type CardBg = { look: number; seed: number };

type Stop = { c: string; p: number };

export type BgState = {
  seed: number;
  stops: Stop[];
  angle: number;
  rangeStart: number;
  rangeEnd: number;
  shade: number;
  baseStrength: number;
  glowStrength: number;
  glowLight: number;
  warp: number;
  stretch: number;
  pixels: boolean;
  pixelSize: number;
  pixelEdges: 1 | 2;
  pixelSpread: number;
  pixelLift: number;
  grain: number;
  contrast: number;
  brightness: number;
  speed: number;
  loopSec: number;
  // 0 to 100: how much darker the middle of the card (where the content sits, 47% down) is than its edges
  centreDark?: number;
  // a set composition instead of random glows
  scene: Scene;
};

// Each scene places its light glows by hand and keeps a dark lane
// through the content (47% down), tilted by laneAngle, so the middle stays dark for contrast. Positions are 0 to 1 of
// the card; r is the glow radius in card widths; stretch draws it long along rot (degrees, negative rises to the right).
type SceneGlow = { x: number; y: number; r: number; stretch: number; rot: number; w: number };
type Scene = { laneAngle: number; glows: SceneGlow[] };
const mirror = (scene: Scene): Scene => ({
  laneAngle: -scene.laneAngle,
  glows: scene.glows.map((g) => ({ ...g, x: 1 - g.x, rot: -g.rot })),
});
const DIAGONAL: Scene = {
  laneAngle: -18,
  glows: [
    { x: 0.42, y: 0.2, r: 0.62, stretch: 2.8, rot: -28, w: 0.43 },
    { x: 0.12, y: 0.34, r: 0.38, stretch: 1.5, rot: -28, w: 0.23 },
    { x: 0.9, y: 1.0, r: 0.78, stretch: 2.2, rot: -28, w: 0.7 },
    { x: 0.32, y: 1.08, r: 0.5, stretch: 2.5, rot: -20, w: 0.35 },
  ],
};
const ARC: Scene = {
  laneAngle: 8,
  glows: [
    { x: 0.36, y: 0.18, r: 0.45, stretch: 1.6, rot: -20, w: 0.48 },
    { x: 0.97, y: 0.55, r: 0.42, stretch: 2.6, rot: 80, w: 0.62 },
    { x: 0.92, y: 0.98, r: 0.69, stretch: 1.6, rot: -40, w: 0.7 },
    { x: 0.18, y: 1.04, r: 0.5, stretch: 2.4, rot: -5, w: 0.31 },
  ],
};
const TWO_GLOWS: Scene = {
  laneAngle: -6,
  glows: [
    { x: 0.76, y: 0.12, r: 0.47, stretch: 1.5, rot: -12, w: 0.58 },
    { x: 0.42, y: 0.92, r: 0.78, stretch: 1.35, rot: -12, w: 0.7 },
    { x: 0.04, y: 0.06, r: 0.31, stretch: 1.5, rot: 20, w: 0.2 },
  ],
};
const TOP_SWEEP: Scene = {
  laneAngle: 10,
  glows: [
    { x: 0.5, y: 0.0, r: 0.78, stretch: 2.4, rot: 8, w: 0.47 },
    { x: 0.05, y: 0.97, r: 0.69, stretch: 1.7, rot: 35, w: 0.7 },
    { x: 0.95, y: 0.86, r: 0.35, stretch: 1.4, rot: 0, w: 0.27 },
  ],
};

// GMX Brand Guidelines 2026: the night gradient
const NIGHT_STOPS: Stop[] = [
  { c: "#020202", p: 0 },
  { c: "#08134E", p: 38 },
  { c: "#3B62F6", p: 78 },
  { c: "#749EFF", p: 100 },
];

// Seeds below are only the looks' own defaults
const LOOK_BASE = {
  pixels: true,
  pixelEdges: 1 as 1 | 2,
  pixelSpread: 80,
  pixelLift: 10,
  warp: 10,
  stretch: 35,
  baseStrength: 75,
  glowStrength: 50,
  glowLight: 65,
  contrast: 115,
  brightness: 0,
  grain: 6,
  shade: 0,
};

// One palette on every screen; each card gets its own angle, glows and pixels. Look 0 is for the way in and the closing
const NIGHT_BASE: Partial<BgState> = {
  rangeStart: 0,
  // azure only at the brightest glow tips; most of the edge stays cobalt, so it never jumps to pale
  rangeEnd: 88,
  glowStrength: 50,
  glowLight: 65,
  contrast: 115,
  brightness: -16,
  centreDark: 75,
};
const NIGHT_LOOKS: Partial<BgState>[] = [
  // 0 · way in, gates and closing: the diagonal band
  { angle: 135, scene: DIAGONAL, pixelSize: 9, pixelEdges: 2, pixelSpread: 120, pixelLift: 14 },
  // 1 · arc on the right
  { angle: 200, scene: ARC, pixelSize: 8, pixelEdges: 2, pixelSpread: 100, pixelLift: 13 },
  // 2 · two glows, top right and bottom
  { angle: 110, scene: TWO_GLOWS, pixelSize: 10, pixelEdges: 2, pixelSpread: 130, pixelLift: 14 },
  // 3 · the diagonal, mirrored
  { angle: 235, scene: mirror(DIAGONAL), pixelSize: 8, pixelEdges: 2, pixelSpread: 110, pixelLift: 13 },
  // 4 · arc on the left
  { angle: 315, scene: mirror(ARC), pixelSize: 9, pixelEdges: 2, pixelSpread: 140, pixelLift: 14 },
  // 5 · a sweep along the top, light in the bottom-left corner
  { angle: 160, scene: TOP_SWEEP, pixelSize: 10, pixelEdges: 2, pixelSpread: 100, pixelLift: 15 },
  // 6 · two glows, mirrored
  { angle: 45, scene: mirror(TWO_GLOWS), pixelSize: 8, pixelEdges: 2, pixelSpread: 120, pixelLift: 13 },
];

// the squares become a fine, faint single edge and the sand replaces the grain; more warp mixes the colours
const TEXTURE: Partial<BgState> = { pixelSize: 5, pixelEdges: 1, pixelSpread: 70, pixelLift: 7, grain: 0, warp: 18 };

// path size = speed × loop length, so a slower loop with the same paths halves the speed with it
export const LOOP_SEC = 16;
const SPEED = 12.5;

export function makeBgState(bg: CardBg): BgState {
  return {
    ...LOOK_BASE,
    ...NIGHT_BASE,
    ...NIGHT_LOOKS[bg.look % NIGHT_LOOKS.length],
    ...TEXTURE,
    stops: NIGHT_STOPS,
    seed: bg.seed,
    shade: 0,
    speed: SPEED,
    loopSec: LOOP_SEC,
  } as BgState;
}

// ---------- Math helpers ----------
function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(seed: number, k: number) {
  let h = Math.imul((seed | 0) ^ 0x5bd1e995, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca77);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h | 0;
}
function hash2(x: number, y: number, s: number) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function clamp01(x: number) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.replace("#", ""), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const LUT_N = 1024;
// colours blend in plain sRGB, as the design tool draws gradients
export function buildLUT(stops: Stop[]) {
  const s = stops
    .slice()
    .sort((a, b) => a.p - b.p)
    .map((x) => ({ p: clamp01(x.p / 100), c: hexToRgb(x.c) }));
  const lut = new Uint8ClampedArray(LUT_N * 3);
  for (let i = 0; i < LUT_N; i++) {
    const t = i / (LUT_N - 1);
    let c: number[];
    if (t <= s[0].p) c = s[0].c;
    else if (t >= s[s.length - 1].p) c = s[s.length - 1].c;
    else {
      let k = 0;
      while (k < s.length - 2 && t > s[k + 1].p) k++;
      const a = s[k],
        b = s[k + 1];
      const u = (t - a.p) / Math.max(1e-6, b.p - a.p);
      c = [a.c[0] + (b.c[0] - a.c[0]) * u, a.c[1] + (b.c[1] - a.c[1]) * u, a.c[2] + (b.c[2] - a.c[2]) * u];
    }
    lut[i * 3] = c[0];
    lut[i * 3 + 1] = c[1];
    lut[i * 3 + 2] = c[2];
  }
  return lut;
}
function makeNoise(seed: number) {
  const rnd = mulberry32(seed);
  const G = new Float32Array(512);
  for (let i = 0; i < 256; i++) {
    const a = rnd() * Math.PI * 2;
    G[i * 2] = Math.cos(a);
    G[i * 2 + 1] = Math.sin(a);
  }
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  return function (x: number, y: number) {
    const x0 = Math.floor(x),
      y0 = Math.floor(y),
      fx = x - x0,
      fy = y - y0;
    const u = fx * fx * (3 - 2 * fx),
      v = fy * fy * (3 - 2 * fy);
    const X = x0 & 255,
      Y = y0 & 255;
    const h00 = perm[perm[X] + Y] * 2,
      h10 = perm[perm[X + 1] + Y] * 2,
      h01 = perm[perm[X] + Y + 1] * 2,
      h11 = perm[perm[X + 1] + Y + 1] * 2;
    const n00 = G[h00] * fx + G[h00 + 1] * fy,
      n10 = G[h10] * (fx - 1) + G[h10 + 1] * fy,
      n01 = G[h01] * fx + G[h01 + 1] * (fy - 1),
      n11 = G[h11] * (fx - 1) + G[h11 + 1] * (fy - 1);
    const a = n00 + (n10 - n00) * u,
      b = n01 + (n11 - n01) * u;
    return (a + (b - a) * v) * 1.4;
  };
}
function softClamp(x: number) {
  const k = 0.1;
  if (x < k) return k * Math.exp((x - k) / k);
  if (x > 1 - k) return 1 - k * Math.exp(-(x - (1 - k)) / k);
  return x;
}
const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54,
  22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29,
  53, 21,
];
function bayer8(ci: number, cj: number) {
  return (BAYER8[(cj & 7) * 8 + (ci & 7)] + 0.5) / 64;
}

// ---------- Field: base gradient + glows + waves, picked from the look's part of the gradient ----------
function winOf(S: BgState): [number, number] {
  const sh = S.shade || 0,
    a = Math.max(0, Math.min(100, S.rangeStart + sh)),
    b = Math.max(0, Math.min(100, S.rangeEnd + sh));
  return [Math.min(a, b) / 100, Math.max(a, b) / 100];
}
function makeMap(S: BgState) {
  const [r0, r1] = winOf(S),
    con = S.contrast / 100,
    bri = S.brightness / 100;
  return (x: number) => r0 + (r1 - r0) * softClamp((x - 0.5) * con + 0.5 + bri);
}

type Field = { F: Float32Array; fw: number; fh: number };

// Night scenes: a dark base, the scene's glows outside the dark lane, a soft dark core along the lane
function computeSceneField(S: BgState, scene: Scene, W: number, H: number, res: number, time: number): Field {
  const D = Math.sqrt(W * H),
    ax = W / D,
    ay = H / D;
  const fw = Math.max(8, Math.round(ax * res)),
    fh = Math.max(8, Math.round(ay * res));
  const F = new Float32Array(fw * fh);
  const th = 2 * Math.PI * (time || 0),
    anim = !!time && S.speed > 0,
    mv = Math.min(1.8, ((S.speed / 100) * S.loopSec) / 6);
  const ang = ((((S.angle % 360) + 360) % 360) * Math.PI) / 180,
    gdx = Math.sin(ang),
    gdy = -Math.cos(ang);
  const L = Math.abs(ax * gdx) + Math.abs(ay * gdy) || 1;
  const baseK = S.baseStrength / 100;
  const span = Math.max(ax, ay),
    cx = ax / 2,
    cy = ay / 2,
    cy0 = 0.47 * ay;
  const rg = mulberry32(hashSeed(S.seed, 1));
  const glows = scene.glows.map((g) => {
    const rot = (g.rot * Math.PI) / 180,
      ph = rg() * Math.PI * 2,
      orb = 0.5 + rg(),
      dir = rg() < 0.5 ? -1 : 1,
      pb = rg() * Math.PI * 2;
    const r = g.r * ax;
    let x = g.x * ax,
      y = g.y * ay,
      w = g.w;
    if (anim) {
      // a slow drift around the set place, so the composition holds
      const R = mv * 0.1 * orb * span;
      x += R * (Math.cos(dir * th + ph) - Math.cos(ph));
      y += R * 0.8 * (Math.sin(dir * th + ph) - Math.sin(ph));
      w *= 1 + 0.15 * Math.min(1, mv) * (Math.sin(th + pb) - Math.sin(pb));
    }
    // a wide, weak halo around each glow gives the navy spread of the references
    return { x, y, inv: 1 / (r * r), halo: 1 / (r * r * 4.8), c: Math.cos(rot), s: Math.sin(rot), ar: g.stretch, w };
  });
  const n1 = makeNoise(hashSeed(S.seed, 3)),
    n2 = makeNoise(hashSeed(S.seed, 4));
  const warp = (S.warp / 100) * 0.2,
    nf = 1.5;
  const nox = anim ? mv * 0.7 * (Math.cos(th) - 1) : 0,
    noy = anim ? mv * 0.7 * Math.sin(th) : 0;
  // Wide images (the post): the text sits on the left over the full height, so a band across the middle can't hold
  // it and reads as a thick stripe. There the dark side is everything left of a soft, tilted edge at 38% across,
  // and the glows and folds open to the right of it. Tall cards keep the band across the middle.
  const wide = W > H * 1.2;
  const la = (scene.laneAngle * Math.PI) / 180,
    nx = wide ? Math.cos(la) : -Math.sin(la),
    ny = wide ? Math.sin(la) : Math.cos(la),
    ox = wide ? 0.38 * ax : cx,
    oy = wide ? cy : cy0;
  // two thin ribbons flow along the dark lane, one above and one below it, following its tilt
  const rr = mulberry32(hashSeed(S.seed, 9));
  const ribbons = [-1, 1].map((side) => {
    const pr = rr() * Math.PI * 2;
    return {
      q0: side * (0.27 + rr() * 0.08) * ay,
      amp: (0.04 + rr() * 0.035) * ay,
      k: ((0.55 + rr() * 0.45) * Math.PI * 2) / ax,
      ph: rr() * Math.PI * 2 + (anim ? 0.9 * (Math.sin(th + pr) - Math.sin(pr)) : 0),
      amp2: (0.004 + rr() * 0.008) * ay,
      k2: ((1.3 + rr() * 0.6) * Math.PI * 2) / ax,
      // wide and soft, so they read as folds in the gradient, not lines
      inv: 1 / Math.pow((0.07 + rr() * 0.03) * ay, 2),
      halo: 1 / Math.pow(0.17 * ay, 2),
      w: 0.16 + rr() * 0.06,
    };
  });
  const map = makeMap(S);
  for (let j = 0; j < fh; j++) {
    const v = (j + 0.5) / fh;
    for (let i = 0; i < fw; i++) {
      const u = (i + 0.5) / fw;
      let px = u * ax,
        py = v * ay;
      if (warp > 0) {
        const qx = px * nf + nox,
          qy = py * nf + noy;
        px += warp * (n1(qx, qy) + 0.5 * n1(qx * 2.03 + 17.1 + nox, qy * 2.03 + 3.3 + noy));
        py += warp * (n2(qx + 5.2, qy + 9.7) + 0.5 * n2(qx * 2.03 + 1.7 + nox, qy * 2.03 + 11.9 + noy));
      }
      const lin = ((px - cx) * gdx + (py - cy) * gdy) / L;
      // distance from the dark lane's middle line (wide: past the dark side's edge), in card heights
      const across = (px - ox) * nx + (py - oy) * ny;
      const dist = (wide ? Math.max(0, across) : Math.abs(across)) / ay;
      // the lane opens away from its middle line, and a little at the side edges (so an arc can run down the side)
      const t = wide ? clamp01((dist - 0.05) / 0.45) : clamp01((dist - 0.08) / 0.22),
        lane = t * t * (3 - 2 * t),
        sx = wide ? 0 : clamp01((Math.abs(px - cx) / (ax / 2) - 0.55) / 0.45),
        open = Math.max(lane, 0.6 * sx * sx * (3 - 2 * sx));
      // a navy floor away from the lane, black only along it
      let f = 0.5 + baseK * (0.12 * lin - 0.42) + 0.05 * lane;
      for (let g = 0; g < glows.length; g++) {
        const G = glows[g];
        const dx = px - G.x,
          dy = py - G.y;
        const a = dx * G.c + dy * G.s,
          b = (-dx * G.s + dy * G.c) * G.ar,
          d2 = a * a + b * b;
        f += G.w * (Math.exp(-d2 * G.inv) + 0.2 * Math.exp(-d2 * G.halo)) * (0.12 + 0.88 * open);
      }
      if (ribbons.length) {
        // along the lane (p) and across it (q), in card units
        const p = (px - ox) * ny - (py - oy) * nx,
          q = across;
        for (let r = 0; r < ribbons.length; r++) {
          const R = ribbons[r];
          const d = q - (R.q0 + R.amp * Math.sin(p * R.k + R.ph) + R.amp2 * Math.sin(p * R.k2 - R.ph * 1.3)),
            d2 = d * d;
          f += R.w * (Math.exp(-d2 * R.inv) + 0.5 * Math.exp(-d2 * R.halo)) * open;
        }
      }
      f -= 0.22 * Math.exp(-(dist * dist) / 0.0196);
      F[j * fw + i] = map(f);
    }
  }
  return { F, fw, fh };
}

function computeField(S: BgState, W: number, H: number, res: number, time: number): Field {
  return computeSceneField(S, S.scene, W, H, res, time);
}
// Pixel edges sit at fixed shares of the picture: with 1 edge, the brightest 42% is lifted
const EDGE_AT: Record<number, number[]> = { 1: [0.58], 2: [0.4, 0.74] };
function levelsAt(F: Float32Array, qs: number[]) {
  const bins = 512,
    Hs = new Uint32Array(bins);
  for (let i = 0; i < F.length; i++) {
    let b = (F[i] * (bins - 1)) | 0;
    if (b < 0) b = 0;
    else if (b >= bins) b = bins - 1;
    Hs[b]++;
  }
  const out: number[] = [];
  let acc = 0,
    k = 0;
  for (let i = 0; i < bins && k < qs.length; i++) {
    acc += Hs[i];
    while (k < qs.length && acc >= F.length * qs[k]) {
      out.push(i / (bins - 1));
      k++;
    }
  }
  while (out.length < qs.length) out.push(0.5);
  return out;
}
// Edge positions come from the first frame, so they stay steady while the shapes move
export function bandLevels(S: BgState, W: number, H: number, res: number) {
  const f = computeField(S, W, H, res, 0);
  return levelsAt(f.F, EDGE_AT[S.pixelEdges] || EDGE_AT[1]);
}
function bilinear(A: Float32Array, fw: number, fh: number, W: number, H: number) {
  const sx = fw / W,
    sy = fh / H;
  return function (x: number, y: number) {
    let gx = x * sx - 0.5,
      gy = y * sy - 0.5;
    if (gx < 0) gx = 0;
    else if (gx > fw - 1) gx = fw - 1;
    if (gy < 0) gy = 0;
    else if (gy > fh - 1) gy = fh - 1;
    const i0 = gx | 0,
      j0 = gy | 0,
      i1 = i0 < fw - 1 ? i0 + 1 : i0,
      j1 = j0 < fh - 1 ? j0 + 1 : j0,
      wx = gx - i0,
      wy = gy - j0;
    const a = A[j0 * fw + i0],
      b = A[j0 * fw + i1],
      c = A[j1 * fw + i0],
      d = A[j1 * fw + i1];
    const t = a + (b - a) * wx,
      bt = c + (d - c) * wx;
    return t + (bt - t) * wy;
  };
}

// GMX pixels: along one or two soft edges, square cells lift the gradient one step lighter (ordered dither)
function cellLifts(S: BgState, field: Field, W: number, H: number, uc: number, levels: number[]) {
  const { F, fw, fh } = field;
  const sF = bilinear(F, fw, fh, W, H);
  const cell = Math.max(2, S.pixelSize * uc),
    cols = Math.ceil(W / cell),
    rows = Math.ceil(H / cell);
  const [lo, hi] = winOf(S),
    span = Math.max(0.02, hi - lo),
    lift = (S.pixelLift / 100) * span;
  const Z = Math.max(cell * 1.5, S.pixelSpread * uc),
    h = Math.max(1, cell * 0.75),
    gmin = (0.15 * span) / Math.sqrt(W * H);
  const L = new Float32Array(cols * rows);
  for (let cj = 0; cj < rows; cj++) {
    const y = Math.min(H - 1, (cj + 0.5) * cell);
    for (let ci = 0; ci < cols; ci++) {
      const x = Math.min(W - 1, (ci + 0.5) * cell),
        fc = sF(x, y);
      const g = Math.max(
        gmin,
        Math.hypot((sF(x + h, y) - sF(x - h, y)) / (2 * h), (sF(x, y + h) - sF(x, y - h)) / (2 * h))
      );
      let v = 0;
      for (let k = 0; k < levels.length; k++) {
        const s = (fc - levels[k]) / g;
        if (s >= Z) v += lift;
        else if (s > -Z && 0.5 + s / (2 * Z) > bayer8(ci + k * 3, cj + k * 5)) v += lift;
      }
      L[cj * cols + ci] = v;
    }
  }
  return { L, cols, rows, cell, lo, hi, maxLift: lift * levels.length };
}

// Experiment texture: a still layer that is multiplied over the moving colours (255 keeps the colour, lower darkens it).
// Small round dots in soft patches, and sand grain. Multiplying keeps black black, so the middle stays dark, and the
// browser blends it almost for free, so the light can move at full speed under a 2x sharp texture.
// Sizes follow the canvas size (uc), so it looks the same at any scale.
export function texturePattern(S: BgState, W: number, H: number): Uint8ClampedArray {
  const uc = Math.sqrt(W * H) / 1207.5;
  const pitch = Math.max(3, 7.4 * uc),
    half = pitch / 2,
    aa = 1 / half;
  const seed = S.seed | 0;
  // dot patches: a slow noise on a coarse grid, read back smoothly
  const step = Math.max(4, Math.round(8 * uc)),
    mw = Math.ceil(W / step) + 2,
    mh = Math.ceil(H / step) + 2,
    D = Math.sqrt(W * H);
  const n = makeNoise(hashSeed(S.seed, 7)),
    M = new Float32Array(mw * mh);
  for (let j = 0; j < mh; j++)
    for (let i = 0; i < mw; i++) {
      const v = 0.5 + 0.5 * n(((i * step) / D) * 2.4, ((j * step) / D) * 2.4);
      const t = clamp01((v - 0.38) / 0.3);
      M[j * mw + i] = 0.9 * t * t * (3 - 2 * t);
    }
  const mask = bilinear(M, mw, mh, mw * step, mh * step);
  const out = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) {
    const gy = ((y + 0.5) % pitch) - half;
    for (let x = 0; x < W; x++) {
      const m = mask(x, y);
      let k = 1;
      if (m > 0.01) {
        const gx = ((x + 0.5) % pitch) - half,
          r = Math.sqrt(gx * gx + gy * gy) / half,
          c = clamp01((0.62 - r) / aa + 0.5);
        k = 1 - m * 0.4 * (1 - c);
      }
      // sand: two grains averaged, so no harsh specks, and kept out of the dots so the two never mix into a dirty patch
      k *= 1 - 0.3 * (1 - 0.8 * m) * 0.5 * (hash2(x, y, seed) + hash2(x, y, seed + 1013));
      out[y * W + x] = k * 255;
    }
  }
  return out;
}

// Draws one frame into `out` (RGBA, W×H). time: 0 to 1 along the loop.
export function renderPixels(
  S: BgState,
  W: number,
  H: number,
  time: number,
  levels: number[],
  lut: Uint8ClampedArray,
  fieldRes: number,
  out: Uint8ClampedArray
) {
  const uc = Math.sqrt(W * H) / 1207.5;
  const field = computeField(S, W, H, fieldRes, time),
    { F, fw, fh } = field;
  const sx = fw / W,
    sy = fh / H;
  const cx0 = new Int32Array(W),
    cx1 = new Int32Array(W),
    cwx = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    let gx = (x + 0.5) * sx - 0.5;
    if (gx < 0) gx = 0;
    if (gx > fw - 1) gx = fw - 1;
    const i0 = gx | 0;
    cx0[x] = i0;
    cx1[x] = Math.min(fw - 1, i0 + 1);
    cwx[x] = gx - i0;
  }
  const grain = (S.grain / 100) * 0.07,
    gseed = S.seed | 0;
  const P = S.pixels ? cellLifts(S, field, W, H, uc, levels) : null;
  let comp = 1,
    plo = 0,
    phi = 1;
  let ccol: Int32Array | null = null;
  if (P) {
    plo = P.lo;
    phi = P.hi;
    comp = Math.max(0.3, 1 - P.maxLift / Math.max(0.02, phi - plo));
    ccol = new Int32Array(W);
    for (let x = 0; x < W; x++) ccol[x] = Math.min(P.cols - 1, (x / P.cell) | 0);
  }
  for (let y = 0; y < H; y++) {
    let gy = (y + 0.5) * sy - 0.5;
    if (gy < 0) gy = 0;
    if (gy > fh - 1) gy = fh - 1;
    const j0 = gy | 0,
      r0 = j0 * fw,
      r1 = Math.min(fh - 1, j0 + 1) * fw,
      wy = gy - j0;
    let o = y * W * 4;
    const crow = P ? Math.min(P.rows - 1, (y / P.cell) | 0) * P.cols : 0;
    for (let x = 0; x < W; x++, o += 4) {
      const a = F[r0 + cx0[x]],
        b = F[r0 + cx1[x]],
        c = F[r1 + cx0[x]],
        d = F[r1 + cx1[x]],
        wx = cwx[x];
      const t = a + (b - a) * wx,
        bt = c + (d - c) * wx;
      let f = t + (bt - t) * wy;
      if (P && ccol) {
        f = plo + (f - plo) * comp + P.L[crow + ccol[x]];
        if (f < plo) f = plo;
        else if (f > phi) f = phi;
      }
      if (grain) f += (hash2(x, y, gseed) - 0.5) * grain;
      let li = (f * (LUT_N - 1) + 0.5) | 0;
      if (li < 0) li = 0;
      else if (li > LUT_N - 1) li = LUT_N - 1;
      li *= 3;
      out[o] = lut[li];
      out[o + 1] = lut[li + 1];
      out[o + 2] = lut[li + 2];
      out[o + 3] = 255;
    }
  }
}

// One still frame (used for the share image and for reduced motion)
export function renderStill(bg: CardBg, W: number, H: number): ImageData {
  const S = makeBgState(bg);
  const levels = bandLevels(S, W, H, 240);
  const img = new ImageData(W, H);
  renderPixels(S, W, H, 0, levels, buildLUT(S.stops), 320, img.data);
  const k = texturePattern(S, W, H),
    d = img.data;
  for (let i = 0, o = 0; i < k.length; i++, o += 4) {
    const f = k[i] / 255;
    d[o] *= f;
    d[o + 1] *= f;
    d[o + 2] *= f;
  }
  return img;
}
