import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { silentLogger } from '../src/logger.js';
import { ConversationStore } from '../src/memory.js';
import { OpenAIError, type ChatMessage, type OpenAIClient, type StreamEvent } from '../src/openai.js';
import { createMemoryBank, type MemoryBank } from '../src/memories.js';
import { createToolbox, memoryTools, type Toolbox } from '../src/tools.js';
import { SettingsStore } from '../src/settings.js';

interface Fake extends OpenAIClient {
  lastMessages: ChatMessage[];
}

function fakeOpenAI(reply = 'Hey there, good to see you. What are you working on today?'): Fake {
  const fake: Fake = {
    lastMessages: [],
    async chat(messages) {
      fake.lastMessages = messages;
      return 'Morning!';
    },
    async *chatStream(messages) {
      fake.lastMessages = messages;
      for (const word of reply.split(/(?<= )/)) yield { type: 'text', text: word };
    },
    async transcribe() {
      return 'hello nova';
    },
    async speech() {
      return new Uint8Array([1, 2, 3]).buffer;
    },
    async listModels() {
      return ['gpt-4o-mini'];
    },
  };
  return fake;
}

interface StartOptions {
  key?: string;
  openai?: OpenAIClient;
  memories?: MemoryBank;
  toolbox?: Toolbox;
  settings?: SettingsStore;
  allowedHosts?: string[];
}

const testSettings = (key = 'sk-test', isPublic = false) =>
  new SettingsStore({
    openaiApiKey: key,
    openaiBaseUrl: '',
    provider: '',
    chatModel: '',
    transcribeModel: 'whisper-1',
    ttsModel: 'tts-1',
    ttsVoice: 'nova',
    language: '',
    public: isPublic,
  });

async function start(opts: StartOptions = {}) {
  const store = new ConversationStore({ maxMessages: 20, ttlMs: 60_000 });
  const openai = opts.openai ?? fakeOpenAI();
  const settings = opts.settings ?? testSettings(opts.key);
  const { server, io } = createApp({
    settings,
    allowedHosts: opts.allowedHosts,
    openai,
    logger: silentLogger,
    store,
    memories: opts.memories,
    toolbox: opts.toolbox,
  });
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  after(() => {
    io.close();
    server.close();
  });
  return { base, store, openai, settings };
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('health reports whether a key is configured', async () => {
  const { base } = await start({ key: '' });
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.chat, false);
  assert.equal(health.audio, false);
  assert.match(health.missing, /OpenAI API key/);
  assert.equal(health.memory, false);
});

test('OpenAI routes explain a missing key instead of failing silently', async () => {
  const { base } = await start({ key: '' });
  const res = await post(`${base}/api/chat`, { text: 'hi' });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /OpenAI API key/);
});

test('chat streams the reply sentence by sentence and remembers it', async () => {
  const { base, store } = await start();
  const res = await post(`${base}/api/chat`, { text: 'hi', sessionId: 's1' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /ndjson/);
  const lines = (await res.text())
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  assert.deepEqual(lines, [
    { sentence: 'Hey there, good to see you.' },
    { sentence: 'What are you working on today?' },
    { done: true },
  ]);
  assert.deepEqual(
    store.get('s1').map((m) => m.role),
    ['user', 'assistant'],
  );
});

test('chat sends history and keeps sessions separate', async () => {
  const openai = fakeOpenAI();
  const { base } = await start({ openai });
  await (await post(`${base}/api/chat`, { text: 'first', sessionId: 'a' })).text();
  await (await post(`${base}/api/chat`, { text: 'second', sessionId: 'a' })).text();
  assert.deepEqual(
    (openai as Fake).lastMessages.map((m) => m.role),
    ['system', 'user', 'assistant', 'user'],
  );
  await (await post(`${base}/api/chat`, { text: 'other', sessionId: 'b' })).text();
  assert.deepEqual(
    (openai as Fake).lastMessages.map((m) => m.role),
    ['system', 'user'],
  );
});

test('a failed chat does not leave a dangling user message in memory', async () => {
  const failing: OpenAIClient = {
    ...fakeOpenAI(),
    // eslint-disable-next-line require-yield
    async *chatStream() {
      throw new OpenAIError(429, JSON.stringify({ error: { message: 'Rate limit reached' } }));
    },
  };
  const { base, store } = await start({ openai: failing });
  const res = await post(`${base}/api/chat`, { text: 'hi', sessionId: 'x' });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, 'Rate limit reached');
  assert.deepEqual(store.get('x'), []);
});

