// Wrapped prototype (design review only): draws the moving story background off the main thread,
// straight into a canvas handed over with transferControlToOffscreen.
import { bandLevels, BgState, buildLUT, CardBg, LOOP_SEC, makeBgState, renderPixels, texturePattern } from "./storyBg";

type InitMessage = { type: "init"; canvas: OffscreenCanvas; mirror?: OffscreenCanvas };
// scale: canvas pixels per CSS pixel (2 for the Experiment style, so its dots and sand stay round and fine)
// fadeMs (2026-12-14 design review, "transition between steps a bit slower", A · soft cross-fade): the last frame
// fades out over the new look instead of a cut
// carousel (2026-12-14 design review: "very hard colour switching" on the card coming in): `cut` switches the card's look at once
// (it flies in from the side, faint and blurred, so it arrives in its own colours) and only the blurred backdrop fades;
// `frameKey` + `framesEveryMs` send the live frame back now and then, for the card's copy that leaves when the ring turns
type StartMessage = {
  type: "start";
  bg: CardBg;
  width: number;
  height: number;
  isStill: boolean;
  scale?: number;
  fadeMs?: number;
  cut?: boolean;
  frameKey?: string;
  framesEveryMs?: number;
};
// carousel: each card's own look as a still picture (its first frame, the one the live card starts on), for its copy
type StillsMessage = {
  type: "stills";
  looks: { key: string; bg: CardBg }[];
  width: number;
  height: number;
  scale: number;
};
type Message =
  | InitMessage
  | StartMessage
  | StillsMessage
  | { type: "pause" }
  | { type: "resume" }
  | { type: "snapshot" };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Message>) => void) | null;
  postMessage: (message: unknown) => void;
};

const FIELD_RES = 220;
const FPS = 24;
// stills are drawn one at a time with a pause between, so the moving background never stalls for long
const STILL_GAP_MS = 120;

let ctx: OffscreenCanvasRenderingContext2D | null = null;
let canvas: OffscreenCanvas | null = null;
let mirror: OffscreenCanvas | null = null;
let mirrorCtx: OffscreenCanvasRenderingContext2D | null = null;

type Job = {
  S: BgState;
  W: number;
  H: number;
  levels: number[];
  lut: Uint8ClampedArray;
  image: ImageData;
  isStill: boolean;
  // Experiment: the colours are drawn at CSS size into `base`, scaled up, then the still texture is multiplied over
  layer: { base: OffscreenCanvas; baseCtx: OffscreenCanvasRenderingContext2D; texture: OffscreenCanvas } | null;
};
let job: Job | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
// the previous look, drawn over the new one with less and less opacity (only over the backdrop when `mirrorOnly`)
let fade: { image: OffscreenCanvas; startedAt: number; ms: number; mirrorOnly: boolean } | null = null;
// live frames for the carousel (see StartMessage)
let liveKey: string | undefined;
let framesEveryMs = 0;
let lastFrameAt = 0;
let isCapturing = false;
// stills already sent (by look and size), and the ones still to draw, one per task so the live frames keep going
const stillsSent = new Set<string>();
let stillsQueue: { key: string; bg: CardBg; width: number; height: number; scale: number }[] = [];
let stillsTimer: ReturnType<typeof setTimeout> | undefined;

function makeJob(bg: CardBg, width: number, height: number, scale0: number, isStill: boolean): Job {
  const S = makeBgState(bg);
  const W0 = Math.max(8, Math.round(width));
  const H0 = Math.max(8, Math.round(height));
  const isTextured = S.style === "experiment";
  const scale = isTextured ? scale0 : 1;
  const W = Math.max(8, Math.round(W0 * scale));
  const H = Math.max(8, Math.round(H0 * scale));
  let layer: Job["layer"] = null;
  if (isTextured) {
    const base = new OffscreenCanvas(W0, H0);
    const texture = new OffscreenCanvas(W, H);
    const k = texturePattern(S, W, H);
    const img = new ImageData(W, H);
    for (let i = 0, o = 0; i < k.length; i++, o += 4) {
      img.data[o] = img.data[o + 1] = img.data[o + 2] = k[i];
      img.data[o + 3] = 255;
    }
    texture.getContext("2d")!.putImageData(img, 0, 0);
    layer = { base, baseCtx: base.getContext("2d")!, texture };
  }
  return {
    S,
    W,
    H,
    levels: bandLevels(S, W0, H0, 200),
    lut: buildLUT(S.stops),
    image: new ImageData(W0, H0),
    isStill,
    layer,
  };
}

// one frame of `j` at loop position `pos` into `target` (sized j.W × j.H)
function paint(j: Job, target: OffscreenCanvasRenderingContext2D, pos: number) {
  renderPixels(j.S, j.image.width, j.image.height, pos, j.levels, j.lut, FIELD_RES, j.image.data);
  if (j.layer) {
    j.layer.baseCtx.putImageData(j.image, 0, 0);
    target.imageSmoothingEnabled = false;
    target.globalCompositeOperation = "copy";
    target.drawImage(j.layer.base, 0, 0, j.W, j.H);
    target.globalCompositeOperation = "multiply";
    target.drawImage(j.layer.texture, 0, 0);
    target.globalCompositeOperation = "source-over";
  } else target.putImageData(j.image, 0, 0);
}

