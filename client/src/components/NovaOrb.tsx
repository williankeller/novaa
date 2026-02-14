import { useEffect, useRef } from 'react';
import type { NovaStateName } from '../engine/states';
import { STATES, createSmoothedState } from '../engine/states';
import { createParticles } from '../engine/particles';
import { updateSmoothed, drawFrame } from '../engine/renderer';
import './NovaOrb.css';

interface NovaOrbProps {
  state: NovaStateName;
}

export default function NovaOrb({ state }: NovaOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef(0);
  const tRef = useRef(0);
  const stateRef = useRef<NovaStateName>(state);
  const smRef = useRef(createSmoothedState());
  const colRef = useRef([...STATES.idle.colors]);
  const partRef = useRef(createParticles(70));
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
      const dpr = window.devicePixelRatio || 1;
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

      updateSmoothed(sm, target, colors);
      drawFrame(ctx, w, h, t, sm, colors, target, partRef.current);

      frameRef.current = requestAnimationFrame(draw);
    };

    frameRef.current = requestAnimationFrame(draw);

    return () => {
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(frameRef.current);
    };
  }, []);

  return <canvas ref={canvasRef} className="nova-canvas" />;
}
