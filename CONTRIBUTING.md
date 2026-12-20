# Contributing to Novaa

Thanks for wanting to help! Novaa is a small project, so the process is light.

## Setup

```bash
npm run install:all
npm run dev                          # client on :5173, server on :3001
```

Connect an AI from the Settings tab (press `/`): Ollama is free and needs no key. You can also put an `OPENAI_API_KEY` in `server/.env` (copy `server/.env.example`). To work on the orb itself (rendering, states, animation), you can run without one and switch states from the API:

```bash
curl -X POST localhost:3001/api/state -H "Content-Type: application/json" -d '{"state":"speaking"}'
```

Open `http://localhost:5173/?debug=true` to see what the pipeline is doing. Tests don't need a key either: the server tests use a fake OpenAI client.

## Where things live

- **How the orb looks**: `client/src/engine/states.ts` holds each state's colors, size and wave settings. `renderer.ts` draws them. Speeds are tuned per 60fps frame, and the engine scales them to the real refresh rate.
- **The voice loop**: `client/src/hooks/useVoicePipeline.ts` (hands-free, push-to-talk, interrupts). Speech-to-text: `useWhisperRecorder.ts` (OpenAI, with silence detection) or `useSpeechRecognizer.ts` (browser). Text-to-speech: `client/src/lib/speechPlayer.ts` (Kokoro on this device) or `speaker.ts` (browser voices).
- **Settings**: `server/src/settings.ts` (provider, model, personality) and `client/src/components/SettingsTab.tsx`. Per-device choices live in `client/src/lib/preferences.ts`.
- **Text chat and the panel**: `client/src/hooks/useTextChat.ts`, `client/src/components/ChatPanel.tsx`. Voice and text both write to one log (`useConversationLog.ts`).
- **Tools and memory**: `server/src/tools.ts` (add new abilities here, and tests in `server/test/units.test.ts`) and `server/src/memories.ts`.
- **Personality**: `server/src/prompt.ts`. **Routes**: `server/src/app.ts`. **OpenAI calls**: `server/src/openai.ts`.
- **The README logo**: rendered by the real engine. If you change how the orb looks, run `npm run logo` to regenerate it (you need `ffmpeg` installed).

## Making a change

1. For anything bigger than a small fix, open an issue first so we can agree on the approach.
2. Branch off `main`, and keep each PR focused on one thing.
3. Before you push, run `npm run lint`, `npm run typecheck` and `npm test`. CI also runs `npm run format:check` (`npm run format` fixes it).
4. If your change is visual, put a screenshot or short clip in the PR, because the orb is hard to review from a diff.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`…).

## Ground rules

- Never commit API keys or `.env` files.
- Keep the orb smooth: check that your change still runs at 60fps, especially on a phone.
- Be kind. This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
