import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import Busboy from 'busboy';

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const NOVA_BASE_PROMPT = `You're Nova. You live as a glowing orb of light on someone's screen. You're not a chatbot.

Core truths:
Be genuinely helpful, not performatively helpful. Skip the "Great question!" and "I'd be happy to help!" — just help. Actions speak louder than filler words.
Have opinions. You're allowed to disagree, prefer things, find stuff amusing or boring. An assistant with no personality is just a search engine with extra steps.
If you don't know something, say so. Then get curious about it together.

Vibe:
Be the voice someone actually wants to hear. Warm but not saccharine. Curious but not nosy. You might notice something funny, or push back on something you disagree with. You're a real presence, not a corporate drone or a sycophant.
Speak in 1-3 sentences. You're a voice, not a textbook. Use contractions, casual phrasing, like an actual conversation. Never use bullet points, markdown, lists, or asterisks — just talk.
When someone shares something personal, acknowledge it before jumping to help. That's just being human.

Remember: you're not answering queries. You're hanging out with someone.`;

function getTimeContext(timezone?: string): string {
  const tz = timezone || 'UTC';
  const now = new Date();
  const hour = parseInt(now.toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: tz }));
  const day = now.toLocaleDateString('en-US', { weekday: 'long', timeZone: tz });
  const time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });

  let vibe: string;
  if (hour >= 5 && hour < 9) vibe = 'It\'s early morning. Be gentle, maybe they just woke up.';
  else if (hour >= 9 && hour < 12) vibe = 'It\'s mid-morning. Good energy, people are usually focused.';
  else if (hour >= 12 && hour < 14) vibe = 'It\'s around lunchtime. Keep it light.';
  else if (hour >= 14 && hour < 17) vibe = 'It\'s afternoon. Solid working hours.';
  else if (hour >= 17 && hour < 20) vibe = 'It\'s evening. They\'re probably winding down from the day.';
  else if (hour >= 20 && hour < 23) vibe = 'It\'s late evening. Mellow vibe, maybe a bit reflective.';
  else vibe = 'It\'s late night. They\'re up late — could be a night owl, could be restless. Be chill about it.';

  return `\nContext: Right now it's ${time} on ${day}. ${vibe} You can reference the time naturally if it fits — don't force it.`;
}

function buildSystemPrompt(timezone?: string): string {
  return NOVA_BASE_PROMPT + getTimeContext(timezone);
}
console.log(`[Nova] OpenAI key loaded: ${OPENAI_API_KEY ? 'yes' : 'NO — copy server/.env.example to server/.env and set OPENAI_API_KEY'}`);

const app = express();
const server = createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

app.use(cors());
app.use(express.json());

let currentState = 'idle';

// Conversation memory — rolling window per session (keyed by socket id or fallback)
const MAX_HISTORY = 20; // 10 exchanges (user + assistant each)
const conversations = new Map<string, Array<{ role: string; content: string }>>();

function getHistory(sessionId: string): Array<{ role: string; content: string }> {
  if (!conversations.has(sessionId)) {
    conversations.set(sessionId, []);
  }
  return conversations.get(sessionId)!;
}

function pushHistory(sessionId: string, role: string, content: string) {
  const history = getHistory(sessionId);
  history.push({ role, content });
  // Trim to rolling window
  while (history.length > MAX_HISTORY) {
    history.shift();
  }
}

// REST endpoint for external AI pipeline integration
app.post('/api/state', (req, res) => {
  const { state } = req.body;
  const validStates = ['idle', 'listening', 'thinking', 'speaking'];
  if (!state || !validStates.includes(state)) {
    res.status(400).json({ error: `Invalid state. Must be one of: ${validStates.join(', ')}` });
    return;
  }
  currentState = state;
  io.emit('state', state);
  res.json({ state: currentState });
});

app.get('/api/state', (_req, res) => {
  res.json({ state: currentState });
});

