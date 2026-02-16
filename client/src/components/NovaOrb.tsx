import { useEffect, useRef } from 'react';
import type { NovaStateName } from '../engine/states';
import type { AudioAnalyser } from '../hooks/useAudioAnalyser';
import { STATES, createSmoothedState } from '../engine/states';
import { createParticles } from '../engine/particles';
import { updateSmoothed, drawFrame } from '../engine/renderer';
import './NovaOrb.css';

interface NovaOrbProps {
  state: NovaStateName;
  audioRef?: React.RefObject<AudioAnalyser | null>;
  onClick?: () => void;
}

export default function NovaOrb({ state, audioRef, onClick }: NovaOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef(0);
  const tRef = useRef(0);
  const stateRef = useRef<NovaStateName>(state);
  const smRef = useRef(createSmoothedState());
  const colRef = useRef([...STATES.idle.colors]);
  const partRef = useRef(createParticles(15));
  const dimRef = useRef({ w: 800, h: 600 });

  // Sync prop to ref
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const p = canvas.parentElement;
      const w = p ? p.clientWidth : window.innerWidth;
      const h = p ? p.clientHeight : window.innerHeight;
      dimRef.current = { w, h };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);
    setTimeout(resize, 100);

    const draw = () => {
      const { w, h } = dimRef.current;
      if (w < 10 || h < 10) {
        resize();
        frameRef.current = requestAnimationFrame(draw);
        return;
      }

      const t = tRef.current++;
      const target = STATES[stateRef.current];
      const sm = smRef.current;
      const colors = colRef.current;

      // Lerp smoothed values toward target (clean, no audio contamination)
      updateSmoothed(sm, target, colors);

      // Compute audio boost as a temporary overlay — does NOT mutate sm
      let audioBoost = { waveAmp: 0, glow: 0, pulse: 0, waveSpd: 0 };
      if (audioRef?.current) {
        const amp = audioRef.current.getAmplitude();
        const freq = audioRef.current.getFrequency();
        if (stateRef.current === 'listening') {
          audioBoost = {
            waveAmp: amp * 0.8,
            glow: amp * 0.05,
            pulse: amp * 0.002,
            waveSpd: freq * 0.002,
          };
        } else {
          audioBoost = {
            waveAmp: amp * 5,
            glow: amp * 0.15,
            pulse: amp * 0.01,
            waveSpd: freq * 0.008,
          };
        }
      }

      // Temporarily apply boost for this frame only
      sm.waveAmp += audioBoost.waveAmp;
      sm.glow += audioBoost.glow;
      sm.pulse += audioBoost.pulse;
      sm.waveSpd += audioBoost.waveSpd;

      drawFrame(ctx, w, h, t, sm, colors, target, partRef.current);

      // Remove boost so sm stays clean for the next lerp
      sm.waveAmp -= audioBoost.waveAmp;
      sm.glow -= audioBoost.glow;
      sm.pulse -= audioBoost.pulse;
      sm.waveSpd -= audioBoost.waveSpd;

      frameRef.current = requestAnimationFrame(draw);
    };

    frameRef.current = requestAnimationFrame(draw);

    return () => {
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(frameRef.current);
    };
  }, []);

  return <canvas ref={canvasRef} className="nova-canvas" onClick={onClick} />;
}