function drawNextStill() {
  stillsTimer = undefined;
  const next = stillsQueue.shift();
  if (!next) return;
  const j = makeJob(next.bg, next.width, next.height, next.scale, true);
  const still = new OffscreenCanvas(j.W, j.H);
  paint(j, still.getContext("2d")!, 0);
  void still.convertToBlob({ type: "image/jpeg", quality: 0.92 }).then((blob) => {
    scope.postMessage({ type: "picture", key: next.key, blob });
  });
  if (stillsQueue.length) stillsTimer = setTimeout(drawNextStill, STILL_GAP_MS);
}

function captureFrame() {
  if (!canvas || isCapturing || liveKey === undefined) return;
  isCapturing = true;
  const key = liveKey;
  // the bitmap is copied right here, so the picture and its key always belong together
  void canvas
    .convertToBlob({ type: "image/jpeg", quality: 0.92 })
    .then((blob) => scope.postMessage({ type: "picture", key, blob }))
    .finally(() => {
      isCapturing = false;
    });
}
let isPaused = false;
let loopPos = 0;
let lastTick = 0;

// frame timing, read by local screenshot scripts (window.__wrappedBgStats)
let statMs = 0;
let statFrames = 0;

function draw() {
  if (!job || !ctx || !canvas) return;
  const t0 = performance.now();
  paint(job, ctx, loopPos);
  let fadeAlpha = 0;
  if (fade) {
    const t = (performance.now() - fade.startedAt) / fade.ms;
    if (t >= 1) fade = null;
    else fadeAlpha = 1 - t * t * (3 - 2 * t);
  }
  if (fade && !fade.mirrorOnly) {
    ctx.globalAlpha = fadeAlpha;
    ctx.drawImage(fade.image, 0, 0, job.W, job.H);
    ctx.globalAlpha = 1;
  }
  if (mirror && mirrorCtx) {
    mirrorCtx.drawImage(canvas, 0, 0, mirror.width, mirror.height);
    if (fade && fade.mirrorOnly) {
      mirrorCtx.globalAlpha = fadeAlpha;
      mirrorCtx.drawImage(fade.image, 0, 0, mirror.width, mirror.height);
      mirrorCtx.globalAlpha = 1;
    }
  }
  statMs += performance.now() - t0;
  statFrames += 1;
  if (statFrames === 48) {
    scope.postMessage({ type: "stats", msPerFrame: statMs / statFrames, size: `${job.W}x${job.H}` });
    statMs = 0;
    statFrames = 0;
  }
}

function tick() {
  timer = undefined;
  if (!job || isPaused) return;
  const now = performance.now();
  if (!job.isStill) loopPos = (loopPos + (now - lastTick) / 1000 / LOOP_SEC) % 1;
  lastTick = now;
  draw();
  if (framesEveryMs && now - lastFrameAt >= framesEveryMs) {
    lastFrameAt = now;
    captureFrame();
  }
  if (job.isStill) return;
  const spent = performance.now() - now;
  // a smoother frame rate while the previous look fades out
  timer = setTimeout(tick, Math.max(4, 1000 / (fade ? 40 : FPS) - spent));
}

scope.onmessage = (event) => {
  const msg = event.data;
  if (msg.type === "init") {
    canvas = msg.canvas;
    ctx = canvas.getContext("2d");
    mirror = msg.mirror ?? null;
    mirrorCtx = mirror ? mirror.getContext("2d") : null;
    return;
  }
  if (msg.type === "start") {
    if (!canvas) return;
    // keep the frame on screen now, before the canvas is resized (which clears it)
    fade = null;
    if (msg.fadeMs && job && !msg.isStill) {
      const image = new OffscreenCanvas(canvas.width, canvas.height);
      image.getContext("2d")!.drawImage(canvas, 0, 0);
      fade = { image, startedAt: performance.now(), ms: msg.fadeMs, mirrorOnly: Boolean(msg.cut) };
    }
    job = makeJob(msg.bg, msg.width, msg.height, msg.scale ?? 1, msg.isStill);
    canvas.width = job.W;
    canvas.height = job.H;
    liveKey = msg.frameKey;
    framesEveryMs = msg.framesEveryMs ?? 0;
    // the first copy of this card's frame comes after a while (until then its still is the same picture)
    lastFrameAt = performance.now();
    loopPos = 0;
    lastTick = performance.now();
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (isPaused) draw();
    else tick();
    scope.postMessage({ type: "ready" });
    return;
  }
  if (msg.type === "stills") {
    for (const look of msg.looks) {
      const id = `${look.key}@${Math.round(msg.width)}x${Math.round(msg.height)}x${msg.scale}`;
      if (stillsSent.has(id)) continue;
      stillsSent.add(id);
      stillsQueue.push({ ...look, width: msg.width, height: msg.height, scale: msg.scale });
    }
    if (stillsQueue.length && !stillsTimer) stillsTimer = setTimeout(drawNextStill, STILL_GAP_MS);
    return;
  }
  // shot mode (Figma capture): hand back the current frame as a picture
  if (msg.type === "snapshot") {
    if (!canvas) return;
    const main = canvas;
    void (async () => {
      const blob = await main.convertToBlob({ type: "image/png" });
      const mirrorBlob = mirror ? await mirror.convertToBlob({ type: "image/png" }) : undefined;
      scope.postMessage({ type: "snapshot", blob, mirrorBlob });
    })();
    return;
  }
  if (msg.type === "pause") {
    isPaused = true;
    if (timer) clearTimeout(timer);
    timer = undefined;
    return;
  }
  if (msg.type === "resume") {
    if (!isPaused) return;
    isPaused = false;
    lastTick = performance.now();
    if (!timer) tick();
  }
};
