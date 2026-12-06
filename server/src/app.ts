import express, { type RequestHandler, type Response } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import Busboy from 'busboy';
import type { Config } from './config.js';
import type { Logger } from './logger.js';
import type { ConversationStore } from './memory.js';
import type { MemoryBank } from './memories.js';
import { OpenAIError, type ChatMessage, type OpenAIClient, type ToolCall } from './openai.js';
import { buildSystemPrompt, GREET_FIRST, GREET_RETURNING, type ChatMode } from './prompt.js';
import { SentenceSplitter } from './sentences.js';
import { emptyToolbox, type Toolbox } from './tools.js';

export const NOVA_STATES = ['idle', 'listening', 'thinking', 'speaking'] as const;
export type NovaState = (typeof NOVA_STATES)[number];

const isNovaState = (value: unknown): value is NovaState => NOVA_STATES.includes(value as NovaState);

export interface AppDeps {
  config: Pick<Config, 'openaiApiKey'>;
  openai: OpenAIClient;
  logger: Logger;
  store: ConversationStore;
  /** Long-term memory. Omit to turn it off. */
  memories?: MemoryBank;
  /** Tools the model may call. Omit for none. */
  toolbox?: Toolbox;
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

export function createApp({ config, openai, logger, store, memories, toolbox = emptyToolbox }: AppDeps) {
  const app = express();
  const server = createServer(app);
  const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });

  app.use(cors());
  app.use(express.json());

  const requireKey: RequestHandler = (_req, res, next) => {
    if (!config.openaiApiKey) {
      res
        .status(503)
        .json({ error: 'OPENAI_API_KEY is not set. Copy server/.env.example to server/.env and add your key.' });
      return;
    }
    next();
  };

  const hasTools = toolbox.definitions.length > 0;
  const systemPrompt = (timezone: unknown, mode: ChatMode = 'voice') =>
    buildSystemPrompt({
      timezone: typeof timezone === 'string' ? timezone : undefined,
      mode,
      memories: memories?.list().map((m) => m.text),
      tools: hasTools,
    });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      openai: Boolean(config.openaiApiKey),
      memory: Boolean(memories),
      tools: toolbox.definitions.map((t) => t.name),
    });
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

  app.post('/api/greet', requireKey, async (req, res) => {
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

  app.post('/api/transcribe', requireKey, async (req, res) => {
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
  app.post('/api/chat', requireKey, async (req, res) => {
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
        const tools = round < MAX_TOOL_ROUNDS ? toolbox.definitions : [];
        let roundText = '';
        let calls: ToolCall[] = [];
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

  app.post('/api/tts', requireKey, async (req, res) => {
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
