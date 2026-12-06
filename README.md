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

Novaa is a presence first: a canvas-rendered orb that breathes while idle and reacts to your voice and its own in real time. When you'd rather type, a chat panel slides in, and it shares the same conversation. Under the hood it's a small voice loop:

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

## What it can do

- **Talk or type.** Tap the orb to talk, or press <kbd>/</kbd> to open the chat. Voice and text turns show up in the same conversation, so you can switch between them mid-conversation. Spoken replies stay short and natural, and typed replies can use lists and code blocks.
- **Remember you.** Novaa keeps long-term memories ("Lives in Lisbon", "Has a cat called Miso") and uses them in later conversations, including how it greets you. The **Memory** tab lists everything it remembers so you can delete any of it, or you can just say "forget that".
- **Check the weather** for any city through [Open-Meteo](https://open-meteo.com/) (free, no key).
- **Set timers.** "Set a 10 minute timer for the pasta" shows a countdown and chimes when it's done.

| Shortcut                                       | Does                                     |
| ---------------------------------------------- | ---------------------------------------- |
| <kbd>Enter</kbd> / <kbd>Space</kbd> on the orb | Start or stop talking                    |
| <kbd>/</kbd>                                   | Open the chat                            |
| <kbd>Esc</kbd>                                 | Close the chat, or stop the conversation |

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
- **Memory:** long-term memories are saved to `server/data/memories.json`, on your machine only. Turn them off with `NOVA_LONG_TERM_MEMORY=false`.
- **Tools:** weather, timers and memory use the model's function calling. If your provider doesn't support it, set `NOVA_TOOLS=false`.
- **Privacy:** the conversation itself stays in memory and is forgotten after 30 idle minutes. Weather lookups send only the city name to Open-Meteo. Transcripts are only logged when `NOVA_DEBUG=true`.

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
  src/hooks/       Voice pipeline, text chat, recorder with silence detection, timers, socket
  src/components/  Orb, chat panel (Chat + Memory tabs), notices
  src/lib/         Streaming speech player, chat stream, API helpers
server/   Node + Express + Socket.io
  src/app.ts       Routes: /api/transcribe, /api/chat (streamed, runs tools), /api/tts, /api/memories, /api/state
  src/tools.ts     What Novaa can do: remember, forget, get_weather, set_timer
  src/memories.ts  Long-term memory, saved as JSON
  src/prompt.ts    Novaa's personality
```

Your API key stays on the server and the browser never sees it. Novaa's personality lives in [`server/src/prompt.ts`](server/src/prompt.ts). Tweak it and make it yours.

### Adding a tool

Tools live in [`server/src/tools.ts`](server/src/tools.ts). A tool is a JSON Schema definition plus a `run` function that returns text for the model to read. It can also return an `action` for the browser to carry out (see `set_timer`). Add your tool to `createToolbox()` in `server/src/index.ts`. Novaa decides when to use it from its description.

## Contributing

Ideas, bug reports and PRs are all welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up. If you're looking for somewhere to start, check the issues labelled [`good first issue`](https://github.com/williankeller/novaa/labels/good%20first%20issue).

## License

[MIT](LICENSE) © Willian Keller
