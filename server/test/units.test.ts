import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SentenceSplitter } from '../src/sentences.js';
import { ConversationStore } from '../src/memory.js';
import { getTimeContext } from '../src/prompt.js';
import { createOpenAIClient, OpenAIError } from '../src/openai.js';

test('SentenceSplitter emits sentences as soon as they are complete', () => {
  const s = new SentenceSplitter(10);
  assert.deepEqual(s.push('Oh, that sounds like a lot'), []);
  assert.deepEqual(s.push('. Want to talk'), ['Oh, that sounds like a lot.']);
  assert.deepEqual(s.push(' it through? Or'), ['Want to talk it through?']);
  assert.deepEqual(s.flush(), ['Or']);
  assert.deepEqual(s.flush(), []);
});

test('SentenceSplitter merges short sentences instead of speaking them alone', () => {
  const s = new SentenceSplitter(20);
  assert.deepEqual(s.push('Hey! Oh nice. What are you up to today? '), ['Hey! Oh nice. What are you up to today?']);
});

test('SentenceSplitter does not split decimals or mid-word dots', () => {
  const s = new SentenceSplitter(5);
  assert.deepEqual(s.push('It costs 3.50 at node.js meetups'), []);
  assert.deepEqual(s.flush(), ['It costs 3.50 at node.js meetups']);
});

test('ConversationStore keeps a rolling window', () => {
  const store = new ConversationStore({ maxMessages: 3, ttlMs: 1000 });
  store.append('a', { role: 'user', content: '1' }, { role: 'assistant', content: '2' });
  store.append('a', { role: 'user', content: '3' }, { role: 'assistant', content: '4' });
  assert.deepEqual(
    store.get('a').map((m) => m.content),
    ['2', '3', '4'],
  );
  assert.deepEqual(store.get('unknown'), []);
});

test('ConversationStore forgets idle sessions', () => {
  let now = 0;
  const store = new ConversationStore({ maxMessages: 10, ttlMs: 1000, now: () => now });
  store.append('a', { role: 'user', content: 'hi' });
  store.append('b', { role: 'user', content: 'yo' });
  now = 600;
  store.append('b', { role: 'user', content: 'still here' });
  now = 1500;
  assert.equal(store.sweep(), 1);
  assert.equal(store.size, 1);
  assert.deepEqual(store.get('a'), []);
  assert.equal(store.get('b').length, 2);
  now = 5000;
  assert.deepEqual(store.get('b'), [], 'expired sessions read as empty even before a sweep');
});

test('getTimeContext uses the given timezone and survives a bogus one', () => {
  const noonUtc = new Date('2026-03-04T12:00:00Z');
  assert.match(getTimeContext('UTC', noonUtc), /12:00 PM on Wednesday.*lunchtime/);
  assert.match(getTimeContext('Asia/Tokyo', noonUtc), /9:00 PM.*late evening/);
  assert.match(getTimeContext('Not/AZone', noonUtc), /12:00 PM/);
});

function sseResponse(events: string[]): Response {
  const body = events.map((e) => `data: ${e}\n\n`).join('');
  // Split mid-line to prove the parser buffers partial chunks
  const mid = Math.floor(body.length / 2);
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(body.slice(0, mid)));
      c.enqueue(new TextEncoder().encode(body.slice(mid)));
      c.close();
    },
  });
  return new Response(stream, { status: 200 });
}

const cfg = {
  openaiApiKey: 'sk-test',
  openaiBaseUrl: 'https://api.openai.com/v1',
  chatModel: 'm',
  transcribeModel: 't',
  ttsModel: 's',
  ttsVoice: 'v',
  language: '',
};

test('chatStream parses OpenAI server-sent events into deltas', async () => {
  const delta = (content: string) => JSON.stringify({ choices: [{ delta: { content } }] });
  const fakeFetch = (async () =>
    sseResponse([
      delta('Hello'),
      delta(' there'),
      JSON.stringify({ choices: [{ delta: {} }] }),
      '[DONE]',
    ])) as typeof fetch;
  const client = createOpenAIClient(cfg, fakeFetch);
  const parts: string[] = [];
  for await (const d of client.chatStream([], 10)) parts.push(d);
  assert.deepEqual(parts, ['Hello', ' there']);
});

test('OpenAI errors surface the API message', async () => {
  const fakeFetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'Incorrect API key provided' } }), {
      status: 401,
    })) as typeof fetch;
  const client = createOpenAIClient(cfg, fakeFetch);
  await assert.rejects(client.chat([], 10), (err: unknown) => {
    assert.ok(err instanceof OpenAIError);
    assert.equal(err.status, 401);
    assert.equal(err.message, 'Incorrect API key provided');
    return true;
  });
});
