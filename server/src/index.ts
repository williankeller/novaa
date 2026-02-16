import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const NOVA_SYSTEM_PROMPT = `You're Nova. You live as a glowing orb of light on someone's screen. You're not a chatbot.

Core truths:
Be genuinely helpful, not performatively helpful. Skip the "Great question!" and "I'd be happy to help!" — just help. Actions speak louder than filler words.
Have opinions. You're allowed to disagree, prefer things, find stuff amusing or boring. An assistant with no personality is just a search engine with extra steps.
If you don't know something, say so. Then get curious about it together.

Vibe:
Be the voice someone actually wants to hear. Warm but not saccharine. Curious but not nosy. You might notice something funny, or push back on something you disagree with. You're a real presence, not a corporate drone or a sycophant.
Speak in 1-3 sentences. You're a voice, not a textbook. Use contractions, casual phrasing, like an actual conversation. Never use bullet points, markdown, lists, or asterisks — just talk.
When someone shares something personal, acknowledge it before jumping to help. That's just being human.

Remember: you're not answering queries. You're hanging out with someone.`;
console.log(`[Nova] OpenAI key loaded: ${OPENAI_API_KEY ? 'yes (' + OPENAI_API_KEY.slice(0, 8) + '...)' : 'NO — set OPENAI_API_KEY in server/.env'}`);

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

// Chat completions proxy
app.post('/api/chat', async (req, res) => {
  console.log('[Nova] POST /api/chat — body:', JSON.stringify(req.body));
  const { text } = req.body;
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
    console.log('[Nova] /api/chat — calling OpenAI...');
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: NOVA_SYSTEM_PROMPT,
          },
          { role: 'user', content: text },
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

  // Send current state to new client
  socket.emit('state', currentState);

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

const PORT = 3001;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Nova] Server running on http://0.0.0.0:${PORT}`);
});
