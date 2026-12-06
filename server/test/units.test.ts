import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SentenceSplitter } from '../src/sentences.js';
import { ConversationStore } from '../src/memory.js';
import { buildSystemPrompt, getTimeContext } from '../src/prompt.js';
import { createOpenAIClient, OpenAIError, type StreamEvent } from '../src/openai.js';
import { createMemoryBank } from '../src/memories.js';
import { createToolbox, memoryTools, timerTool, weatherTool } from '../src/tools.js';
import { SettingsStore, guessProvider, type EnvSettings } from '../src/settings.js';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
  apiKey: 'sk-test',
  baseUrl: 'https://api.openai.com/v1',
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
  const parts: StreamEvent[] = [];
  for await (const e of client.chatStream([], { maxTokens: 10 })) parts.push(e);
  assert.deepEqual(parts, [
    { type: 'text', text: 'Hello' },
    { type: 'text', text: ' there' },
  ]);
});

test('chatStream assembles tool calls that arrive in pieces, and sends tools in the request', async () => {
  const toolDelta = (d: object) => JSON.stringify({ choices: [{ delta: { tool_calls: [d] } }] });
  let sent: Record<string, unknown> = {};
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(init.body as string);
    return sseResponse([
      toolDelta({ index: 0, id: 'call_1', function: { name: 'remember', arguments: '' } }),
      toolDelta({ index: 0, function: { arguments: '{"fact":' } }),
      toolDelta({ index: 0, function: { arguments: '"Likes tea"}' } }),
      '[DONE]',
    ]);
  }) as typeof fetch;
  const client = createOpenAIClient(cfg, fakeFetch);
  const tools = [{ name: 'remember', description: 'd', parameters: {} }];
  const events: StreamEvent[] = [];
  for await (const e of client.chatStream([{ role: 'user', content: 'hi' }], { maxTokens: 10, tools })) events.push(e);
  assert.deepEqual(events, [
    { type: 'tool_calls', calls: [{ id: 'call_1', name: 'remember', arguments: '{"fact":"Likes tea"}' }] },
  ]);
  assert.deepEqual(sent.tools, [{ type: 'function', function: tools[0] }]);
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

test('system prompt adapts to the mode and includes what Novaa remembers', () => {
  const voice = buildSystemPrompt({ mode: 'voice' });
  const text = buildSystemPrompt({ mode: 'text', memories: ['Their name is Ana'], tools: true });
  assert.match(voice, /Never use bullet points, markdown/);
  assert.doesNotMatch(voice, /remember about them/);
  assert.match(text, /Light markdown is fine/);
  assert.match(text, /remember about them[\s\S]*- Their name is Ana/);
  assert.match(text, /through your tools/);
});

test('MemoryBank persists across restarts, skips duplicates and forgets by topic', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'novaa-')), 'nested', 'memories.json');
  const bank = createMemoryBank({ file });
  const tea = bank.add('Likes green tea');
  assert.equal(bank.add('  likes GREEN tea ').id, tea.id, 'same fact is not saved twice');
  bank.add('Has a dog called Biscuit');

  const reloaded = createMemoryBank({ file });
  assert.deepEqual(
    reloaded.list().map((m) => m.text),
    ['Likes green tea', 'Has a dog called Biscuit'],
  );
  assert.deepEqual(
    reloaded.forget('biscuit').map((m) => m.text),
    ['Has a dog called Biscuit'],
  );
  assert.equal(reloaded.remove(tea.id), true);
  assert.equal(reloaded.remove(tea.id), false);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).memories, []);
});

test('MemoryBank keeps only the newest memories past its limit', () => {
  const bank = createMemoryBank({ limit: 2 });
  for (const t of ['a', 'b', 'c']) bank.add(t);
  assert.deepEqual(
    bank.list().map((m) => m.text),
    ['b', 'c'],
  );
});

