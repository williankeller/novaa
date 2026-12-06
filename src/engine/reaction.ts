import { frameRate } from './math';
import type { NovaStateName, SmoothedState } from './states';

/** How sound changes the orb for one frame. Applied on top of the eased state, never stored in it. */
export interface Reaction {
  waveAmp: number;
  glow: number;
  pulse: number;
  waveSpd: number;
  baseR: number;
  /** 0–1 loudness of the person's voice while listening. */
  voice: number;
}

const NONE: Reaction = { waveAmp: 0, glow: 0, pulse: 0, waveSpd: 0, baseR: 0, voice: 0 };

/** Turns live audio levels into orb motion. Keeps a smoothed level between frames. */
export class AudioReaction {
  private level = 0;

  /**
   * @param amp   RMS loudness 0–1 (mic while listening, Novaa's voice while speaking); null when there's no audio
   * @param freq  spectral balance 0–1
   * @param dt    frame length in sixtieths of a second
   * @param motion 1 normally, lower for prefers-reduced-motion
   */
  update(state: NovaStateName, amp: number | null, freq: number, dt: number, motion = 1): Reaction {
    const raw = amp ?? 0;
    // Envelope follower: rises quickly when sound starts, settles gently in pauses
    this.level += (raw - this.level) * frameRate(raw > this.level ? 0.35 : 0.06, dt);
    if (amp === null) return NONE;

    if (state === 'listening') {
      // Ignore room noise; 1 = clearly talking (the recorder's speech threshold is ~0.3)
      const voice = Math.min(Math.max((this.level - 0.14) / 0.24, 0), 1) * motion;
      return {
        waveAmp: voice * 6.5,
        glow: voice * 0.18,
        pulse: 0,
        waveSpd: voice * 0.012 + freq * 0.002,
        baseR: voice * 0.018, // leans in while you talk
        voice,
      };
    }

    const a = raw * motion;
    return { waveAmp: a * 5, glow: a * 0.15, pulse: a * 0.01, waveSpd: freq * 0.008, baseR: 0, voice: 0 };
  }
}

/** The smoothed state with this frame's reaction layered on, for drawing. */
export function withReaction(sm: SmoothedState, r: Reaction): SmoothedState {
  return {
    ...sm,
    baseR: sm.baseR + r.baseR,
    waveAmp: sm.waveAmp + r.waveAmp,
    glow: sm.glow + r.glow,
    pulse: sm.pulse + r.pulse,
  };
}
