// Wrapped prototype (design review only): draws the moving story background off the main thread,
// straight into a canvas handed over with transferControlToOffscreen.
import { bandLevels, BgState, buildLUT, CardBg, LOOP_SEC, makeBgState, renderPixels, texturePattern } from "./storyBg";

type InitMessage = { type: "init"; canvas: OffscreenCanvas; mirror?: OffscreenCanvas };
// scale: canvas pixels per CSS pixel (2 for the Experiment style, so its dots and sand stay round and fine)
// fadeMs (2026-12-14 design review, "transition between steps a bit slower", A · soft cross-fade): the last frame
// fades out over the new look instead of a cut
type StartMessage = {
  type: "start";
  bg: CardBg;
  width: number;
  height: number;
  isStill: boolean;
  scale?: number;
  fadeMs?: number;
};
type Message = InitMessage | StartMessage | { type: "pause" } | { type: "resume" } | { type: "snapshot" };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Message>) => void) | null;
  postMessage: (message: unknown) => void;
};

const FIELD_RES = 220;
const FPS = 24;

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
// the previous look, drawn over the new one with less and less opacity
let fade: { image: OffscreenCanvas; startedAt: number; ms: number } | null = null;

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
  if (fade) {
    ctx.globalAlpha = fadeAlpha;
    ctx.drawImage(fade.image, 0, 0, job.W, job.H);
    ctx.globalAlpha = 1;
  }
  if (mirror && mirrorCtx) mirrorCtx.drawImage(canvas, 0, 0, mirror.width, mirror.height);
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
  if (job.isStill) return;
  const spent = performance.now() - now;
  // a smoother frame rate while the previous look fades out (2026-12-15: 60 fps, 40 showed small steps)
  timer = setTimeout(tick, Math.max(4, 1000 / (fade ? 60 : FPS) - spent));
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
    const fadeImage = msg.fadeMs && job && !msg.isStill ? new OffscreenCanvas(canvas.width, canvas.height) : null;
    fadeImage?.getContext("2d")!.drawImage(canvas, 0, 0);
    job = makeJob(msg.bg, msg.width, msg.height, msg.scale ?? 1, msg.isStill);
    // the fade's clock starts once the new look is built, so none of it is spent on a frozen frame
    if (fadeImage && msg.fadeMs) fade = { image: fadeImage, startedAt: performance.now(), ms: msg.fadeMs };
    canvas.width = job.W;
    canvas.height = job.H;
    loopPos = 0;
    lastTick = performance.now();
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (isPaused) draw();
    else tick();
    scope.postMessage({ type: "ready" });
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
