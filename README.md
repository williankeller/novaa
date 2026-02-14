# Nova

An AI presence indicator — a living, breathing visual that makes an AI feel alive.

Think Siri's orb, Cortana's ring, or the HAL 9000 eye — but more organic and emotional. Nova is a real-time canvas-rendered orb that communicates AI state through color, motion, and energy.

## States

Nova expresses four distinct emotional states, each with its own personality:

- **Idle** — calm, deep indigo with slow breathing. Minimal energy, just enough to feel alive. A heartbeat at rest.
- **Listening** — cyan/teal shift, responsive waves, particles pick up speed. It's paying attention.
- **Thinking** — warm orange tones, faster rotation, contracted size. Pulled inward like someone concentrating deeply.
- **Speaking** — purple/violet explosion of energy. Wave amplitude cranks up, orbital rings intensify, particles swarm.

All transitions are smoothly interpolated — colors, radius, wave intensity, particle behavior — so it never jumps, it morphs.

## Architecture

```
nova/
├── client/          React 19 + Vite 6 + TypeScript
│   └── src/
│       ├── engine/  Canvas rendering pipeline (math, states, particles, renderer)
│       ├── components/  NovaOrb (canvas) + Controls (state buttons)
│       └── hooks/   Socket.io client hook
└── server/          Node.js + Express + Socket.io
```

The client renders the orb on a Canvas element. The server manages state via Socket.io, enabling real-time sync across all connected clients. State can also be changed via REST API, making it easy to plug into any AI pipeline.

## Getting Started

```bash
# Install all dependencies
npm run install:all

# Start both client and server
npm run dev
```

Open `http://localhost:5173` — the orb renders in idle state. Click the state buttons to transition between states, or use the demo mode to cycle through them automatically.

### API

Change state from any external system:

```bash
curl -X POST http://localhost:3001/api/state \
  -H "Content-Type: application/json" \
  -d '{"state": "speaking"}'
```

Valid states: `idle`, `listening`, `thinking`, `speaking`

### Multi-client sync

Open multiple browser tabs — all tabs sync state in real-time via Socket.io. Change state in one tab (or via the API), and every connected client updates.

## Future

- **Audio reactivity** — replace manual buttons with Web Audio API's `AnalyserNode` to drive wave amplitude and pulse speed from microphone input or TTS output in real-time
- **AI pipeline integration** — connect to LLM inference pipelines to reflect actual processing states (receiving input → thinking → streaming response)
- **Custom themes** — user-defined color palettes and state configurations
- **Ambient mode** — full-screen, always-on display for ambient AI presence
- **Accessibility** — screen reader announcements for state changes, reduced motion preferences
- **Mobile** — touch gestures for state control, responsive canvas scaling
- **Embeddable widget** — package as a drop-in component for any web app

## Tech Stack

- **Frontend**: React 19, Vite 6, TypeScript, Canvas 2D
- **Backend**: Node.js, Express, Socket.io
- **Fonts**: Outfit + JetBrains Mono
