// Synthesised sound effects, so there are no audio files to load.

import { read, write } from './storage.js';

const MIX_GAIN = 1.5;
const MAX_GAIN = 1; // the loudest effects peak just under full scale
const DEFAULT_VOLUME = 80;
const MUTED_KEY = 'crumbleblocks.muted';
const VOLUME_KEY = 'crumbleblocks.volume';

let ctx = null;
let mix = null; // every effect feeds this
let master = null; // the player's volume
let noise = null;
let muted = read(MUTED_KEY) === 'yes';
let volume = Number(read(VOLUME_KEY)) || DEFAULT_VOLUME; // 1 to 100, kept while muted

/** Curved, because loudness is not heard linearly. */
const gainLevel = () => (muted ? 0 : MAX_GAIN * (volume / 100) ** 1.5);

export const isMuted = () => muted;

/** What the player hears, 0 to 100. */
export const getVolume = () => (muted ? 0 : volume);

export function setMuted(value) {
  muted = value;
  write(MUTED_KEY, value ? 'yes' : 'no');
  if (master) master.gain.value = gainLevel();
}

/** Zero mutes, and unmuting later brings back the previous level. */
export function setVolume(value) {
  if (value > 0) {
    volume = Math.min(100, value);
    write(VOLUME_KEY, String(volume));
  }
  setMuted(value <= 0);
}

/** Browsers only allow audio after a click or key press, so call this from one. */
export function wakeSound() {
  if (!ctx) {
    if (!window.AudioContext) return;
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = gainLevel();
    mix = ctx.createGain();
    mix.gain.value = MIX_GAIN;
    // The compressor keeps a four-line clear from distorting. Volume comes after
    // it, so turning up the volume never changes the character of the sound.
    mix.connect(ctx.createDynamicsCompressor()).connect(master).connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  }
  ctx.resume().catch(() => {});
}

export function pauseSound() {
  ctx?.suspend().catch(() => {});
}

const between = (min, max) => min + Math.random() * (max - min);

function envelope(at, peak, attack, decay) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(peak, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  gain.connect(mix);
  return gain;
}

function burst(at, { filter, frequency, q = 1, peak, attack = 0.001, decay }) {
  const source = ctx.createBufferSource();
  source.buffer = noise;
  source.loop = true;
  const shape = ctx.createBiquadFilter();
  shape.type = filter;
  shape.frequency.value = frequency;
  shape.Q.value = q;
  source.connect(shape).connect(envelope(at, peak, attack, decay));
  source.start(at, Math.random());
  source.stop(at + attack + decay + 0.02);
}

function thud(at, { from, to, peak, decay }) {
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + decay);
  osc.connect(envelope(at, peak, 0.002, decay));
  osc.start(at);
  osc.stop(at + decay + 0.03);
}

/** A heavy brick landing; longer falls hit harder. */
export function playThud(rows) {
  if (!ctx || muted) return;
  const at = ctx.currentTime + 0.005;
  const force = 0.55 + Math.min(1, rows / 18) * 0.45;
  thud(at, { from: 170, to: 48, peak: 1.1 * force, decay: 0.32 });
  // Laptop and phone speakers lose the low note, so add some audible knock.
  thud(at, { from: 330, to: 110, peak: 0.45 * force, decay: 0.1 });
  burst(at, { filter: 'lowpass', frequency: 650, peak: 1.1 * force, decay: 0.12 });
}

/** A brick settling gently under its own weight. */
export function playTap() {
  if (!ctx || muted) return;
  const at = ctx.currentTime + 0.005;
  thud(at, { from: 240, to: 95, peak: 0.55, decay: 0.14 });
  burst(at, { filter: 'lowpass', frequency: 900, peak: 0.5, decay: 0.055 });
}

/** Snapping bricks, then falling rubble, stretched to match the animation. */
export function playCrumble(durationMs, rows) {
  if (!ctx || muted) return;
  const start = ctx.currentTime + 0.01;
  const length = durationMs / 1000;
  const size = 0.7 + rows * 0.1;

  thud(start, { from: 150, to: 50, peak: 0.5 * size, decay: 0.14 });
  const snaps = 7 + rows * 2;
  for (let i = 0; i < snaps; i += 1) {
    const at = start + ((i + Math.random()) / snaps) * 0.4 * length;
    burst(at, {
      filter: 'bandpass',
      frequency: between(1400, 4200),
      q: 2.5,
      peak: between(0.3, 0.8) * size,
      decay: between(0.015, 0.05),
    });
  }

  burst(start + 0.26 * length, {
    filter: 'lowpass',
    frequency: 420,
    peak: 0.7 * size,
    attack: 0.12 * length,
    decay: 0.9 * length,
  });
  const stones = 12 + rows * 5;
  for (let i = 0; i < stones; i += 1) {
    // Squaring bunches the stones early, leaving a few stragglers.
    const at = start + (0.32 + Math.random() ** 2 * 0.95) * length;
    const pitch = between(110, 320);
    thud(at, { from: pitch, to: pitch * 0.5, peak: between(0.06, 0.24) * size, decay: between(0.03, 0.08) });
    burst(at, {
      filter: 'bandpass',
      frequency: between(500, 1800),
      q: 1.5,
      peak: between(0.08, 0.3) * size,
      decay: between(0.02, 0.06),
    });
  }
}
