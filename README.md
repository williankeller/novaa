<p align="center">
  <img src=".github/assets/logo.webp" width="140" alt="Novaa: an animated orb cycling through idle, listening, thinking and speaking" />
</p>

<h1 align="center">Novaa</h1>

<p align="center">
  A voice AI that lives as a glowing orb on your screen.<br />
  Tap it, talk to it, and watch it listen, think and speak.
</p>

<p align="center">
  <a href="https://github.com/williankeller/novaa/actions/workflows/ci.yml"><img src="https://github.com/williankeller/novaa/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6366f1" alt="MIT license" /></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-a855f7" alt="PRs welcome" /></a>
</p>

---

Novaa is not a chat window. It's a presence: a canvas-rendered orb that breathes while idle and reacts to your voice and its own in real time. Under the hood it's a small voice loop:

```
mic → silence detection → speech-to-text → LLM (streamed) → text-to-speech, sentence by sentence → speaker
```

Novaa starts speaking as soon as the first sentence of its reply is ready, not after the whole answer.

The orb has four states, and it morphs smoothly between them:

| State         | Look                                        |
| ------------- | ------------------------------------------- |
| **Idle**      | Deep indigo, slow breathing                 |
| **Listening** | Cyan, waves follow your microphone          |
| **Thinking**  | Warm orange, contracted and spinning faster |
| **Speaking**  | Violet, waves follow Novaa's voice          |

## Quick start

You need **Node.js 22+** and an **[OpenAI API key](https://platform.openai.com/api-keys)**.

```bash
git clone https://github.com/williankeller/novaa.git
cd novaa
npm run install:all

cp server/.env.example server/.env   # then paste your OPENAI_API_KEY into it
npm run dev
```

Open **http://localhost:5173**, allow microphone access and tap the orb (or focus it and press Enter). Tap again to stop. Once Novaa finishes speaking, it listens again automatically, so you can just keep talking.

Add `?debug=true` to the URL to see the transcript, the reply and what the pipeline is doing.

### Configuration

Everything lives in `server/.env`, and [`.env.example`](server/.env.example) documents every option:

- **Models and voice:** `NOVA_CHAT_MODEL`, `NOVA_TRANSCRIBE_MODEL`, `NOVA_TTS_MODEL`, `NOVA_TTS_VOICE`
- **Language:** auto-detected by default. Set `NOVA_LANGUAGE=pt` (or similar) to force one.
- **Other providers:** `OPENAI_BASE_URL` points Novaa at any OpenAI-compatible API.
- **Privacy:** conversations stay in memory and are forgotten after 30 idle minutes. Transcripts are only logged when `NOVA_DEBUG=true`.

## Drive the orb from anything

The server also exposes the orb's state, so you can plug in your own AI pipeline instead of the built-in one. Every open tab follows it over Socket.io whenever it isn't in a conversation of its own:

```bash
curl -X POST http://localhost:3001/api/state \
  -H "Content-Type: application/json" \
  -d '{"state": "thinking"}'
```

## How it's built

```
client/   React 19 + Vite + TypeScript
  src/engine/      Canvas 2D renderer: states, easing, waves
  src/hooks/       Voice pipeline, recorder with silence detection, socket
  src/lib/         Streaming speech player, API helpers
server/   Node + Express + Socket.io
  src/app.ts       Routes: /api/transcribe, /api/chat (streamed), /api/tts, /api/state
  src/prompt.ts    Novaa's personality
```

Your API key stays on the server and the browser never sees it. Novaa's personality lives in [`server/src/prompt.ts`](server/src/prompt.ts). Tweak it and make it yours.

## Contributing

Ideas, bug reports and PRs are all welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up. If you're looking for somewhere to start, check the issues labelled [`good first issue`](https://github.com/williankeller/novaa/labels/good%20first%20issue).

## License

[MIT](LICENSE) © Willian Keller
