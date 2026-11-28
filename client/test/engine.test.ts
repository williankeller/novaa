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
