import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameProcessor } from '@ricky0123/vad-web/dist/frame-processor';
import { Message } from '@ricky0123/vad-web/dist/messages';
import { frameOptions, joinFrames, MS_PER_FRAME, FRAME_SAMPLES, type SpeechTuning } from '../src/lib/speechFrames';
import { resolveEngine, resolveVoice, speaksEnglish, voiceInUse } from '../src/lib/preferences';
import {
  DownloadProgress,
  whisperLanguage,
  deviceModelInfo,
  DEVICE_VOICES,
  LISTEN_MODELS,
} from '../src/lib/deviceModels';

/**
 * Feeds the VAD's frame processor a script of "speech probability per 32 ms frame"
 * (what Silero would say) and returns when speech started and ended, in ms.
 */
async function detect(probabilities: number[], tuning?: SpeechTuning) {
  let i = 0;
  const model = async () => {
    const isSpeech = probabilities[i++];
    return { isSpeech, notSpeech: 1 - isSpeech };
  };
  const processor = new FrameProcessor(model, () => {}, frameOptions(tuning), MS_PER_FRAME);
  processor.resume();
  const events: [string, number][] = [];
  for (let frame = 0; frame < probabilities.length; frame++) {
    await processor.process(new Float32Array(FRAME_SAMPLES), (ev) => {
      if (ev.msg === Message.SpeechRealStart) events.push(['start', Math.round(frame * MS_PER_FRAME)]);
      if (ev.msg === Message.SpeechEnd) events.push(['end', Math.round(frame * MS_PER_FRAME)]);
      if (ev.msg === Message.VADMisfire) events.push(['misfire', Math.round(frame * MS_PER_FRAME)]);
    });
  }
  return events;
}

const frames = (ms: number, p: number) => Array<number>(Math.round(ms / MS_PER_FRAME)).fill(p);

test('a spoken sentence starts a turn, and about a second of quiet ends it', async () => {
  const events = await detect([...frames(500, 0.02), ...frames(2000, 0.9), ...frames(1500, 0.03)]);
  assert.equal(events.length, 2);
  const [[start, startMs], [end, endMs]] = events;
  assert.equal(start, 'start');
  // Confirmed a quarter second into speaking (speech began at 500 ms)
  assert.ok(startMs >= 700 && startMs <= 800, `start at ${startMs} ms`);
  assert.equal(end, 'end');
  // Speech stopped at 2500 ms; the turn ends about a second later
  assert.ok(endMs >= 3400 && endMs <= 3600, `end at ${endMs} ms`);
});

test('short pauses mid-sentence do not end the turn', async () => {
  const events = await detect([
    ...frames(1000, 0.9),
    ...frames(600, 0.1), // breath between phrases
    ...frames(1000, 0.9),
    ...frames(1500, 0.05),
  ]);
  assert.deepEqual(
    events.map(([e]) => e),
    ['start', 'end'],
  );
});

test("a click or cough too short to be speech doesn't count", async () => {
  const events = await detect([...frames(500, 0.02), ...frames(128, 0.95), ...frames(1500, 0.02)]);
  assert.ok(!events.some(([e]) => e === 'start' || e === 'end'), JSON.stringify(events));
});

test('the interrupt detector needs more certainty than listening does', async () => {
  // Echo of Novaa's own voice tends to score in the middle; the person scores high
  const echo = [...frames(1000, 0.55), ...frames(500, 0.02)];
  assert.equal((await detect(echo, { threshold: 0.5 })).filter(([e]) => e === 'start').length, 1);
  assert.equal((await detect(echo, { threshold: 0.6, minSpeechMs: 300 })).length, 0);
});

test('speech detector thresholds follow Silero guidance', () => {
  const o = frameOptions({ threshold: 0.6 });
  assert.equal(o.positiveSpeechThreshold, 0.6);
  assert.ok(Math.abs(o.negativeSpeechThreshold - 0.45) < 1e-9);
  assert.equal(frameOptions({ threshold: 0.1 }).negativeSpeechThreshold, 0.05, 'never below 0.05');
});

test('frames join into one clip in order', () => {
  const clip = joinFrames([new Float32Array([1, 2]), new Float32Array([3]), new Float32Array([])]);
  assert.deepEqual([...clip], [1, 2, 3]);
  assert.equal(joinFrames([]).length, 0);
});

test('on-device speech recognition is used only when chosen', () => {
  assert.equal(resolveEngine('device', false), 'device');
  assert.equal(resolveEngine('device', true), 'device');
  assert.equal(resolveEngine('auto', false), 'browser', 'auto never starts a big download');
  assert.equal(resolveEngine('auto', true), 'server');
});

test("Kokoro on this device is Novaa's default voice, in English", () => {
  assert.equal(resolveVoice('auto', true, true), 'device');
  assert.equal(resolveVoice('auto', false, true), 'browser', "where Kokoro can't run");
  assert.equal(resolveVoice('auto', true, false), 'browser', 'Kokoro speaks only English');
  assert.equal(resolveVoice('device', true, false), 'device', 'a choice is kept');
  assert.equal(resolveVoice('browser', true, true), 'browser');
  assert.equal(speaksEnglish('en-US'), true);
  assert.equal(speaksEnglish('pt-BR'), false);
});

test("the browser's voice fills in until Kokoro is ready, but only on auto", () => {
  assert.equal(voiceInUse('auto', 'device', false), 'browser', 'never silent while it downloads');
  assert.equal(voiceInUse('auto', 'device', true), 'device');
  assert.equal(voiceInUse('device', 'device', false), 'device', 'a chosen voice says what it needs');
  assert.equal(voiceInUse('auto', 'browser', false), 'browser');
});

test('download progress adds up files and never goes backwards', () => {
  const p = new DownloadProgress();
  assert.equal(p.update({ status: 'initiate', file: 'config.json' }), 0);
  assert.equal(p.update({ status: 'progress', file: 'a.onnx', loaded: 50, total: 100 }), 0.5);
  // A bigger file shows up: the bar holds rather than jumping back
  assert.equal(p.update({ status: 'progress', file: 'b.onnx', loaded: 0, total: 900 }), 0.5);
  assert.equal(p.update({ status: 'done', file: 'a.onnx' }), 0.5);
  assert.equal(p.update({ status: 'progress', file: 'b.onnx', loaded: 900, total: 900 }), 1);
  assert.equal(p.update({ status: 'ready' }), 1);
});

test('model catalog', () => {
  assert.equal(whisperLanguage('pt-BR'), 'pt');
  assert.equal(whisperLanguage(''), 'en');
  assert.equal(deviceModelInfo('listen', 'whisper'), LISTEN_MODELS.whisper);
  assert.equal(deviceModelInfo('listen', 'nope'), undefined);
  assert.equal(deviceModelInfo('speak', 'kokoro')?.name, 'Kokoro');
  assert.ok(DEVICE_VOICES.every(([id]) => /^[ab][fm]_[a-z]+$/.test(id)));
});
