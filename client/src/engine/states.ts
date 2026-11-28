import { hexToRgb, type RGB } from './math';

export interface StateConfig {
  label: string;
  baseR: number;
  pulse: number;
  pulseSpd: number;
  waveSpd: number;
  waveAmp: number;
  waves: number;
  glow: number;
  rot: number;
  /** How much the orb wanders around the screen (1 = idle). Low = focused, holding still. */
  drift: number;
  /** 0–1: strength of the rings drifting inward toward the orb, as if taking in sound. */
  attention: number;
  colors: string[];
}

export type NovaStateName = 'idle' | 'listening' | 'thinking' | 'speaking';

export const STATES: Record<NovaStateName, StateConfig> = {
  idle: {
    label: 'Idle',
    baseR: 0.25,
    pulse: 0.012,
    pulseSpd: 0.005,
    waveSpd: 0.008,
    waveAmp: 2,
    waves: 4,
    glow: 0.35,
    rot: 0.0005,
    drift: 1,
    attention: 0,
    colors: ['#4a6cf7', '#6366f1', '#818cf8', '#3b82f6'],
  },
  listening: {
    label: 'Listening',
    baseR: 0.26,
    pulse: 0.012,
    pulseSpd: 0.012,
    waveSpd: 0.025,
    waveAmp: 5,
    waves: 6,
    glow: 0.55,
    rot: 0.0008,
    drift: 0.15,
    attention: 1,
    colors: ['#38bdf8', '#22d3ee', '#06b6d4', '#0ea5e9'],
  },
  speaking: {
    label: 'Speaking',
    baseR: 0.27,
    pulse: 0.018,
    pulseSpd: 0.015,
    waveSpd: 0.035,
    waveAmp: 10,
    waves: 7,
    glow: 0.75,
    rot: 0.0008,
    drift: 1,
    attention: 0,
    colors: ['#a855f7', '#c084fc', '#e879f9', '#7c3aed'],
  },
  thinking: {
    label: 'Thinking',
    baseR: 0.24,
    pulse: 0.015,
    pulseSpd: 0.02,
    waveSpd: 0.02,
    waveAmp: 4,
    waves: 5,
    glow: 0.5,
    rot: 0.0008,
    drift: 0.5,
    attention: 0,
    colors: ['#fb923c', '#f97316', '#fdba74', '#ea580c'],
  },
};

export interface SmoothedState {
  baseR: number;
  pulse: number;
  pulseSpd: number;
  waveSpd: number;
  waveAmp: number;
  glow: number;
  rot: number;
  /**
   * Accumulated angles. Speeds change when the state changes, so these are
   * integrated frame by frame (angle += speed × dt) rather than computed as
   * time × speed, which would make the orb jump or spin backwards whenever
   * a speed eases, by an amount that grows the longer the orb has been running.
   */
  rotAngle: number;
  wavePhase: number;
  pulsePhase: number;
  ripplePhase: number;
  drift: number;
  attention: number;
  /** 0–1 loudness of the person's voice while listening (smoothed, background noise removed). */
  voice: number;
}

export function createSmoothedState(): SmoothedState {
  return {
    baseR: STATES.idle.baseR,
    pulse: STATES.idle.pulse,
    pulseSpd: STATES.idle.pulseSpd,
    waveSpd: STATES.idle.waveSpd,
    waveAmp: STATES.idle.waveAmp,
    glow: STATES.idle.glow,
    rot: STATES.idle.rot,
    rotAngle: 0,
    wavePhase: 0,
    pulsePhase: 0,
    ripplePhase: 0,
    drift: STATES.idle.drift,
    attention: STATES.idle.attention,
    voice: 0,
  };
}

const STATE_RGB = Object.fromEntries(
  Object.entries(STATES).map(([name, s]) => [name, s.colors.map(hexToRgb)]),
) as Record<NovaStateName, RGB[]>;

/** Target palette for a state, as RGB tuples. */
export function stateColors(name: NovaStateName): RGB[] {
  return STATE_RGB[name];
}

/** A mutable copy of a state's palette, eased toward the active state every frame. */
export function createColors(name: NovaStateName = 'idle'): RGB[] {
  return STATE_RGB[name].map((c) => [...c] as RGB);
}
