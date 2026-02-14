import { rgbString, lerpHexColor, lerp } from './math';
import type { StateConfig, SmoothedState } from './states';
import type { ParticleData } from './particles';

const LERP_RATE = 0.03;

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
  const cx = w / 2;
  const cy = h / 2;
  const minD = Math.min(w, h);
  const R = minD * sm.baseR + Math.sin(t * sm.pulseSpd) * minD * sm.pulse;
  const rot = t * sm.rot;

  ctx.clearRect(0, 0, w, h);

  // Background
  const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, minD * 0.8);
  bg.addColorStop(0, '#0f0f1e');
  bg.addColorStop(0.5, '#08081a');
  bg.addColorStop(1, '#03030a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Atmospheric glow
  const atm = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, R * 3.5);
  atm.addColorStop(0, `rgba(${rgbString(colors[0])},${sm.glow * 0.1})`);
  atm.addColorStop(0.5, `rgba(${rgbString(colors[1])},${sm.glow * 0.04})`);
  atm.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = atm;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(cx, cy);

  // Energy rings
  drawRings(ctx, R, rot, t, sm, colors);

  // Particles
  drawParticles(ctx, R, t, sm, colors, particles);

  // Main orb
  drawOrb(ctx, R, sm, colors);

  // Inner flowing waves
  drawWaves(ctx, R, t, rot, sm, colors, target);

  // Fluid blobs
  drawBlobs(ctx, R, t, sm, colors);

  // Specular highlight
  drawSpecular(ctx, R, sm);

  // Edge glow
  drawEdgeGlow(ctx, R, sm, colors);

  // Bloom
  drawBloom(ctx, R, sm, colors);

  ctx.restore();
}

function drawRings(
  ctx: CanvasRenderingContext2D,
  R: number,
  rot: number,
  t: number,
  sm: SmoothedState,
  colors: string[],
): void {
  for (let r = 0; r < 3; r++) {
    const rR = R * (1.3 + r * 0.25);
    const al = (0.12 - r * 0.03) * sm.glow;
    ctx.save();
    ctx.rotate(rot + r * 0.8);
    ctx.scale(1, 0.15 + r * 0.2);
    ctx.beginPath();
    ctx.arc(0, 0, rR, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${rgbString(colors[r % 4])},${al})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    const as = t * 0.01 * (r + 1);
    ctx.arc(0, 0, rR, as, as + Math.PI * 0.6);
    ctx.strokeStyle = `rgba(${rgbString(colors[(r + 1) % 4])},${al * 2.5})`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  R: number,
  t: number,
  sm: SmoothedState,
  colors: string[],
  particles: ParticleData[],
): void {
  for (const p of particles) {
    p.a += p.s * (1 + sm.waveAmp * 0.05);
    const pD = R * (p.d + Math.sin(t * 0.02 + p.ph) * 0.15);
    const px = Math.cos(p.a) * pD;
    const py =
      Math.sin(p.a) * pD * Math.cos(p.tilt) +
      Math.sin(t * 0.01 + p.ph) * pD * 0.1;
    const pa = p.o * sm.glow * (0.5 + 0.5 * Math.sin(t * 0.03 + p.ph));
    const ps = p.sz * (1 + Math.sin(t * 0.02 + p.ph) * 0.3);
    ctx.beginPath();
    ctx.arc(px, py, ps, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${rgbString(colors[Math.floor(p.ph) % 4])},${pa})`;
    ctx.fill();
  }
}

function drawOrb(
  ctx: CanvasRenderingContext2D,
  R: number,
  _sm: SmoothedState,
  colors: string[],
): void {
  const og = ctx.createRadialGradient(-R * 0.2, -R * 0.2, R * 0.1, 0, 0, R);
  og.addColorStop(0, `rgba(${rgbString(colors[2])},0.35)`);
  og.addColorStop(0.5, `rgba(${rgbString(colors[0])},0.18)`);
  og.addColorStop(0.85, `rgba(${rgbString(colors[1])},0.08)`);
  og.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fillStyle = og;
  ctx.fill();
}

function drawWaves(
  ctx: CanvasRenderingContext2D,
  R: number,
  t: number,
  rot: number,
  sm: SmoothedState,
  colors: string[],
  target: StateConfig,
): void {
  const waveCount = Math.round(lerp(sm.glow < 0.5 ? 5 : 7, target.waves, 0.01));
  for (let wv = 0; wv < waveCount; wv++) {
    const wo = (wv / target.waves) * Math.PI * 2;
    ctx.beginPath();
    for (let i = 0; i <= 100; i++) {
      const a = (i / 100) * Math.PI * 2;
      const n =
        Math.sin(a * 3 + t * sm.waveSpd + wo) * sm.waveAmp +
        Math.sin(a * 5 - t * sm.waveSpd * 0.7 + wo) * sm.waveAmp * 0.5 +
        Math.sin(a * 7 + t * sm.waveSpd * 1.3 + wo * 2) * sm.waveAmp * 0.3;
      const wr = R * 0.7 + n;
      const x = Math.cos(a + rot * (1 + wv * 0.3)) * wr;
      const y = Math.sin(a + rot * (1 + wv * 0.3)) * wr;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
    const wa = (0.06 + (wv / target.waves) * 0.08) * sm.glow;
    const wg = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
    wg.addColorStop(0, `rgba(${rgbString(colors[wv % 4])},${wa * 2})`);
    wg.addColorStop(0.7, `rgba(${rgbString(colors[(wv + 1) % 4])},${wa})`);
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
  colors: string[],
): void {
  for (let b = 0; b < 4; b++) {
    const ba = t * 0.008 * (b + 1) + b * Math.PI * 0.5;
    const bd = R * 0.3 * Math.sin(t * 0.012 + b);
    const bx = Math.cos(ba) * bd;
    const by = Math.sin(ba) * bd;
    const br = R * (0.25 + 0.15 * Math.sin(t * 0.015 + b * 2));
    const bg = ctx.createRadialGradient(bx, by, 0, bx, by, br);
    bg.addColorStop(0, `rgba(${rgbString(colors[b % 4])},${0.3 * sm.glow})`);
    bg.addColorStop(0.6, `rgba(${rgbString(colors[(b + 2) % 4])},${0.12 * sm.glow})`);
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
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
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fill();
}

function drawEdgeGlow(
  ctx: CanvasRenderingContext2D,
  R: number,
  sm: SmoothedState,
  colors: string[],
): void {
  const eg = ctx.createRadialGradient(0, 0, R * 0.85, 0, 0, R * 1.15);
  eg.addColorStop(0, 'rgba(0,0,0,0)');
  eg.addColorStop(0.5, `rgba(${rgbString(colors[0])},${0.18 * sm.glow})`);
  eg.addColorStop(0.8, `rgba(${rgbString(colors[1])},${0.28 * sm.glow})`);
  eg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = eg;
  ctx.beginPath();
  ctx.arc(0, 0, R * 1.15, 0, Math.PI * 2);
  ctx.fill();
}

function drawBloom(
  ctx: CanvasRenderingContext2D,
  R: number,
  sm: SmoothedState,
  colors: string[],
): void {
  const bl = ctx.createRadialGradient(0, 0, R * 0.9, 0, 0, R * 2.2);
  bl.addColorStop(0, `rgba(${rgbString(colors[0])},${0.1 * sm.glow})`);
  bl.addColorStop(0.3, `rgba(${rgbString(colors[2])},${0.05 * sm.glow})`);
  bl.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bl;
  ctx.beginPath();
  ctx.arc(0, 0, R * 2.2, 0, Math.PI * 2);
  ctx.fill();
}
