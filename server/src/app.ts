import express, { type RequestHandler, type Response } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import Busboy from 'busboy';
import type { Logger } from './logger.js';
import type { ConversationStore } from './memory.js';
import type { MemoryBank } from './memories.js';
import { OpenAIError, type ChatMessage, type OpenAIClient, type ToolCall } from './openai.js';
import { buildSystemPrompt, GREET_FIRST, GREET_RETURNING, type ChatMode } from './prompt.js';
import { SentenceSplitter } from './sentences.js';
import { emptyToolbox, type Toolbox } from './tools.js';
import {
  BROWSER_MODELS,
  OPENAI_VOICES,
  PERSONALITIES,
  PROVIDERS,
  SettingsError,
  type SettingsStore,
} from './settings.js';

export const NOVA_STATES = ['idle', 'listening', 'thinking', 'speaking'] as const;
export type NovaState = (typeof NOVA_STATES)[number];

const isNovaState = (value: unknown): value is NovaState => NOVA_STATES.includes(value as NovaState);

export interface AppDeps {
  settings: SettingsStore;
  openai: OpenAIClient;
  logger: Logger;
  store: ConversationStore;
  /** Long-term memory. Omit to turn it off. */
  memories?: MemoryBank;
  /** Tools the model may call. Omit for none. */
  toolbox?: Toolbox;
  /** Web origins (besides Novaa's own page) allowed to call the API from a browser. */
  corsOrigins?: string[];
  /**
   * Host names the server answers to. Set when listening on localhost only, so a web
   * page can't reach it through a DNS-rebinding trick. Omit to accept any.
   */
  allowedHosts?: string[];
}

/** Most tool rounds per reply, so a confused model can't loop forever. */
const MAX_TOOL_ROUNDS = 4;
const MAX_TOKENS: Record<ChatMode, number> = { voice: 500, text: 1200 };

function sendError(res: Response, err: unknown, logger: Logger, route: string) {
  const message = err instanceof Error ? err.message : String(err);
  logger.error(`${route} failed:`, message);
  const status = err instanceof OpenAIError ? 502 : 500;
  res.status(status).json({ error: message });
}

function readAudio(req: express.Request): Promise<{ buffer: Buffer; fileName: string }> {
  return new Promise((resolve, reject) => {
    const bb = Busboy({ headers: req.headers });
    let audio: Buffer | null = null;
    let fileName = 'audio.webm';
    bb.on('file', (_field, file, info) => {
      fileName = info.filename || fileName;
      const chunks: Buffer[] = [];
      file.on('data', (chunk: Buffer) => chunks.push(chunk));
      file.on('end', () => {
        audio = Buffer.concat(chunks);
      });
    });
    bb.on('finish', () => {
      if (audio && audio.length > 0) resolve({ buffer: audio, fileName });
      else reject(new Error('No audio data received'));
    });
    bb.on('error', reject);
    req.pipe(bb);
  });
}

