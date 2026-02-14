import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';

const app = express();
const server = createServer(app);

const io = new Server(server, {
  cors: {
    origin: 'http://localhost:5173',
    methods: ['GET', 'POST'],
  },
});

app.use(cors({ origin: 'http://localhost:5173' }));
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
server.listen(PORT, () => {
  console.log(`[Nova] Server running on http://localhost:${PORT}`);
});