const lines = async (res: Response) =>
  (await res.text())
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

test('text mode streams raw deltas for the chat panel', async () => {
  const { base } = await start({ openai: fakeOpenAI('Sure. Here you go.') });
  const res = await post(`${base}/api/chat`, { text: 'hi', mode: 'text' });
  assert.deepEqual(await lines(res), [
    { delta: 'Sure. ' },
    { delta: 'Here ' },
    { delta: 'you ' },
    { delta: 'go.' },
    { done: true },
  ]);
});

/** A model that calls `remember` once, then answers using the tool result. */
function toolCallingOpenAI() {
  const rounds: ChatMessage[][] = [];
  const client: OpenAIClient = {
    ...fakeOpenAI(),
    async *chatStream(messages, opts): AsyncGenerator<StreamEvent> {
      rounds.push([...messages]);
      if (!messages.some((m) => m.role === 'tool')) {
        assert.ok(opts.tools?.some((t) => t.name === 'remember'));
        yield { type: 'text', text: 'Oh nice.' };
        yield {
          type: 'tool_calls',
          calls: [{ id: 'c1', name: 'remember', arguments: '{"fact":"Has a cat named Miso"}' }],
        };
        return;
      }
      yield { type: 'text', text: "I'll remember Miso, promise." };
    },
  };
  return { client, rounds };
}

test('chat runs tools, tells the browser, and feeds results back to the model', async () => {
  const memories = createMemoryBank();
  const { client, rounds } = toolCallingOpenAI();
  const { base, store } = await start({ openai: client, memories, toolbox: createToolbox(memoryTools(memories)) });

  const res = await post(`${base}/api/chat`, { text: 'my cat is Miso', sessionId: 't', mode: 'text' });
  assert.deepEqual(await lines(res), [
    { delta: 'Oh nice.' },
    { delta: ' ' },
    { action: { type: 'memory', change: 'saved', text: 'Has a cat named Miso' } },
    { delta: "I'll remember Miso, promise." },
    { done: true },
  ]);
  assert.deepEqual(
    memories.list().map((m) => m.text),
    ['Has a cat named Miso'],
  );
  const second = rounds[1];
  assert.deepEqual(
    second.slice(-2).map((m) => m.role),
    ['assistant', 'tool'],
  );
  // Only the spoken words are kept in conversation history, not the tool plumbing
  assert.deepEqual(store.get('t'), [
    { role: 'user', content: 'my cat is Miso' },
    { role: 'assistant', content: "Oh nice. I'll remember Miso, promise." },
  ]);

  // The next conversation starts out knowing it
  await (await post(`${base}/api/greet`, { sessionId: 'fresh' })).json();
  await (await post(`${base}/api/chat`, { text: 'hi again', sessionId: 'fresh2' })).text();
  assert.match(rounds.at(-1)![0].content as string, /Has a cat named Miso/);
});