test('memory tools save and forget, and tell the browser', async () => {
  const bank = createMemoryBank();
  const box = createToolbox(memoryTools(bank));
  const saved = await box.run({ id: '1', name: 'remember', arguments: '{"fact":"Lives in Porto"}' });
  assert.deepEqual(saved.action, { type: 'memory', change: 'saved', text: 'Lives in Porto' });
  const forgot = await box.run({ id: '2', name: 'forget', arguments: '{"about":"porto"}' });
  assert.equal(forgot.action?.type, 'memory');
  assert.equal(bank.list().length, 0);
  assert.match((await box.run({ id: '3', name: 'forget', arguments: '{"about":"x"}' })).output, /nothing/);
});

test('toolbox reports bad calls back to the model instead of throwing', async () => {
  const box = createToolbox([timerTool]);
  assert.match((await box.run({ id: '1', name: 'nope', arguments: '{}' })).output, /no tool called nope/);
  assert.match((await box.run({ id: '1', name: 'set_timer', arguments: '{oops' })).output, /not valid JSON/);
  assert.match((await box.run({ id: '1', name: 'set_timer', arguments: '{"seconds":0}' })).output, /between/);
  assert.deepEqual(
    (await box.run({ id: '1', name: 'set_timer', arguments: '{"seconds":300,"label":"pasta"}' })).action,
    {
      type: 'timer',
      seconds: 300,
      label: 'pasta',
    },
  );
});