export function createApp({
  settings,
  openai,
  logger,
  store,
  memories,
  toolbox = emptyToolbox,
  corsOrigins = [],
  allowedHosts,
}: AppDeps) {
  const app = express();
  const server = createServer(app);
  // Novaa's own page talks to the API through the same origin, so cross-origin
  // browser access is off unless NOVA_CORS_ORIGINS lists someone.
  const io = new Server(server, corsOrigins.length ? { cors: { origin: corsOrigins } } : {});

  if (allowedHosts) {
    app.use((req, res, next) => {
      const host = (req.hostname || '').replace(/^\[|\]$/g, '');
      if (allowedHosts.includes(host)) return next();
      res.status(403).json({ error: 'This Novaa server only answers on localhost. Set NOVA_HOST to open it up.' });
    });
  }
  if (corsOrigins.length) app.use(cors({ origin: corsOrigins }));
  app.use(express.json());

  const requireChat: RequestHandler = (_req, res, next) => {
    const { missing, inBrowser } = settings.capabilities();
    if (missing) {
      res.status(503).json({ error: missing });
      return;
    }
    if (inBrowser) {
      res.status(409).json({ error: "Novaa's AI now runs in your browser. Reload the page." });
      return;
    }
    next();
  };

  /** The routes a model running in the browser uses for its prompt and history. */
  const requireBrowserModel: RequestHandler = (_req, res, next) => {
    if (!settings.capabilities().inBrowser) {
      res.status(409).json({ error: "Novaa's AI runs on the server now. Reload the page." });
      return;
    }
    next();
  };

  const requireAudio: RequestHandler = (_req, res, next) => {
    if (!settings.capabilities().audio) {
      res.status(503).json({ error: 'Server speech needs an OpenAI API key. Your browser can handle speech instead.' });
      return;
    }
    next();
  };

  const hasTools = toolbox.definitions.length > 0;
  // Models found not to support tools (e.g. some Ollama models). Asked without tools from then on.
  const noToolModels = new Set<string>();
  const modelKey = () => {
    const s = settings.current();
    return `${s.baseUrl}|${s.chatModel}`;
  };

  const systemPrompt = (timezone: unknown, mode: ChatMode = 'voice') => {
    const s = settings.current();
    return buildSystemPrompt({
      timezone: typeof timezone === 'string' ? timezone : undefined,
      mode,
      memories: memories?.list().map((m) => m.text),
      // Small in-browser models get no tools: they reply in words only
      tools: hasTools && s.provider !== 'browser' && !noToolModels.has(modelKey()),
      personality: s.personality,
      customInstructions: s.customInstructions,
    });
  };

  app.get('/api/health', (_req, res) => {
    const caps = settings.capabilities();
    const s = settings.current();
    res.json({
      ok: true,
      chat: caps.chat,
      audio: caps.audio,
      // Which model the browser should load, when it runs the AI itself
      browserModel: caps.inBrowser ? s.chatModel : null,
      missing: caps.missing,
      memory: Boolean(memories),
      tools: toolbox.definitions.map((t) => t.name),
      editable: settings.editable,
    });
  });

  // Settings tab: provider, model, voice, personality. The API key is write-only.
  const settingsView = () => ({
    settings: settings.publicView(),
    capabilities: settings.capabilities(),
    options: {
      providers: PROVIDERS,
      personalities: PERSONALITIES,
      voices: OPENAI_VOICES,
      browserModels: BROWSER_MODELS,
    },
  });

  app.get('/api/settings', (_req, res) => {
    res.json(settingsView());
  });

  app.put('/api/settings', (req, res) => {
    try {
      settings.update(req.body ?? {});
    } catch (err) {
      if (err instanceof SettingsError) {
        res.status(settings.editable ? 400 : 403).json({ error: err.message });
        return;
      }
      throw err;
    }
    noToolModels.clear();
    res.json(settingsView());
  });

  // A model running in the browser asks for the messages to send it (system prompt with
  // personality, memories and time, plus the conversation so far), then reports its reply
  // so voice and text share one history, like they do with a server model.
  app.post('/api/browser-chat/messages', requireBrowserModel, (req, res) => {
    const { text, greet, sessionId = 'default', timezone } = req.body ?? {};
    const mode: ChatMode = req.body?.mode === 'text' ? 'text' : 'voice';
    const history = store.get(String(sessionId));
    let user: string;
    if (greet) user = history.length > 0 ? GREET_RETURNING : GREET_FIRST;
    else if (typeof text === 'string' && text.trim()) user = text;
    else {
      res.status(400).json({ error: 'Missing "text" field' });
      return;
    }
    res.json({
      messages: [
        { role: 'system', content: systemPrompt(timezone, mode) },
        ...history.flatMap((m) =>
          m.role === 'user' || m.role === 'assistant' ? [{ role: m.role, content: m.content }] : [],
        ),
        { role: 'user', content: user },
      ],
      maxTokens: greet ? 80 : MAX_TOKENS[mode],
    });
  });

  app.post('/api/browser-chat/reply', requireBrowserModel, (req, res) => {
    const { text, reply, sessionId = 'default' } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim() || typeof reply !== 'string' || !reply.trim()) {
      res.status(400).json({ error: 'Expected "text" and "reply"' });
      return;
    }
    store.append(
      String(sessionId),
      { role: 'user', content: text.slice(0, 4000) },
      { role: 'assistant', content: reply.trim().slice(0, 8000) },
    );
    res.status(204).end();
  });

  app.get('/api/models', async (_req, res) => {
    if (settings.capabilities().inBrowser) {
      res.json({ models: BROWSER_MODELS });
      return;
    }
    try {
      res.json({ models: await openai.listModels() });
    } catch (err) {
      sendError(res, err, logger, '/api/models');
    }
  });

  // Long-term memory: what Novaa remembers about you, and the controls to make it forget.
  app.get('/api/memories', (_req, res) => {
    res.json({ enabled: Boolean(memories), memories: memories?.list() ?? [] });
  });

  app.delete('/api/memories/:id', (req, res) => {
    if (!memories?.remove(req.params.id)) {
      res.status(404).json({ error: 'No such memory' });
      return;
    }
    res.status(204).end();
  });

  app.delete('/api/memories', (_req, res) => {
    memories?.clear();
    res.status(204).end();
  });

  // External control: lets any script or AI pipeline drive every open orb.
  // Each browser's own voice conversation is local to that browser and never broadcast.
  let externalState: NovaState = 'idle';

  app.get('/api/state', (_req, res) => {
    res.json({ state: externalState });
  });

  app.post('/api/state', (req, res) => {
    const state = req.body?.state;
    if (!isNovaState(state)) {
      res.status(400).json({ error: `Invalid state. Must be one of: ${NOVA_STATES.join(', ')}` });
      return;
    }
    externalState = state;
    io.emit('state', state);
    res.json({ state });
  });

  app.post('/api/greet', requireChat, async (req, res) => {
    const { sessionId = 'default', timezone } = req.body ?? {};
    try {
      const history = store.get(sessionId);
      const greeting = await openai.chat(
        [
          { role: 'system', content: systemPrompt(timezone) },
          ...history,
          { role: 'user', content: history.length > 0 ? GREET_RETURNING : GREET_FIRST },
        ],
        80,
      );
      logger.debug(`greet: "${greeting}"`);
      res.json({ greeting });
    } catch (err) {
      sendError(res, err, logger, '/api/greet');
    }
  });

  app.post('/api/transcribe', requireAudio, async (req, res) => {
    if (!req.headers['content-type']?.includes('multipart/form-data')) {
      res.status(400).json({ error: 'Expected multipart/form-data' });
      return;
    }
    try {
      const { buffer, fileName } = await readAudio(req);
      const text = await openai.transcribe(buffer, fileName);
      logger.debug(`heard: "${text}"`);
      res.json({ text });
    } catch (err) {
      sendError(res, err, logger, '/api/transcribe');
    }
  });

  // Streams the reply as NDJSON. Voice mode sends whole sentences, ready to speak:
  //   {"sentence": "..."} … {"done": true}
  // Text mode sends raw text as it arrives: {"delta": "..."} … {"done": true}
  // Either may include {"action": {...}} when a tool asks the browser to do something.
  app.post('/api/chat', requireChat, async (req, res) => {
    const { text, sessionId = 'default', timezone } = req.body ?? {};
    const mode: ChatMode = req.body?.mode === 'text' ? 'text' : 'voice';
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Missing "text" field' });
      return;
    }

    const userMessage: ChatMessage = { role: 'user', content: text };
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt(timezone, mode) },
      ...store.get(sessionId),
      userMessage,
    ];

    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });

    const splitter = new SentenceSplitter();
    let reply = '';
    const send = (line: object) => {
      if (!res.headersSent) {
        res.status(200).type('application/x-ndjson');
        res.setHeader('Cache-Control', 'no-cache');
      }
      res.write(JSON.stringify(line) + '\n');
    };
    const emitText = (delta: string) => {
      reply += delta;
      if (mode === 'text') send({ delta });
      else for (const sentence of splitter.push(delta)) send({ sentence });
    };

    try {
      for (let round = 0; ; round++) {
        // On the last round, offer no tools so the model has to answer in words.
        const tools = round < MAX_TOOL_ROUNDS && !noToolModels.has(modelKey()) ? toolbox.definitions : [];
        let roundText = '';
        let calls: ToolCall[] = [];
        try {
          for await (const event of openai.chatStream(messages, {
            maxTokens: MAX_TOKENS[mode],
            signal: abort.signal,
            tools,
          })) {
            if (event.type === 'text') {
              roundText += event.text;
              emitText(event.text);
            } else {
              calls = event.calls;
            }
          }
        } catch (err) {
          // Some models (often local ones) reject tools outright: ask again without them.
          const rejectedTools = err instanceof OpenAIError && err.status === 400 && /tool|function/i.test(err.message);
          if (!rejectedTools || !tools.length || roundText) throw err;
          logger.info(`${settings.current().chatModel} doesn't support tools; continuing without them`);
          noToolModels.add(modelKey());
          messages[0] = { role: 'system', content: systemPrompt(timezone, mode) };
          continue;
        }
        if (!calls.length) break;

        // Keep the text before the tool call apart from what comes after it.
        if (roundText && !/\s$/.test(roundText)) emitText(' ');
        messages.push({ role: 'assistant', content: roundText, toolCalls: calls });
        for (const call of calls) {
          logger.debug(`tool: ${call.name}(${call.arguments})`);
          const result = await toolbox.run(call);
          if (result.action) send({ action: result.action });
          messages.push({ role: 'tool', toolCallId: call.id, content: result.output });
        }
      }
      if (mode === 'voice') for (const sentence of splitter.flush()) send({ sentence });
      send({ done: true });
      res.end();
      reply = reply.trim();
      logger.debug(`reply: "${reply}"`);
      store.append(sessionId, userMessage, { role: 'assistant', content: reply });
    } catch (err) {
      reply = reply.trim();
      if (abort.signal.aborted) {
        // The user tapped stop mid-reply: remember what Novaa got to say.
        if (reply) store.append(sessionId, userMessage, { role: 'assistant', content: reply });
        return;
      }
      if (!res.headersSent) {
        sendError(res, err, logger, '/api/chat');
      } else {
        logger.error('/api/chat failed mid-stream:', err instanceof Error ? err.message : err);
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) + '\n');
      }
    }
  });

  app.post('/api/tts', requireAudio, async (req, res) => {
    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Missing "text" field' });
      return;
    }
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    try {
      const audio = await openai.speech(text, abort.signal);
      res.set('Content-Type', 'audio/mpeg');
      res.send(Buffer.from(audio));
    } catch (err) {
      if (!abort.signal.aborted) sendError(res, err, logger, '/api/tts');
    }
  });

  io.on('connection', (socket) => {
    logger.debug(`client connected: ${socket.id}`);
    socket.emit('state', externalState);
    socket.on('disconnect', () => logger.debug(`client disconnected: ${socket.id}`));
  });

  return { app, server, io };
}
