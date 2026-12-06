// The landing page's orb: Novaa's real canvas engine (copied from client/src/engine),
// driven by the state dial, a simulated voice while "speaking", and optionally your mic.

import { STATES, createColors, createSmoothedState, stateColors, type NovaStateName } from './engine/states';
import { drawFrame, updateSmoothed } from './engine/renderer';
import { AudioReaction, withReaction } from './engine/reaction';
import { createAnalyser, type AudioAnalyser } from './audio';

const CAPTIONS: Record<NovaStateName, string> = {
  idle: 'Deep indigo, slow breathing. Waiting for you.',
  listening: 'Cyan, holding still. Its waves follow your voice.',
  thinking: 'Warm orange, drawn in and spinning faster.',
  speaking: "Violet. Its waves follow Novaa's own voice.",
};
const ORDER: NovaStateName[] = ['idle', 'listening', 'thinking', 'speaking'];
const CYCLE_MS = 4200;
const FRAME_MS = 1000 / 60;

const hero = document.querySelector<HTMLElement>('.hero')!;
const canvas = document.querySelector<HTMLCanvasElement>('.orb')!;
const ctx = canvas.getContext('2d')!;
const caption = document.querySelector<HTMLElement>('.dial-caption')!;
const micBtn = document.querySelector<HTMLButtonElement>('.mic-btn')!;
const dialButtons = [...document.querySelectorAll<HTMLButtonElement>('.dial button')];

const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

let state: NovaStateName = 'idle';
let mic: { analyser: AudioAnalyser; stop: () => void } | null = null;

function setState(next: NovaStateName) {
  state = next;
  hero.dataset.state = next;
  caption.textContent = mic && next === 'listening' ? 'Listening to you. Say something.' : CAPTIONS[next];
  for (const b of dialButtons) b.setAttribute('aria-checked', String(b.dataset.state === next));
}

// Shows each state in turn until someone picks one (not with reduced motion: it stays put)
let cycle: ReturnType<typeof setInterval> | undefined;
function startCycle() {
  if (motionQuery.matches) return;
  cycle = setInterval(() => setState(ORDER[(ORDER.indexOf(state) + 1) % ORDER.length]), CYCLE_MS);
}
function stopCycle() {
  clearInterval(cycle);
  cycle = undefined;
}
startCycle();

dialButtons.forEach((button, i) => {
  button.addEventListener('click', () => {
    stopCycle();
    setState(button.dataset.state as NovaStateName);
  });
  // Arrow keys move along the radio group
  button.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = dialButtons[(i + step + dialButtons.length) % dialButtons.length];
    next.focus();
    next.click();
  });
});

micBtn.addEventListener('click', async () => {
  if (mic) {
    mic.stop();
    mic = null;
    micBtn.textContent = 'Let it hear you';
    setState('idle');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const audioCtx = new AudioContext();
    const node = audioCtx.createAnalyser();
    node.fftSize = 256;
    audioCtx.createMediaStreamSource(stream).connect(node);
    mic = {
      analyser: createAnalyser(node),
      stop: () => {
        stream.getTracks().forEach((t) => t.stop());
        void audioCtx.close();
      },
    };
    stopCycle();
    micBtn.textContent = 'Stop listening';
    setState('listening');
  } catch {
    caption.textContent = "Your microphone is blocked, so the orb can't hear you. Allow it in the site settings.";
  }
});

// A made-up voice level for the speaking state: syllables and pauses, like speech
function fakeVoice(t: number): AudioAnalyser {
  const syllables = Math.max(0, Math.sin(t * 0.21) * 0.6 + Math.sin(t * 0.083 + 1) * 0.5);
  const phrase = Math.sin(t * 0.017) > -0.55 ? 1 : 0.1; // short pauses between phrases
  const level = Math.min(1, syllables * phrase * 0.55);
  return { getAmplitude: () => level, getFrequency: () => 0.4 + 0.15 * Math.sin(t * 0.05) };
}

const sm = createSmoothedState();
const colors = createColors();
const reaction = new AudioReaction();
let size = { w: 0, h: 0 };
let t = 0;
let last = performance.now();

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  size = { w: canvas.clientWidth, h: canvas.clientHeight };
  canvas.width = Math.floor(size.w * dpr);
  canvas.height = Math.floor(size.h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
new ResizeObserver(resize).observe(canvas);
resize();

// Only animate while the orb is on screen
let visible = true;
new IntersectionObserver(([entry]) => (visible = entry.isIntersecting)).observe(canvas);

function frame(now: number) {
  requestAnimationFrame(frame);
  const reduced = motionQuery.matches;
  const dt = Math.min((now - last) / FRAME_MS, 4) * (reduced ? 0.4 : 1);
  last = now;
  if (!visible || size.w < 10) return;
  t += dt;

  const sound = state === 'listening' && mic ? mic.analyser : state === 'speaking' ? fakeVoice(t) : null;
  const r = reaction.update(
    state,
    sound ? sound.getAmplitude() : null,
    sound ? sound.getFrequency() : 0,
    dt,
    reduced ? 0.5 : 1,
  );
  updateSmoothed(sm, STATES[state], colors, stateColors(state), dt, { waveSpdBoost: r.waveSpd, voice: r.voice });
  drawFrame(ctx, size.w, size.h, t, withReaction(sm, r), colors, STATES[state], { dt, reducedMotion: reduced });
}
requestAnimationFrame(frame);

// Copy the install commands
const copyBtn = document.querySelector<HTMLButtonElement>('.copy-btn')!;
copyBtn.addEventListener('click', async () => {
  const code = document.querySelector('.code code')!.textContent ?? '';
  try {
    await navigator.clipboard.writeText(code);
    copyBtn.textContent = 'Copied';
  } catch {
    copyBtn.textContent = 'Select and copy';
  }
  setTimeout(() => (copyBtn.textContent = 'Copy'), 2000);
});