test('weather tool geocodes the city and summarises the forecast', async () => {
  const urls: string[] = [];
  const fakeFetch = (async (url: string) => {
    urls.push(url);
    const body = url.includes('geocoding')
      ? { results: [{ name: 'Lisbon', country: 'Portugal', latitude: 38.7, longitude: -9.1 }] }
      : {
          current: { temperature_2m: 20, apparent_temperature: 19.4, weather_code: 2, wind_speed_10m: 11.6 },
          daily: { temperature_2m_max: [22], temperature_2m_min: [14], precipitation_probability_max: [10] },
        };
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  const { output } = await weatherTool(fakeFetch).run({ location: 'Lisbon, Portugal' });
  assert.match(urls[0], /name=Lisbon&|name=Lisbon$/);
  assert.match(urls[1], /latitude=38.7&longitude=-9.1/);
  assert.match(output, /Lisbon, Portugal: partly cloudy, 20°C \(68°F\).*wind 12 km\/h.*high 22°C.*10% chance of rain/);
});

test('weather tool says so when the place is unknown', async () => {
  const fakeFetch = (async () => new Response(JSON.stringify({}))) as unknown as typeof fetch;
  assert.match((await weatherTool(fakeFetch).run({ location: 'Atlantis' })).output, /Couldn't find/);
});

test('local providers get no Authorization header, and an unreachable server says so', async () => {
  let headers: Record<string, string> = {};
  const ok = (async (_url: string, init: RequestInit) => {
    headers = init.headers as Record<string, string>;
    return new Response(JSON.stringify({ data: [{ id: 'llama3.2' }, { id: 'qwen2.5' }] }));
  }) as typeof fetch;
  const local = createOpenAIClient({ ...cfg, apiKey: '', baseUrl: 'http://localhost:11434/v1' }, ok);
  assert.deepEqual(await local.listModels(), ['llama3.2', 'qwen2.5']);
  assert.equal(headers.Authorization, undefined);

  const down = (async () => {
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  await assert.rejects(createOpenAIClient(cfg, down).chat([], 5), /Can't reach the AI at https:\/\/api.openai.com/);
});

test('personality presets and custom instructions shape the prompt', () => {
  assert.match(buildSystemPrompt({ personality: 'calm' }), /calm and grounding/);
  assert.doesNotMatch(buildSystemPrompt({ personality: 'warm' }), /Personality right now/);
  assert.match(buildSystemPrompt({ customInstructions: 'Call me Captain.' }), /Follow them:\nCall me Captain\./);
});

const env = (over: Partial<EnvSettings> = {}): EnvSettings => ({
  openaiApiKey: '',
  openaiBaseUrl: '',
  provider: '',
  chatModel: '',
  transcribeModel: 'whisper-1',
  ttsModel: 'tts-1',
  ttsVoice: 'nova',
  language: '',
  public: false,
  ...over,
});

test('provider is guessed from the environment', () => {
  assert.equal(guessProvider(env()), 'openai');
  assert.equal(guessProvider(env({ openaiBaseUrl: 'http://localhost:11434/v1' })), 'ollama');
  assert.equal(guessProvider(env({ openaiBaseUrl: 'http://localhost:1234/v1' })), 'custom');
  assert.equal(guessProvider(env({ provider: 'ollama' })), 'ollama');
});

test('settings explain what is missing, and Ollama needs no key', () => {
  const store = new SettingsStore(env());
  assert.equal(store.capabilities().chat, false);
  assert.match(store.capabilities().missing!, /OpenAI API key/);

  store.update({ provider: 'ollama' });
  assert.equal(store.current().baseUrl, 'http://localhost:11434/v1');
  assert.equal(store.current().chatModel, 'llama3.2');
  assert.deepEqual(store.capabilities(), { chat: true, inBrowser: false, audio: false, missing: null });

  store.update({ provider: 'openai', apiKey: 'sk-new' });
  assert.equal(store.current().chatModel, 'gpt-4o-mini', 'switching provider resets the model');
  assert.deepEqual(store.capabilities(), { chat: true, inBrowser: false, audio: true, missing: null });
  assert.equal(store.publicView().hasKey, true);
  assert.equal(JSON.stringify(store.publicView()).includes('sk-new'), false, 'the key is never shown');
});

test('settings validate input and persist across restarts', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'novaa-')), 'settings.json');
  const store = new SettingsStore(env({ openaiApiKey: 'sk-env' }), file);
  assert.throws(() => store.update({ provider: 'skynet' }), /Provider must be one of/);
  assert.throws(() => store.update({ baseUrl: 'not a url' }), /full URL/);
  assert.throws(() => store.update({ baseUrl: 'file:///etc/passwd' }), /http/);
  assert.throws(() => store.update({ ttsVoice: 'darth' }), /Unknown voice/);
  store.update({ personality: 'playful', ttsVoice: 'coral', customInstructions: '  Be brief.  ' });

  const reloaded = new SettingsStore(env({ openaiApiKey: 'sk-env' }), file);
  assert.equal(reloaded.current().personality, 'playful');
  assert.equal(reloaded.current().ttsVoice, 'coral');
  assert.equal(reloaded.current().customInstructions, 'Be brief.');
  assert.equal(reloaded.current().apiKey, 'sk-env');
});

test('the in-browser provider needs no key and only runs its own models', () => {
  const store = new SettingsStore(env({ openaiApiKey: 'sk-env' }));
  store.update({ provider: 'browser' });
  assert.equal(store.current().chatModel, 'Llama-3.2-3B-Instruct-q4f16_1-MLC');
  assert.deepEqual(store.capabilities(), { chat: true, inBrowser: true, audio: false, missing: null });
  assert.throws(() => store.update({ chatModel: 'gpt-4o' }), /In-browser model must be one of/);
  store.update({ chatModel: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC' });
  assert.equal(store.current().chatModel, 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC');

  // From server/.env: an unknown model falls back to the default
  const fromEnv = new SettingsStore(env({ provider: 'browser', chatModel: 'llama3.2' }));
  assert.equal(fromEnv.current().chatModel, 'Llama-3.2-3B-Instruct-q4f16_1-MLC');
});

test('public mode locks settings', () => {
  const store = new SettingsStore(env({ public: true }));
  assert.equal(store.publicView().editable, false);
  assert.throws(() => store.update({ personality: 'calm' }), /locked/);
});
