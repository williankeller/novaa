// Renders the animated README logo with Novaa's real canvas engine.
// Mirrors the draw loop in client/src/components/NovaOrb.tsx (60fps sim, 30fps output),
// so the logo always matches the app. Usage: `npm run logo` (needs ffmpeg on PATH).
import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  STATES,
  createColors,
  createSmoothedState,
  stateColors,
  type NovaStateName,
} from '../client/src/engine/states.ts';
import { updateSmoothed, drawFrame } from '../client/src/engine/renderer.ts';

const SIZE = 320; // 2x the README display size, for sharp retina rendering
const OUT = mkdtempSync(join(tmpdir(), 'novaa-logo-'));
const DEST = '.github/assets/logo.webp';
const SIM_FPS = 60;
const OUT_FPS = 30;
const STEP = SIM_FPS / OUT_FPS;
const FADE_S = 0.8;
const ZOOM = 1.45; // orb fills more of the tile than in the full-screen app
const OFF = (SIZE / 2) * (1 - ZOOM);

// A tiny conversation: rest → you talk → it thinks → it answers → rest
const TIMELINE: Array<[NovaStateName, number]> = [
  ['idle', 1.8],
  ['listening', 2.2],
  ['thinking', 1.6],
  ['speaking', 2.8],
  ['idle', 1.8],
];

// Deterministic pseudo-random for audio texture
let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// Speech-like amplitude: syllable bursts with a slower phrase envelope
function speechAmp(t: number, base: number): number {
  const syll = Math.max(0, Math.sin(t * 0.21)) ** 1.5;
  const phrase = 0.55 + 0.45 * Math.sin(t * 0.037);
  return base * syll * phrase * (0.75 + 0.5 * rand());
}

const canvas = createCanvas(SIZE, SIZE);
const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
const out = createCanvas(SIZE, SIZE);
const octx = out.getContext('2d');

const sm = createSmoothedState();
const colors = createColors();

const totalSim = Math.round(TIMELINE.reduce((s, [, d]) => s + d, 0) * SIM_FPS);
const fadeSim = Math.round(FADE_S * SIM_FPS);
const frames: Uint8ClampedArray[] = [];

const radius = SIZE * 0.22;
function maskTile() {
  octx.clearRect(0, 0, SIZE, SIZE);
  octx.save();
  octx.beginPath();
  octx.roundRect(0, 0, SIZE, SIZE, radius);
  octx.clip();
  octx.drawImage(canvas, 0, 0);
  octx.restore();
  return new Uint8ClampedArray(octx.getImageData(0, 0, SIZE, SIZE).data);
}

let t = 0;
for (let f = 0; f < totalSim + fadeSim; f++) {
  // which state are we in?
  let acc = 0;
  let state: NovaStateName = 'idle';
  const sec = (f % totalSim) / SIM_FPS;
  for (const [s, d] of TIMELINE) {
    if (sec < acc + d) {
      state = s;
      break;
    }
    acc += d;
  }
  const target = STATES[state];
  updateSmoothed(sm, target, colors, stateColors(state));

  // Same audio boost formula as NovaOrb.tsx
  let boost = { waveAmp: 0, glow: 0, pulse: 0, waveSpd: 0 };
  if (state === 'listening') {
    const amp = speechAmp(t, 0.35),
      freq = 0.35 + 0.1 * rand();
    boost = { waveAmp: amp * 0.8, glow: amp * 0.05, pulse: amp * 0.002, waveSpd: freq * 0.002 };
  } else if (state === 'speaking') {
    const amp = speechAmp(t * 1.3, 0.45),
      freq = 0.4 + 0.15 * rand();
    boost = { waveAmp: amp * 5, glow: amp * 0.15, pulse: amp * 0.01, waveSpd: freq * 0.008 };
  }
  sm.waveAmp += boost.waveAmp;
  sm.glow += boost.glow;
  sm.pulse += boost.pulse;
  sm.waveSpd += boost.waveSpd;
  ctx.setTransform(ZOOM, 0, 0, ZOOM, OFF, OFF);
  drawFrame(ctx, SIZE, SIZE, t, sm, colors, target);
  sm.waveAmp -= boost.waveAmp;
  sm.glow -= boost.glow;
  sm.pulse -= boost.pulse;
  sm.waveSpd -= boost.waveSpd;
  t++;

  if (f % STEP === 0) frames.push(maskTile());
}

// Seamless loop: crossfade the overrun tail into the head
const loopLen = totalSim / STEP;
const fadeLen = fadeSim / STEP;
for (let i = 0; i < fadeLen; i++) {
  const a = i / fadeLen; // 0 → tail, 1 → head
  const head = frames[i],
    tail = frames[loopLen + i];
  for (let p = 0; p < head.length; p++) head[p] = tail[p] * (1 - a) + head[p] * a;
}

const img = octx.createImageData(SIZE, SIZE);
for (let i = 0; i < loopLen; i++) {
  img.data.set(frames[i]);
  octx.putImageData(img, 0, 0);
  writeFileSync(join(OUT, `f${String(i).padStart(4, '0')}.png`), out.toBuffer('image/png'));
}
execFileSync('ffmpeg', [
  '-y',
  '-loglevel',
  'error',
  '-framerate',
  String(OUT_FPS),
  '-i',
  join(OUT, 'f%04d.png'),
  '-c:v',
  'libwebp_anim',
  '-lossless',
  '0',
  '-quality',
  '80',
  '-loop',
  '0',
  '-pix_fmt',
  'yuva420p',
  DEST,
]);
rmSync(OUT, { recursive: true, force: true });
console.log(`${loopLen} frames @ ${OUT_FPS}fps, ${SIZE}px → ${DEST}`);
