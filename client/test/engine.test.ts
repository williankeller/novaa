import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameRate, hexToRgb, lerpRgb, rgbString } from '../src/engine/math';
import { STATES, createColors, createSmoothedState, stateColors } from '../src/engine/states';
import { updateSmoothed } from '../src/engine/renderer';

function simulate(seconds: number, hz: number, to: keyof typeof STATES) {
  const sm = createSmoothedState();
  const colors = createColors('idle');
  const dt = 60 / hz;
  for (let i = 0; i < seconds * hz; i++) updateSmoothed(sm, STATES[to], colors, stateColors(to), dt);
  return { sm, colors };
}

test('state transitions take the same time at 60, 120 and 144Hz', () => {
  const at60 = simulate(0.5, 60, 'speaking');
  for (const hz of [120, 144]) {
    const other = simulate(0.5, hz, 'speaking');
    assert.ok(Math.abs(other.sm.baseR - at60.sm.baseR) < 1e-9, `baseR at ${hz}Hz`);
    assert.ok(Math.abs(other.sm.glow - at60.sm.glow) < 1e-9, `glow at ${hz}Hz`);
    assert.ok(Math.abs(other.sm.rotAngle - at60.sm.rotAngle) < 2e-4, `rotation at ${hz}Hz`);
    assert.ok(Math.abs(other.colors[0][0] - at60.colors[0][0]) < 1e-6, `color at ${hz}Hz`);
  }
});

test('colors fully reach the target state instead of stalling on rounding', () => {
  const { colors } = simulate(5, 144, 'thinking');
  assert.deepEqual(
    colors.map(rgbString),
    STATES.thinking.colors.map((hex) => rgbString(hexToRgb(hex))),
  );
});

test('frameRate matches the 60fps rate at dt=1 and compounds for longer frames', () => {
  assert.ok(Math.abs(frameRate(0.05, 1) - 0.05) < 1e-12);
  assert.ok(Math.abs(frameRate(0.05, 2) - (1 - 0.95 * 0.95)) < 1e-12);
});

test('color helpers', () => {
  assert.deepEqual(hexToRgb('#4a6cf7'), [74, 108, 247]);
  const c: [number, number, number] = [0, 0, 0];
  lerpRgb(c, [100, 200, 50], 0.5);
  assert.equal(rgbString(c), '50,100,25');
});

test('motion stays smooth after running for an hour: state changes never spin the orb fast or backwards', () => {
  const sm = createSmoothedState();
  const colors = createColors('idle');
  const step = (name: keyof typeof STATES, frames: number, boost = 0) => {
    let maxStep = 0;
    let minStep = Infinity;
    for (let i = 0; i < frames; i++) {
      const before = { wave: sm.wavePhase, pulse: sm.pulsePhase };
      updateSmoothed(sm, STATES[name], colors, stateColors(name), 1, { waveSpdBoost: boost * Math.random() });
      maxStep = Math.max(maxStep, sm.wavePhase - before.wave, sm.pulsePhase - before.pulse);
      minStep = Math.min(minStep, sm.wavePhase - before.wave, sm.pulsePhase - before.pulse);
    }
    return { maxStep, minStep };
  };

  step('idle', 60 * 60 * 60); // an hour of idling
  // Then a conversation, with jittery audio boosting the wave speed while listening and speaking
  for (const [name, boost] of [
    ['listening', 0.002],
    ['thinking', 0],
    ['speaking', 0.008],
    ['idle', 0],
  ] as const) {
    const { maxStep, minStep } = step(name, 120, boost);
    const fastest = Math.max(...Object.values(STATES).map((s) => Math.max(s.waveSpd, s.pulseSpd))) + boost;
    assert.ok(minStep >= 0, `${name}: never runs backwards`);
    assert.ok(maxStep <= fastest + 1e-9, `${name}: never faster than the fastest state (${maxStep} > ${fastest})`);
  }
});

test('listening ignores room noise, reacts to talking, and settles gently in pauses', async () => {
  const { AudioReaction } = await import('../src/engine/reaction');
  const r = new AudioReaction();
  const run = (amp: number, frames: number) => {
    let last = r.update('listening', amp, 0.4, 1);
    for (let i = 1; i < frames; i++) last = r.update('listening', amp, 0.4, 1);
    return last;
  };
  assert.equal(run(0.1, 120).voice, 0, 'background hum leaves the orb calm');
  const talking = run(0.4, 30);
  assert.ok(talking.voice > 0.9, `talking is picked up within half a second (${talking.voice})`);
  assert.ok(talking.baseR > 0 && talking.waveAmp > 5, 'it leans in and its waves swell');
  const pause = run(0.05, 6);
  assert.ok(pause.voice > 0.5, 'a short pause does not make it snap back instantly');
  assert.equal(run(0.05, 180).voice, 0, 'a long silence fully settles');
  assert.equal(r.update('listening', null, 0, 1).waveAmp, 0, 'no audio, no reaction');
});

test('the orb holds still and shows attention rings only while listening', () => {
  assert.ok(STATES.listening.drift < STATES.idle.drift / 4);
  assert.equal(STATES.listening.attention, 1);
  for (const s of ['idle', 'thinking', 'speaking'] as const) assert.equal(STATES[s].attention, 0);
});
