import express, { type RequestHandler, type Response } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import Busboy from 'busboy';
import type { Config } from './config.js';
import type { Logger } from './logger.js';
import type { ConversationStore } from './memory.js';
import { OpenAIError, type ChatMessage, type OpenAIClient } from './openai.js';
import { buildSystemPrompt, GREET_FIRST, GREET_RETURNING } from './prompt.js';
import { SentenceSplitter } from './sentences.js';

export const NOVA_STATES = ['idle', 'listening', 'thinking', 'speaking'] as const;
export type NovaState = (typeof NOVA_STATES)[number];

const isNovaState = (value: unknown): value is NovaState => NOVA_STATES.includes(value as NovaState);

export interface AppDeps {
  config: Pick<Config, 'openaiApiKey'>;
  openai: OpenAIClient;
  logger: Logger;
  store: ConversationStore;
}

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

export function createApp({ config, openai, logger, store }: AppDeps) {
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

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, openai: Boolean(config.openaiApiKey) });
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
          { role: 'system', content: buildSystemPrompt(timezone) },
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

  // Streams the reply as NDJSON, one line per sentence: {"sentence": "..."} … {"done": true}
  app.post('/api/chat', requireKey, async (req, res) => {
    const { text, sessionId = 'default', timezone } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Missing "text" field' });
      return;
    }

    const userMessage: ChatMessage = { role: 'user', content: text };
    const messages: ChatMessage[] = [
      { role: 'system', content: buildSystemPrompt(timezone) },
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

    try {
      for await (const delta of openai.chatStream(messages, 300, abort.signal)) {
        reply += delta;
        for (const sentence of splitter.push(delta)) send({ sentence });
      }
      for (const sentence of splitter.flush()) send({ sentence });
      send({ done: true });
      res.end();
      logger.debug(`reply: "${reply}"`);
      store.append(sessionId, userMessage, { role: 'assistant', content: reply });
    } catch (err) {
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
