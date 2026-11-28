import { useEffect, useRef } from 'react';
import type { AudioAnalyser } from '../lib/audio';
import { STATES, createColors, createSmoothedState, stateColors, type NovaStateName } from '../engine/states';
import { updateSmoothed, drawFrame } from '../engine/renderer';
import './NovaOrb.css';

interface NovaOrbProps {
  state: NovaStateName;
  /** Sound to react to (mic while listening, Novaa's voice while speaking). */
  audio?: AudioAnalyser | null;
}

const FRAME_MS = 1000 / 60;
/** With prefers-reduced-motion: slower, calmer, and the orb stays centred. */
const REDUCED_SPEED = 0.4;

export default function NovaOrb({ state, audio = null }: NovaOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The draw loop runs outside React; it reads the latest props from refs
  const stateRef = useRef<NovaStateName>(state);
  const audioRef = useRef<AudioAnalyser | null>(audio);

  useEffect(() => {
    stateRef.current = state;
    audioRef.current = audio;
  }, [state, audio]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const sm = createSmoothedState();
    const colors = createColors();
    let size = { w: 0, h: 0 };
    let frame = 0;
    let t = 0;
    let last = performance.now();

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;
    const onMotionChange = (e: MediaQueryListEvent) => (reducedMotion = e.matches);
    motionQuery.addEventListener('change', onMotionChange);

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      size = { w, h };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (size.w < 10 || size.h < 10) return;

      // Advance by real elapsed time (in 60fps frames) so the orb moves at the
      // same speed on 60Hz, 120Hz and 144Hz screens. Clamp after tab switches.
      const speed = reducedMotion ? REDUCED_SPEED : 1;
      const dt = Math.min((now - last) / FRAME_MS, 4) * speed;
      last = now;
      t += dt;

      const name = stateRef.current;
      const target = STATES[name];
      updateSmoothed(sm, target, colors, stateColors(name), dt);

      // Audio reactivity is a temporary overlay for this frame only — it never mutates the eased values
      let boost = { waveAmp: 0, glow: 0, pulse: 0, waveSpd: 0 };
      const sound = audioRef.current;
      if (sound) {
        const amp = sound.getAmplitude() * (reducedMotion ? 0.5 : 1);
        const freq = sound.getFrequency();
        boost =
          name === 'listening'
            ? { waveAmp: amp * 0.8, glow: amp * 0.05, pulse: amp * 0.002, waveSpd: freq * 0.002 }
            : { waveAmp: amp * 5, glow: amp * 0.15, pulse: amp * 0.01, waveSpd: freq * 0.008 };
      }

      drawFrame(
        ctx,
        size.w,
        size.h,
        t,
        {
          ...sm,
          waveAmp: sm.waveAmp + boost.waveAmp,
          glow: sm.glow + boost.glow,
          pulse: sm.pulse + boost.pulse,
          waveSpd: sm.waveSpd + boost.waveSpd,
        },
        colors,
        target,
        { dt, reducedMotion },
      );
    };

    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      motionQuery.removeEventListener('change', onMotionChange);
    };
  }, []);

  return <canvas ref={canvasRef} className="nova-canvas" aria-hidden="true" />;
}
