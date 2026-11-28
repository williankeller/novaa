import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, errorFrom, friendlyError, readNdjson } from '../src/lib/api';
import { rms, spectralBalance } from '../src/lib/audio';

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
      c.close();
    },
  });
}

test('readNdjson yields objects as lines complete, across chunk boundaries', async () => {
  const out: unknown[] = [];
  for await (const line of readNdjson(streamOf('{"sentence":"Hi th', 'ere."}\n{"done"', ':true}\n'))) out.push(line);
  assert.deepEqual(out, [{ sentence: 'Hi there.' }, { done: true }]);
});

test('readNdjson handles a final line without a trailing newline', async () => {
  const out: unknown[] = [];
  for await (const line of readNdjson(streamOf('{"a":1}\n\n{"b":2}'))) out.push(line);
  assert.deepEqual(out, [{ a: 1 }, { b: 2 }]);
});

test('errorFrom prefers the server message', async () => {
  const err = await errorFrom(new Response(JSON.stringify({ error: 'OPENAI_API_KEY is not set' }), { status: 503 }));
  assert.equal(err.message, 'OPENAI_API_KEY is not set');
  assert.equal(err.status, 503);
  assert.equal((await errorFrom(new Response('<html>', { status: 500 }))).message, 'Request failed (500)');
});

test('friendlyError explains blocked mics and unreachable servers', () => {
  assert.match(friendlyError(new DOMException('denied', 'NotAllowedError')), /microphone access is blocked/);
  assert.match(friendlyError(new DOMException('none', 'NotFoundError')), /No microphone/);
  assert.match(friendlyError(new TypeError('Failed to fetch')), /Can't reach the Novaa server/);
  assert.equal(friendlyError(new ApiError('Rate limit reached')), 'Rate limit reached');
});

test('audio levels', () => {
  assert.equal(rms(new Uint8Array([0, 0, 0])), 0);
  assert.equal(rms(new Uint8Array([255, 255])), 1);
  assert.equal(spectralBalance(new Uint8Array(6)), 0);
  assert.equal(spectralBalance(new Uint8Array([0, 0, 0, 0, 9, 9])), 1, 'all treble');
  assert.equal(spectralBalance(new Uint8Array([9, 9, 0, 0, 0, 0])), 0, 'all bass');
});