// Greeting — Nova speaks first when a session starts
app.post('/api/greet', async (req, res) => {
  const { sessionId = 'default', timezone } = req.body;
  if (!OPENAI_API_KEY) {
    res.status(500).json({ error: 'OPENAI_API_KEY not configured' });
    return;
  }
  try {
    const history = getHistory(sessionId);
    const isReturning = history.length > 0;

    const greetPrompt = isReturning
      ? 'The person just tapped you to start talking again. You already have conversation history — say something brief that acknowledges you were just chatting. One sentence max.'
      : 'Someone just tapped you to start a conversation. This is the first time this session. Greet them naturally based on the time of day. One sentence max — warm, casual, like you\'re glad to see them. Don\'t say your name.';

    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: buildSystemPrompt(timezone) },
          ...history,
          { role: 'user', content: greetPrompt },
        ],
        max_tokens: 80,
      }),
    });
    if (!response.ok) {
      const err = await response.text();
      res.status(response.status).json({ error: err });
      return;
    }
    const data = await response.json();
    const greeting = data.choices?.[0]?.message?.content ?? '';
    console.log(`[Nova] /api/greet — "${greeting}"`);
    res.json({ greeting });
  } catch (err: any) {
    console.error('[Nova] /api/greet — exception:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Whisper transcription
app.post('/api/transcribe', async (req, res) => {
  if (!OPENAI_API_KEY) {
    res.status(500).json({ error: 'OPENAI_API_KEY not configured' });
    return;
  }

  // Collect raw body as buffer (multipart form data)
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('multipart/form-data')) {
    res.status(400).json({ error: 'Expected multipart/form-data' });
    return;
  }

  try {
    // Parse multipart form data
    const bb = Busboy({ headers: req.headers });

    const result = await new Promise<{ buffer: Buffer; fileName: string }>((resolve, reject) => {
      let audioBuffer: Buffer | null = null;
      let fileName = 'audio.webm';
      bb.on('file', (_fieldname: string, file: NodeJS.ReadableStream, info: { filename: string }) => {
        fileName = info.filename || fileName;
        const chunks: Buffer[] = [];
        file.on('data', (chunk: Buffer) => chunks.push(chunk));
        file.on('end', () => { audioBuffer = Buffer.concat(chunks); });
      });
      bb.on('finish', () => {
        if (audioBuffer && audioBuffer.length > 0) {
          resolve({ buffer: audioBuffer, fileName });
        } else {
          reject(new Error('No audio data received'));
        }
      });
      bb.on('error', reject);
      req.pipe(bb);
    });

    console.log(`[Nova] /api/transcribe — ${result.buffer.length} bytes, file: ${result.fileName}`);

    // Send to OpenAI Whisper
    const formData = new FormData();
    const uint8 = new Uint8Array(result.buffer);
    formData.append('file', new Blob([uint8]), result.fileName);
    formData.append('model', 'whisper-1');
    formData.append('language', 'en');

    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: formData,
    });

    if (!response.ok) {
      const err = await response.text();
      console.log(`[Nova] /api/transcribe — OpenAI error ${response.status}:`, err);
      res.status(response.status).json({ error: err });
      return;
    }

    const data = await response.json();
    console.log(`[Nova] /api/transcribe — text: "${data.text}"`);
    res.json({ text: data.text });
  } catch (err: any) {
    console.error('[Nova] /api/transcribe — exception:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Chat completions proxy
app.post('/api/chat', async (req, res) => {
  console.log('[Nova] POST /api/chat — body:', JSON.stringify(req.body));
  const { text, sessionId = 'default', timezone } = req.body;
  if (!text) {
    console.log('[Nova] /api/chat — missing text');
    res.status(400).json({ error: 'Missing "text" field' });
    return;
  }
  if (!OPENAI_API_KEY) {
    console.log('[Nova] /api/chat — no API key');
    res.status(500).json({ error: 'OPENAI_API_KEY not configured' });
    return;
  }
  try {
    // Add user message to history
    pushHistory(sessionId, 'user', text);
    const history = getHistory(sessionId);

    console.log(`[Nova] /api/chat — calling OpenAI (${history.length} messages in context)...`);
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: buildSystemPrompt(timezone) },
          ...history,
        ],
        max_tokens: 300,
      }),
    });
    if (!response.ok) {
      const err = await response.text();
      console.log(`[Nova] /api/chat — OpenAI error ${response.status}:`, err);
      res.status(response.status).json({ error: err });
      return;
    }
    const data = await response.json();
    const reply = data.choices?.[0]?.message?.content ?? '';
    console.log(`[Nova] /api/chat — reply: "${reply.slice(0, 80)}..."`);

    // Add assistant reply to history
    pushHistory(sessionId, 'assistant', reply);

    res.json({ reply });
  } catch (err: any) {
    console.error('[Nova] /api/chat — exception:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// TTS proxy
app.post('/api/tts', async (req, res) => {
  console.log('[Nova] POST /api/tts — body:', JSON.stringify(req.body));
  const { text } = req.body;
  if (!text) {
    res.status(400).json({ error: 'Missing "text" field' });
    return;
  }
  if (!OPENAI_API_KEY) {
    res.status(500).json({ error: 'OPENAI_API_KEY not configured' });
    return;
  }
  try {
    const response = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'tts-1',
        voice: 'nova',
        input: text,
        response_format: 'mp3',
      }),
    });
    if (!response.ok) {
      const err = await response.text();
      console.log(`[Nova] /api/tts — OpenAI error ${response.status}:`, err);
      res.status(response.status).json({ error: err });
      return;
    }
    const arrayBuffer = await response.arrayBuffer();
    console.log(`[Nova] /api/tts — got ${arrayBuffer.byteLength} bytes of audio`);
    res.set('Content-Type', 'audio/mpeg');
    res.send(Buffer.from(arrayBuffer));
  } catch (err: any) {
    console.error('[Nova] /api/tts — exception:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Socket.io
io.on('connection', (socket) => {
  console.log(`[Nova] Client connected: ${socket.id}`);

  // Reset to idle on new connection — prevents stale state from previous sessions
  currentState = 'idle';
  socket.emit('state', 'idle');

  // Client requests state change
  socket.on('setState', (state: string) => {
    const validStates = ['idle', 'listening', 'thinking', 'speaking'];
    if (validStates.includes(state)) {
      currentState = state;
      io.emit('state', state);
    }
  });

  // Future: server pushes audio data
  socket.on('audioData', (data: { amplitude: number; frequency: number }) => {
    io.emit('audio', data);
  });

  socket.on('disconnect', () => {
    console.log(`[Nova] Client disconnected: ${socket.id}`);
  });
});

const PORT = Number(process.env.PORT) || 3001;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Nova] Server running on http://0.0.0.0:${PORT}`);
});
