import { rgbString, lerp, lerpRgb, frameRate, type RGB } from './math';
import type { StateConfig, SmoothedState } from './states';

const LERP_RATE = 0.05;

/** The canvas look. The orb is drawn as translucent color over this background. */
export const THEME = {
  /** Painted every frame (also creates the soft motion trail). */
  background: '255,255,255',
  /** Subtle radial wash behind the orb: center → edge. */
  backgroundGradient: ['#ffffff', '#fbfbfe', '#f4f4fa'],
  /** Multiplies every color's opacity, so the orb reads on a light background. */
  ink: 1.8,
};
const TWO_PI = Math.PI * 2;

// Pre-compute for wave paths
const WAVE_PTS = 50;
const waveAngles: number[] = [];
for (let i = 0; i <= WAVE_PTS; i++) {
  waveAngles[i] = (i / WAVE_PTS) * TWO_PI;
}

export interface FrameInput {
  /** Extra wave speed from audio this frame. */
  waveSpdBoost?: number;
  /** 0–1 loudness of the person's voice while listening. */
  voice?: number;
}

/**
 * Eases the smoothed values toward the target state and advances the orb's motion.
 * `dt` is the frame length in sixtieths of a second (1 at 60fps, 0.5 at 120fps).
 */
export function updateSmoothed(
  sm: SmoothedState,
  target: StateConfig,
  colors: RGB[],
  targetColors: RGB[],
  dt = 1,
  { waveSpdBoost = 0, voice = 0 }: FrameInput = {},
): void {
  const r = frameRate(LERP_RATE, dt);
  sm.baseR = lerp(sm.baseR, target.baseR, r);
  sm.pulse = lerp(sm.pulse, target.pulse, r);
  sm.pulseSpd = lerp(sm.pulseSpd, target.pulseSpd, r);
  sm.waveSpd = lerp(sm.waveSpd, target.waveSpd, r);
  sm.waveAmp = lerp(sm.waveAmp, target.waveAmp, r);
  sm.glow = lerp(sm.glow, target.glow, r);
  sm.rot = lerp(sm.rot, target.rot, r);
  sm.drift = lerp(sm.drift, target.drift, r);
  sm.attention = lerp(sm.attention, target.attention, r);
  sm.voice = voice;
  sm.rotAngle += sm.rot * dt;
  sm.wavePhase += (sm.waveSpd + waveSpdBoost) * dt;
  sm.pulsePhase += sm.pulseSpd * dt;
  // Inward rings: a slow, patient pull when quiet; they rush in while the person talks
  sm.ripplePhase += (0.004 + voice * 0.012) * dt;

  const rc = frameRate(LERP_RATE * 1.5, dt);
  for (let i = 0; i < 4; i++) lerpRgb(colors[i], targetColors[i], rc);
}

export interface DrawOptions {
  /** Frame length in sixtieths of a second. */
  dt?: number;
  /** Keeps the orb centred instead of drifting around (prefers-reduced-motion). */
  reducedMotion?: boolean;
}

/**
 * Draws one frame without changing `sm`. `t` is the elapsed time in sixtieths of a second, so every
 * speed constant below reads as "per frame at 60fps", independent of refresh rate.
 */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  sm: SmoothedState,
  colors: RGB[],
  target: StateConfig,
  { dt = 1, reducedMotion = false }: DrawOptions = {},
): void {
  const baseCx = w / 2;
  const baseCy = h / 2;
  const minD = Math.min(w, h);

  // Ambient breathing — slow layered sine waves for organic feel
  const breath1 = Math.sin(t * 0.003) * 0.5 + 0.5; // 0..1, very slow
  const breath2 = Math.sin(t * 0.0017 + 1.3) * 0.5 + 0.5; // offset phase
  const breathScale = 1 + (breath1 * 0.008 + breath2 * 0.005); // subtle size shift

  const R = minD * sm.baseR * breathScale + Math.sin(sm.pulsePhase) * minD * sm.pulse;
  const rot = sm.rotAngle;

  // Gentle wandering center — breathes position too
  // ...and holds still when it's paying attention (sm.drift drops while listening)
  const drift = reducedMotion ? 0 : (4 + breath1 * 3) * sm.drift;
  const wobble = reducedMotion ? 0 : sm.drift;
  const cx = baseCx + Math.sin(t * 0.005) * drift + Math.sin(t * 0.011) * 2 * wobble;
  const cy = baseCy + Math.cos(t * 0.007) * drift + Math.cos(t * 0.009) * 1.5 * wobble;

  // Pre-compute rgbStrings once per frame (4 colors used everywhere)
  const c0 = rgbString(colors[0]);
  const c1 = rgbString(colors[1]);
  const c2 = rgbString(colors[2]);
  const c3 = rgbString(colors[3]);
  const cs = [c0, c1, c2, c3];

  // Fluid trail afterglow: 85% of the previous frame is covered per 60fps frame
  ctx.fillStyle = `rgba(${THEME.background},${(1 - Math.pow(0.15, dt)).toFixed(4)})`;
  ctx.fillRect(0, 0, w, h);

  // Background gradient
  ctx.globalAlpha = 0.6;
  const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, minD * 0.8);
  bg.addColorStop(0, THEME.backgroundGradient[0]);
  bg.addColorStop(0.5, THEME.backgroundGradient[1]);
  bg.addColorStop(1, THEME.backgroundGradient[2]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;

  // Atmospheric glow — breathes with ambient cycle
  const glowBreath = sm.glow * (1 + breath1 * 0.15 + breath2 * 0.1);
  const atm = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, R * 3.5);
  atm.addColorStop(0, `rgba(${c0},${glowBreath * 0.1})`);
  atm.addColorStop(0.5, `rgba(${c1},${glowBreath * 0.04})`);
  atm.addColorStop(1, `rgba(${c1},0)`);
  ctx.fillStyle = atm;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(cx, cy);

  if (sm.attention > 0.01) drawRipples(ctx, R, sm, cs);
  drawWaves(ctx, R, rot, sm, cs, target);
  drawBlobs(ctx, R, t, sm, cs);
  drawSpecular(ctx, R, sm);
  drawBloom(ctx, R, sm, cs);

  ctx.restore();
}

