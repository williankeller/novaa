import { rgbString, lerpHexColor, lerp, smoothNoise } from './math';
import type { StateConfig, SmoothedState } from './states';
import type { ParticleData } from './particles';

const LERP_RATE = 0.05;
const TWO_PI = Math.PI * 2;

// Pre-compute sine/cosine tables for orb edge (64 segments instead of 120)
const ORB_SEGMENTS = 64;
const orbCos: number[] = [];
const orbSin: number[] = [];
for (let i = 0; i <= ORB_SEGMENTS; i++) {
  const a = (i / ORB_SEGMENTS) * TWO_PI;
  orbCos[i] = Math.cos(a);
  orbSin[i] = Math.sin(a);
}

// Pre-compute for wave paths (50 points instead of 100)
const WAVE_PTS = 50;
const waveCos: number[] = [];
const waveSin: number[] = [];
const waveAngles: number[] = [];
for (let i = 0; i <= WAVE_PTS; i++) {
  const a = (i / WAVE_PTS) * TWO_PI;
  waveAngles[i] = a;
  waveCos[i] = Math.cos(a);
  waveSin[i] = Math.sin(a);
}

export function updateSmoothed(
  sm: SmoothedState,
  target: StateConfig,
  colors: string[],
): void {
  sm.baseR = lerp(sm.baseR, target.baseR, LERP_RATE);
  sm.pulse = lerp(sm.pulse, target.pulse, LERP_RATE);
  sm.pulseSpd = lerp(sm.pulseSpd, target.pulseSpd, LERP_RATE);
  sm.waveSpd = lerp(sm.waveSpd, target.waveSpd, LERP_RATE);
  sm.waveAmp = lerp(sm.waveAmp, target.waveAmp, LERP_RATE);
  sm.glow = lerp(sm.glow, target.glow, LERP_RATE);
  sm.rot = lerp(sm.rot, target.rot, LERP_RATE);

  for (let i = 0; i < 4; i++) {
    colors[i] = lerpHexColor(colors[i], target.colors[i], LERP_RATE * 1.5);
  }
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  sm: SmoothedState,
  colors: string[],
  target: StateConfig,
  particles: ParticleData[],
): void {
  const baseCx = w / 2;
  const baseCy = h / 2;
  const minD = Math.min(w, h);

  const R = minD * sm.baseR + Math.sin(t * sm.pulseSpd) * minD * sm.pulse;
  sm.rotAngle += sm.rot;
  const rot = sm.rotAngle;

  const cx = baseCx + Math.sin(t * 0.007) * 3 + Math.sin(t * 0.013) * 2;
  const cy = baseCy + Math.cos(t * 0.009) * 2.5 + Math.cos(t * 0.011) * 1.5;

  // Pre-compute rgbStrings once per frame (4 colors used everywhere)
  const c0 = rgbString(colors[0]);
  const c1 = rgbString(colors[1]);
  const c2 = rgbString(colors[2]);
  const c3 = rgbString(colors[3]);
  const cs = [c0, c1, c2, c3];

  // Fluid trail afterglow
  ctx.fillStyle = 'rgba(3,3,10,0.85)';
  ctx.fillRect(0, 0, w, h);

  // Background gradient
  ctx.globalAlpha = 0.6;
  const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, minD * 0.8);
  bg.addColorStop(0, '#0f0f1e');
  bg.addColorStop(0.5, '#08081a');
  bg.addColorStop(1, '#03030a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;

  // Atmospheric glow
  const atm = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, R * 3.5);
  atm.addColorStop(0, `rgba(${c0},${sm.glow * 0.1})`);
  atm.addColorStop(0.5, `rgba(${c1},${sm.glow * 0.04})`);
  atm.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = atm;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(cx, cy);

  drawParticles(ctx, R, t, sm, cs, particles);
  drawOrb(ctx, R, t, sm, cs);
  drawWaves(ctx, R, t, rot, sm, cs, target);
  drawBlobs(ctx, R, t, sm, cs);
  drawSpecular(ctx, R, sm);
  drawEdgeGlow(ctx, R, sm, cs);
  drawBloom(ctx, R, sm, cs);

  ctx.restore();
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  R: number,
  t: number,
  sm: SmoothedState,
  cs: string[],
  particles: ParticleData[],
): void {
  // Sort in-place (particles z-values are stable, insertion sort is O(n) for nearly-sorted)
  for (let i = 1; i < particles.length; i++) {
    const key = particles[i];
    let j = i - 1;
    while (j >= 0 && particles[j].z > key.z) {
      particles[j + 1] = particles[j];
      j--;
    }
    particles[j + 1] = key;
  }

  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    p.a += p.s * (1 + sm.waveAmp * 0.05);
    const pD = R * (p.d + Math.sin(t * 0.02 + p.ph) * 0.15);
    const px = Math.cos(p.a) * pD;
    const py =
      Math.sin(p.a) * pD * Math.cos(p.tilt) +
      Math.sin(t * 0.01 + p.ph) * pD * 0.1;

    const depthSize = 0.4 + p.z * 0.9;
    const depthAlpha = 0.3 + p.z * 0.7;

    const pa = p.o * sm.glow * (0.5 + 0.5 * Math.sin(t * 0.03 + p.ph)) * depthAlpha;
    const ps = p.sz * (1 + Math.sin(t * 0.02 + p.ph) * 0.3) * depthSize;
    ctx.beginPath();
    ctx.arc(px, py, ps, 0, TWO_PI);
    ctx.fillStyle = `rgba(${cs[Math.floor(p.ph) % 4]},${pa})`;
    ctx.fill();
  }
}