test('a model that keeps calling tools is cut off and made to answer', async () => {
  let calls = 0;
  const looping: OpenAIClient = {
    ...fakeOpenAI(),
    async *chatStream(_messages, opts): AsyncGenerator<StreamEvent> {
      if (!opts.tools?.length) {
        yield { type: 'text', text: 'Okay, done.' };
        return;
      }
      calls++;
      yield { type: 'tool_calls', calls: [{ id: `c${calls}`, name: 'remember', arguments: '{"fact":"x"}' }] };
    },
  };
  const memories = createMemoryBank();
  const { base } = await start({ openai: looping, memories, toolbox: createToolbox(memoryTools(memories)) });
  const out = await lines(await post(`${base}/api/chat`, { text: 'hi', mode: 'text' }));
  assert.equal(calls, 4);
  assert.deepEqual(out.at(-2), { delta: 'Okay, done.' });
});

test('memories can be listed and deleted from the API', async () => {
  const memories = createMemoryBank();
  const tea = memories.add('Likes tea');
  memories.add('Lives in Porto');
  const { base } = await start({ memories });

  const listed = await (await fetch(`${base}/api/memories`)).json();
  assert.equal(listed.enabled, true);
  assert.equal(listed.memories.length, 2);

  assert.equal((await fetch(`${base}/api/memories/${tea.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(`${base}/api/memories/${tea.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await fetch(`${base}/api/memories`, { method: 'DELETE' })).status, 204);
  assert.deepEqual(memories.list(), []);
});

test('memory API reports when long-term memory is off', async () => {
  const { base } = await start();
  assert.deepEqual(await (await fetch(`${base}/api/memories`)).json(), { enabled: false, memories: [] });
});

test('settings can be read and changed, but never reveal the key', async () => {
  const { base, settings } = await start();
  const view = await (await fetch(`${base}/api/settings`)).json();
  assert.equal(view.settings.provider, 'openai');
  assert.equal(view.settings.hasKey, true);
  assert.ok(view.options.voices.includes('nova'));
  assert.equal(JSON.stringify(view).includes('sk-test'), false);

  const put = (body: unknown) =>
    fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const changed = await (await put({ provider: 'ollama', personality: 'calm' })).json();
  assert.equal(changed.settings.provider, 'ollama');
  assert.equal(changed.capabilities.audio, false);
  assert.equal(settings.current().personality, 'calm');
  assert.equal((await put({ baseUrl: 'nope' })).status, 400);

  // With a local model there's no server speech: the browser takes over
  assert.equal((await post(`${base}/api/tts`, { text: 'hi' })).status, 503);
});

test('settings are locked in public mode', async () => {
  const { base } = await start({ settings: testSettings('sk-test', true) });
  const res = await fetch(`${base}/api/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ personality: 'calm' }),
  });
  assert.equal(res.status, 403);
});

test('a localhost-only server refuses other host names (DNS rebinding)', async () => {
  const { base } = await start({ allowedHosts: ['127.0.0.1', 'localhost', '::1'] });
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  const port = new URL(base).port;
  const { request } = await import('node:http');
  const status = await new Promise<number>((resolve) => {
    request({ port, path: '/api/health', headers: { Host: `evil.example:${port}` } }, (r) =>
      resolve(r.statusCode!),
    ).end();
  });
  assert.equal(status, 403);
});

test('no CORS headers unless origins are configured', async () => {
  const { base } = await start();
  const res = await fetch(`${base}/api/health`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('a model that rejects tools is asked again without them', async () => {
  const seen: boolean[] = [];
  const client: OpenAIClient = {
    ...fakeOpenAI(),
    async *chatStream(_m, opts): AsyncGenerator<StreamEvent> {
      seen.push(Boolean(opts.tools?.length));
      if (opts.tools?.length)
        throw new OpenAIError(400, JSON.stringify({ error: { message: 'llama2 does not support tools' } }));
      yield { type: 'text', text: 'Hi there, friend.' };
    },
  };
  const memories = createMemoryBank();
  const { base } = await start({ openai: client, memories, toolbox: createToolbox(memoryTools(memories)) });
  assert.deepEqual(await lines(await post(`${base}/api/chat`, { text: 'hi', mode: 'text' })), [
    { delta: 'Hi there, friend.' },
    { done: true },
  ]);
  await (await post(`${base}/api/chat`, { text: 'again', mode: 'text' })).text();
  assert.deepEqual(seen, [true, false, false], 'remembers that the model has no tools');
});

test('chat validates input', async () => {
  const { base } = await start();
  assert.equal((await post(`${base}/api/chat`, {})).status, 400);
  assert.equal((await post(`${base}/api/tts`, { text: '  ' })).status, 400);
});

test('tts returns audio', async () => {
  const { base } = await start();
  const res = await post(`${base}/api/tts`, { text: 'hi' });
  assert.equal(res.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [1, 2, 3]);
});

function socket(base: string): Promise<{ s: Socket; states: string[] }> {
  const s = connect(base, { transports: ['websocket'] });
  const states: string[] = [];
  s.on('state', (st: string) => states.push(st));
  after(() => s.close());
  return new Promise((r) => s.on('connect', () => r({ s, states })));
}

const tick = () => new Promise((r) => setTimeout(r, 100));

test('a new tab does not reset the orbs that are already open', async () => {
  const { base } = await start();
  const a = await socket(base);
  await post(`${base}/api/state`, { state: 'thinking' });
  await tick();
  await socket(base);
  await tick();
  assert.deepEqual(a.states, ['idle', 'thinking'], 'first tab is not pushed back to idle');
});

test('external state is broadcast to every tab, and new tabs pick it up', async () => {
  const { base } = await start();
  const a = await socket(base);
  const b = await socket(base);
  const res = await post(`${base}/api/state`, { state: 'speaking' });
  assert.deepEqual(await res.json(), { state: 'speaking' });
  await tick();
  assert.equal(a.states.at(-1), 'speaking');
  assert.equal(b.states.at(-1), 'speaking');
  const c = await socket(base);
  await tick();
  assert.deepEqual(c.states, ['speaking']);
  assert.equal((await post(`${base}/api/state`, { state: 'dancing' })).status, 400);
});

test('a model in the browser gets its messages from the server and saves its replies', async () => {
  const settings = testSettings('');
  settings.update({ provider: 'browser' });
  const { base, store } = await start({ settings });

  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.chat, true);
  assert.equal(health.audio, false);
  assert.equal(health.browserModel, 'Llama-3.2-3B-Instruct-q4f16_1-MLC');

  // The server's own model routes are off
  assert.equal((await post(`${base}/api/chat`, { text: 'hi' })).status, 409);
  assert.equal((await post(`${base}/api/greet`, {})).status, 409);

  const first = await (
    await post(`${base}/api/browser-chat/messages`, { text: 'hi', mode: 'text', sessionId: 'b1' })
  ).json();
  assert.equal(first.messages[0].role, 'system');
  assert.deepEqual(first.messages.at(-1), { role: 'user', content: 'hi' });
  assert.equal(first.maxTokens, 1200);

  const saved = await post(`${base}/api/browser-chat/reply`, { text: 'hi', reply: ' Hello! ', sessionId: 'b1' });
  assert.equal(saved.status, 204);
  assert.deepEqual(store.get('b1'), [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'Hello!' },
  ]);

  const greet = await (await post(`${base}/api/browser-chat/messages`, { greet: true, sessionId: 'b1' })).json();
  assert.equal(greet.messages.length, 4, 'system, history, greeting request');
  assert.equal(greet.maxTokens, 80);

  assert.equal((await post(`${base}/api/browser-chat/messages`, { sessionId: 'b1' })).status, 400);
  assert.deepEqual((await (await fetch(`${base}/api/models`)).json()).models, [
    'Llama-3.2-3B-Instruct-q4f16_1-MLC',
    'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
  ]);
});

test('browser-chat routes are off when the server runs the model', async () => {
  const { base } = await start();
  assert.equal((await post(`${base}/api/browser-chat/messages`, { text: 'hi' })).status, 409);
});