function drawWaves(
  ctx: CanvasRenderingContext2D,
  R: number,
  rot: number,
  sm: SmoothedState,
  cs: string[],
  target: StateConfig,
): void {
  const waveCount = Math.round(lerp(sm.glow < 0.5 ? 5 : 7, target.waves, 0.01));
  const tWave = sm.wavePhase;
  const tWave07 = sm.wavePhase * 0.7;
  const tWave13 = sm.wavePhase * 1.3;
  const amp = sm.waveAmp;
  const amp05 = amp * 0.5;
  const amp03 = amp * 0.3;
  const r07 = R * 0.7;

  for (let wv = 0; wv < waveCount; wv++) {
    const wo = (wv / target.waves) * TWO_PI;
    const rotOff = rot * (1 + wv * 0.3);
    ctx.beginPath();
    for (let i = 0; i <= WAVE_PTS; i++) {
      const a = waveAngles[i];
      const n =
        Math.sin(a * 3 + tWave + wo) * amp +
        Math.sin(a * 5 - tWave07 + wo) * amp05 +
        Math.sin(a * 7 + tWave13 + wo * 2) * amp03;
      const wr = r07 + n;
      const ar = a + rotOff;
      const x = Math.cos(ar) * wr;
      const y = Math.sin(ar) * wr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const wa = (0.06 + (wv / target.waves) * 0.08) * sm.glow * THEME.ink;
    const wg = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
    wg.addColorStop(0, `rgba(${cs[wv % 4]},${wa * 2})`);
    wg.addColorStop(0.7, `rgba(${cs[(wv + 1) % 4]},${wa})`);
    wg.addColorStop(1, `rgba(${cs[(wv + 1) % 4]},0)`);
    ctx.fillStyle = wg;
    ctx.fill();
  }
}

/** Rings that travel inward toward the orb and fade as they arrive, like sound being taken in. */
function drawRipples(ctx: CanvasRenderingContext2D, R: number, sm: SmoothedState, cs: string[]): void {
  const RINGS = 3;
  for (let i = 0; i < RINGS; i++) {
    const p = (sm.ripplePhase + i / RINGS) % 1; // 0 = far out, 1 = arriving at the orb
    const radius = R * (2 - p * 0.85);
    const fade = Math.sin(p * Math.PI); // fade in from nothing, fade out on arrival
    const alpha = sm.attention * fade * (0.12 + sm.voice * 0.16) * THEME.ink;
    ctx.strokeStyle = `rgba(${cs[i % 2]},${alpha.toFixed(3)})`;
    ctx.lineWidth = 1 + sm.voice * 0.6;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TWO_PI);
    ctx.stroke();
  }
}

function drawBlobs(ctx: CanvasRenderingContext2D, R: number, t: number, sm: SmoothedState, cs: string[]): void {
  for (let b = 0; b < 4; b++) {
    const ba = t * 0.008 * (b + 1) + b * Math.PI * 0.5;
    const bd = R * 0.3 * Math.sin(t * 0.012 + b);
    const bx = Math.cos(ba) * bd;
    const by = Math.sin(ba) * bd;
    const br = R * (0.25 + 0.15 * Math.sin(t * 0.015 + b * 2));
    const bg = ctx.createRadialGradient(bx, by, 0, bx, by, br);
    const ink = sm.glow * THEME.ink;
    bg.addColorStop(0, `rgba(${cs[b % 4]},${0.3 * ink})`);
    bg.addColorStop(0.6, `rgba(${cs[(b + 2) % 4]},${0.12 * ink})`);
    bg.addColorStop(1, `rgba(${cs[(b + 2) % 4]},0)`);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, TWO_PI);
    ctx.fill();
  }
}

function drawSpecular(ctx: CanvasRenderingContext2D, R: number, sm: SmoothedState): void {
  const sp = ctx.createRadialGradient(-R * 0.25, -R * 0.3, R * 0.05, -R * 0.1, -R * 0.15, R * 0.6);
  sp.addColorStop(0, `rgba(255,255,255,${0.25 * sm.glow})`);
  sp.addColorStop(0.5, `rgba(255,255,255,${0.06 * sm.glow})`);
  sp.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sp;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, TWO_PI);
  ctx.fill();
}

function drawBloom(ctx: CanvasRenderingContext2D, R: number, sm: SmoothedState, cs: string[]): void {
  const bl = ctx.createRadialGradient(0, 0, R * 0.9, 0, 0, R * 2.2);
  bl.addColorStop(0, `rgba(${cs[0]},${0.1 * sm.glow * THEME.ink})`);
  bl.addColorStop(0.3, `rgba(${cs[2]},${0.05 * sm.glow * THEME.ink})`);
  bl.addColorStop(1, `rgba(${cs[2]},0)`);
  ctx.fillStyle = bl;
  ctx.beginPath();
  ctx.arc(0, 0, R * 2.2, 0, TWO_PI);
  ctx.fill();
}