function drawOrb(
  ctx: CanvasRenderingContext2D,
  R: number,
  t: number,
  sm: SmoothedState,
  cs: string[],
): void {
  const og = ctx.createRadialGradient(-R * 0.2, -R * 0.2, R * 0.1, 0, 0, R);
  og.addColorStop(0, `rgba(${cs[2]},0.35)`);
  og.addColorStop(0.5, `rgba(${cs[0]},0.18)`);
  og.addColorStop(0.85, `rgba(${cs[1]},0.08)`);
  og.addColorStop(1, 'rgba(0,0,0,0)');

  // Organic noise distortion — reduced to 64 segments (from 120)
  const glowFactor = 0.04 * (1 + sm.glow * 0.5);
  const tx = t * 0.008;
  const ty = t * 0.006;
  ctx.beginPath();
  for (let i = 0; i <= ORB_SEGMENTS; i++) {
    const noiseVal = smoothNoise(orbCos[i] * 2 + tx, orbSin[i] * 2 + ty);
    const vr = R * (1 + noiseVal * glowFactor);
    const x = orbCos[i] * vr;
    const y = orbSin[i] * vr;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = og;
  ctx.fill();
}

function drawWaves(
  ctx: CanvasRenderingContext2D,
  R: number,
  t: number,
  rot: number,
  sm: SmoothedState,
  cs: string[],
  target: StateConfig,
): void {
  const waveCount = Math.round(lerp(sm.glow < 0.5 ? 5 : 7, target.waves, 0.01));
  const tWave = t * sm.waveSpd;
  const tWave07 = t * sm.waveSpd * 0.7;
  const tWave13 = t * sm.waveSpd * 1.3;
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
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
    const wa = (0.06 + (wv / target.waves) * 0.08) * sm.glow;
    const wg = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
    wg.addColorStop(0, `rgba(${cs[wv % 4]},${wa * 2})`);
    wg.addColorStop(0.7, `rgba(${cs[(wv + 1) % 4]},${wa})`);
    wg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = wg;
    ctx.fill();
  }
}

function drawBlobs(
  ctx: CanvasRenderingContext2D,
  R: number,
  t: number,
  sm: SmoothedState,
  cs: string[],
): void {
  for (let b = 0; b < 4; b++) {
    const ba = t * 0.008 * (b + 1) + b * Math.PI * 0.5;
    const bd = R * 0.3 * Math.sin(t * 0.012 + b);
    const bx = Math.cos(ba) * bd;
    const by = Math.sin(ba) * bd;
    const br = R * (0.25 + 0.15 * Math.sin(t * 0.015 + b * 2));
    const bg = ctx.createRadialGradient(bx, by, 0, bx, by, br);
    bg.addColorStop(0, `rgba(${cs[b % 4]},${0.3 * sm.glow})`);
    bg.addColorStop(0.6, `rgba(${cs[(b + 2) % 4]},${0.12 * sm.glow})`);
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, TWO_PI);
    ctx.fill();
  }
}

function drawSpecular(
  ctx: CanvasRenderingContext2D,
  R: number,
  sm: SmoothedState,
): void {
  const sp = ctx.createRadialGradient(
    -R * 0.25, -R * 0.3, R * 0.05,
    -R * 0.1, -R * 0.15, R * 0.6,
  );
  sp.addColorStop(0, `rgba(255,255,255,${0.25 * sm.glow})`);
  sp.addColorStop(0.5, `rgba(255,255,255,${0.06 * sm.glow})`);
  sp.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sp;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, TWO_PI);
  ctx.fill();
}

function drawEdgeGlow(
  ctx: CanvasRenderingContext2D,
  R: number,
  sm: SmoothedState,
  cs: string[],
): void {
  const eg = ctx.createRadialGradient(0, 0, R * 0.85, 0, 0, R * 1.15);
  eg.addColorStop(0, 'rgba(0,0,0,0)');
  eg.addColorStop(0.5, `rgba(${cs[0]},${0.18 * sm.glow})`);
  eg.addColorStop(0.8, `rgba(${cs[1]},${0.28 * sm.glow})`);
  eg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = eg;
  ctx.beginPath();
  ctx.arc(0, 0, R * 1.15, 0, TWO_PI);
  ctx.fill();
}

function drawBloom(
  ctx: CanvasRenderingContext2D,
  R: number,
  sm: SmoothedState,
  cs: string[],
): void {
  const bl = ctx.createRadialGradient(0, 0, R * 0.9, 0, 0, R * 2.2);
  bl.addColorStop(0, `rgba(${cs[0]},${0.1 * sm.glow})`);
  bl.addColorStop(0.3, `rgba(${cs[2]},${0.05 * sm.glow})`);
  bl.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bl;
  ctx.beginPath();
  ctx.arc(0, 0, R * 2.2, 0, TWO_PI);
  ctx.fill();
}
