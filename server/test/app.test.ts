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
  };
  return fake;
}

async function start(opts: { key?: string; openai?: OpenAIClient; memories?: MemoryBank; toolbox?: Toolbox } = {}) {
  const store = new ConversationStore({ maxMessages: 20, ttlMs: 60_000 });
  const openai = opts.openai ?? fakeOpenAI();
  const { server, io } = createApp({
    config: { openaiApiKey: opts.key ?? 'sk-test' },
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
  return { base, store, openai };
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('health reports whether a key is configured', async () => {
  const { base } = await start({ key: '' });
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), {
    ok: true,
    openai: false,
    memory: false,
    tools: [],
  });
});

test('OpenAI routes explain a missing key instead of failing silently', async () => {
  const { base } = await start({ key: '' });
  const res = await post(`${base}/api/chat`, { text: 'hi' });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /OPENAI_API_KEY/);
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
