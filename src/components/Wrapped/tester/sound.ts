// Wrapped prototype (design review only): soft story sounds, made in the browser with Web Audio (no sound files).
// 2026-12-14 design review: "add sounds to this wrap, next to the cross icon (before) add a sound icon (for on/off
// sound)". On by default; the choice is remembered on this device. Still shots and Figma captures stay silent.
import { useSyncExternalStore } from "react";

import { isStillShot } from "./capture";

const STORAGE_KEY = "wrapped-sound-v1";
const MASTER_VOLUME = 0.55;

export type Sound =
  // Start on the intro: two notes up
  | "start"
  // moving to the next / previous card: a soft swish
  | "next"
  | "back"
  // a number counting up (step = how far along, 0–1, so the ticks rise in pitch)
  | "tick"
  // the number lands (with the pop)
  | "land"
  // a right guess, a top-10% rank (with the confetti)
  | "right"
  // any other answer: soft, not a buzzer
  | "miss"
  // the sound switch turned on
  | "on";

const readIsOn = () => {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
};

let isOn = typeof window === "undefined" ? true : readIsOn();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useIsSoundOn() {
  return useSyncExternalStore(subscribe, () => isOn);
}

export function setIsSoundOn(next: boolean) {
  isOn = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
  } catch {
    // private mode: the choice lasts until the page closes
  }
  listeners.forEach((listener) => listener());
  if (next) playSound("on");
}

let context: AudioContext | null = null;
let master: GainNode | null = null;

function getAudio() {
  if (typeof window === "undefined") return null;
  if (!context) {
    const AudioCtx =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    context = new AudioCtx();
    master = context.createGain();
    master.gain.value = MASTER_VOLUME;
    master.connect(context.destination);
  }
  // browsers start audio paused until the first tap; every sound here follows a tap
  if (context.state === "suspended") void context.resume();
  return context;
}

// one soft note: quick attack, smooth fade
function note(ctx: AudioContext, { freq, at = 0, ms = 160, volume = 0.18, type = "sine", glideTo }: NoteOptions) {
  if (!master) return;
  const start = ctx.currentTime + at / 1000;
  const end = start + ms / 1000;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, end);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(gain).connect(master);
  osc.start(start);
  osc.stop(end + 0.02);
}

type NoteOptions = { freq: number; at?: number; ms?: number; volume?: number; type?: OscillatorType; glideTo?: number };

// a soft swish: filtered noise sweeping up (next) or down (back)
function swish(ctx: AudioContext, isUp: boolean) {
  if (!master) return;
  const ms = 200;
  const length = Math.round((ctx.sampleRate * ms) / 1000);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = 1.2;
  const start = ctx.currentTime;
  const end = start + ms / 1000;
  filter.frequency.setValueAtTime(isUp ? 500 : 2200, start);
  filter.frequency.exponentialRampToValueAtTime(isUp ? 2200 : 500, end);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.12, start + 0.06);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  source.connect(filter).connect(gain).connect(master);
  source.start(start);
  source.stop(end + 0.02);
}

const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const C6 = 1046.5;

export function playSound(sound: Sound, step = 0) {
  if (!isOn || isStillShot) return;
  const ctx = getAudio();
  if (!ctx) return;
  switch (sound) {
    case "start":
      note(ctx, { freq: C5, ms: 180, volume: 0.16 });
      note(ctx, { freq: G5, at: 110, ms: 320, volume: 0.16 });
      note(ctx, { freq: G5 * 2, at: 110, ms: 260, volume: 0.03 });
      return;
    case "next":
      swish(ctx, true);
      return;
    case "back":
      swish(ctx, false);
      return;
    case "tick":
      note(ctx, { freq: 900 + step * 700, ms: 45, volume: 0.07, type: "triangle" });
      return;
    case "land":
      note(ctx, { freq: E5 * 2, ms: 380, volume: 0.12 });
      note(ctx, { freq: G5 * 2, at: 20, ms: 420, volume: 0.06 });
      return;
    case "right":
      [C5, E5, G5, C6].forEach((freq, i) => note(ctx, { freq, at: i * 75, ms: i === 3 ? 420 : 160, volume: 0.14 }));
      return;
    case "miss":
      note(ctx, { freq: 440, ms: 180, volume: 0.12 });
      note(ctx, { freq: 392, at: 130, ms: 320, volume: 0.12 });
      return;
    case "on":
      note(ctx, { freq: 880, ms: 90, volume: 0.1, type: "triangle" });
      return;
  }
}
