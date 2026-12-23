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
- **Hold to talk, or just interrupt.** Hold <kbd>Space</kbd>, speak, and let go. Talking over Novaa while it speaks makes it stop and listen.
- **Remember you.** Novaa keeps long-term memories ("Lives in Lisbon", "Has a cat called Miso") and uses them in later conversations, including how it greets you. The **Memory** tab lists everything it remembers so you can delete any of it, or you can just say "forget that".
- **Check the weather** for any city through [Open-Meteo](https://open-meteo.com/) (free, no key).
- **Set timers.** "Set a 10 minute timer for the pasta" shows a countdown and chimes when it's done.
- **Make it yours.** The **Settings** tab switches between OpenAI, Ollama, other providers and an AI that runs right in your browser, picks the model and voice (Kokoro on your computer or your browser's own), and sets a personality (warm, calm, playful or concise) plus your own instructions. No `.env` editing needed.

| Shortcut                                | Does                                               |
| --------------------------------------- | -------------------------------------------------- |
| <kbd>Space</kbd> (tap) or click the orb | Start or stop a conversation                       |
| <kbd>Space</kbd> (hold)                 | Push to talk: speak while holding, release to send |
| <kbd>/</kbd>                            | Open the chat                                      |
| <kbd>Esc</kbd>                          | Close the chat, or stop the conversation           |

## Quick start

You need **Node.js 22+**.

```bash
git clone https://github.com/williankeller/novaa.git
cd novaa
npm run install:all
npm run dev
```

Open **http://localhost:5173**, press <kbd>/</kbd> and open **Settings** to connect an AI:

- **Free and private, with [Ollama](https://ollama.com):** install it, run `ollama pull llama3.2`, then pick **Ollama** in Settings. Everything runs on your computer, with no key and no account. Your browser handles speech (Chrome, Edge or Safari).
- **Nothing to install, in your browser:** pick **In browser** in Settings and download the model once (Llama 3.2 3B, 2.3 GB, or Qwen 2.5 1.5B, 1 GB). It runs on your graphics card with [WebLLM](https://github.com/mlc-ai/web-llm), so it needs WebGPU (Chrome or Edge on a computer). Small models don't use tools (timers, weather, remembering). On a public site (`NOVA_PROVIDER=browser`), each visitor runs the AI on their own device and your server pays nothing for it.
- **Best quality, with OpenAI:** paste an [OpenAI API key](https://platform.openai.com/api-keys). This adds Whisper speech recognition.
- **Anything else OpenAI-compatible** (LM Studio, OpenRouter, Groq, Azure…): pick **Other** and enter its address, key and model.

Novaa's voice is [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), made right on your computer: download it once (about 95 MB) from the hint on the page or in Settings, and it works offline. Until then, and for languages other than English, your browser's own voices speak. (OpenAI's voices were removed because OpenAI shuts off its text-to-speech models on January 6, 2027.)

Then tap the orb (or press <kbd>Space</kbd>) and talk. Once Novaa finishes speaking it listens again automatically, so you can just keep talking. Tap again to stop.

Add `?debug=true` to the URL to see the transcript, the reply and what the pipeline is doing.

### Configuration

The Settings tab covers the everyday options. For the rest, copy [`server/.env.example`](server/.env.example) to `server/.env`. It documents every option:

- **Starting setup:** `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `NOVA_PROVIDER`, `NOVA_CHAT_MODEL` set the defaults. Changes made in the Settings tab are saved to `server/data/settings.json` and take priority.
- **Language:** auto-detected by default. Set `NOVA_LANGUAGE=pt` (or similar) to force one.
- **Memory:** long-term memories are saved to `server/data/memories.json`, on your machine only. Turn them off with `NOVA_LONG_TERM_MEMORY=false`.
- **Tools:** weather, timers and memory use the model's function calling. Models that don't support it are detected and simply chat without tools. `NOVA_TOOLS=false` turns tools off everywhere.
- **Network:** Novaa only answers on `localhost` by default. Set `NOVA_HOST=0.0.0.0` to use it from your phone or another computer. Anyone on that network can then talk to it, use your API key, see its memories and change its settings. `NOVA_CORS_ORIGINS` lets other web pages call the API.
- **Public site:** set `NOVA_PUBLIC=true` when strangers can reach it. Long-term memory is turned off (it would be shared by every visitor) and the settings are locked.
- **Privacy:** the conversation itself stays in memory and is forgotten after 30 idle minutes. Weather lookups send only the city name to Open-Meteo. With browser speech, Chrome and Edge send your audio to their own speech service. Transcripts are only logged when `NOVA_DEBUG=true`.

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
  src/hooks/       Voice pipeline (push-to-talk, interrupts), text chat, OpenAI and browser speech recognition, timers
  src/components/  Orb, chat panel (Chat + Memory tabs), notices
  src/lib/         Speech players (Kokoro and browser voices), voice activity, chat stream, API helpers
server/   Node + Express + Socket.io
  src/app.ts       Routes: /api/transcribe, /api/chat (streamed, runs tools), /api/memories, /api/settings, /api/state
  src/settings.ts  Provider, model and personality, editable from the Settings tab
  src/tools.ts     What Novaa can do: remember, forget, get_weather, set_timer
  src/memories.ts  Long-term memory, saved as JSON
  src/prompt.ts    Novaa's personality
```

Your API key stays on the server: the Settings tab can set it, but it is never sent back to the browser. Novaa's personality lives in [`server/src/prompt.ts`](server/src/prompt.ts). Tweak it and make it yours.

### Adding a tool

Tools live in [`server/src/tools.ts`](server/src/tools.ts). A tool is a JSON Schema definition plus a `run` function that returns text for the model to read. It can also return an `action` for the browser to carry out (see `set_timer`). Add your tool to `createToolbox()` in `server/src/index.ts`. Novaa decides when to use it from its description.

## Contributing

Ideas, bug reports and PRs are all welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up. If you're looking for somewhere to start, check the issues labelled [`good first issue`](https://github.com/williankeller/novaa/labels/good%20first%20issue).

## License

[MIT](LICENSE) © Willian Keller
