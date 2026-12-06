import { speakable } from '../src/lib/speakable';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recognitionError } from '../src/lib/speechErrors';
import { friendlyError } from '../src/lib/api';

test('browser speech errors become something a person can act on', () => {
  assert.equal(recognitionError('no-speech'), null, 'silence just means listen again');
  assert.equal(recognitionError('aborted'), null);
  assert.match(friendlyError(recognitionError('not-allowed')), /microphone access is blocked/);
  assert.match(friendlyError(recognitionError('audio-capture')), /No microphone/);
  assert.match(recognitionError('network')!.message, /internet connection/);
  assert.match(recognitionError('bad-grammar')!.message, /bad-grammar/);
});

test('speech skips emoji and markdown the model slipped in', () => {
  assert.equal(speakable("Hey! It's just you and me. What's up? 😊"), "Hey! It's just you and me. What's up?");
  assert.equal(speakable('Sure 👍🏽 **that** works 🇧🇷 :)'), 'Sure that works');
  assert.equal(speakable('See [the docs](https://x.y) 😂😂'), 'See the docs');
  assert.equal(speakable('🎉'), '');
  assert.equal(speakable('It costs $5 at 3:30, #1 pick'), 'It costs $5 at 3:30, 1 pick');
});
