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
  colors: string[];
}

export type NovaStateName = 'idle' | 'listening' | 'thinking' | 'speaking';

export const STATES: Record<NovaStateName, StateConfig> = {
  idle: {
    label: 'Idle',
    baseR: 0.25,
    pulse: 0.01,
    pulseSpd: 0.008,
    waveSpd: 0.015,
    waveAmp: 3,
    waves: 5,
    glow: 0.4,
    rot: 0.003,
    colors: ['#4a6cf7', '#6366f1', '#818cf8', '#3b82f6'],
  },
  listening: {
    label: 'Listening',
    baseR: 0.27,
    pulse: 0.025,
    pulseSpd: 0.025,
    waveSpd: 0.04,
    waveAmp: 8,
    waves: 7,
    glow: 0.6,
    rot: 0.006,
    colors: ['#38bdf8', '#22d3ee', '#06b6d4', '#0ea5e9'],
  },
  speaking: {
    label: 'Speaking',
    baseR: 0.27,
    pulse: 0.035,
    pulseSpd: 0.02,
    waveSpd: 0.06,
    waveAmp: 18,
    waves: 9,
    glow: 0.85,
    rot: 0.01,
    colors: ['#a855f7', '#c084fc', '#e879f9', '#7c3aed'],
  },
  thinking: {
    label: 'Thinking',
    baseR: 0.23,
    pulse: 0.04,
    pulseSpd: 0.035,
    waveSpd: 0.03,
    waveAmp: 6,
    waves: 6,
    glow: 0.55,
    rot: 0.015,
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
  };
}
