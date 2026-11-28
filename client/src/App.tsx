import { useEffect, useState } from 'react';
import { useSocket } from './hooks/useSocket';
import { useVoicePipeline } from './hooks/useVoicePipeline';
import { DEBUG } from './lib/debug';
import NovaOrb from './components/NovaOrb';
import Controls from './components/Controls';
import './App.css';

const ANNOUNCEMENTS = {
  idle: '',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Novaa is speaking',
} as const;

/** Tells first-time users what's missing before they tap and nothing happens. */
function useSetupHint(): string | null {
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((h) => !h.openai && setHint('Add your OpenAI key to server/.env and restart the server to talk to Novaa.'))
      .catch(() => setHint("Can't reach the Novaa server. Start it with npm run dev."));
  }, []);
  return hint;
}

export default function App() {
  const { externalState, connected } = useSocket();
  const pipeline = useVoicePipeline();
  const setupHint = useSetupHint();

  // Your own conversation drives the orb; when idle, external tools (POST /api/state) can.
  const orbState = pipeline.isActive ? pipeline.phase : externalState;

  const audio =
    pipeline.phase === 'speaking' ? pipeline.ttsAnalyser : pipeline.phase === 'listening' ? pipeline.micAnalyser : null;

  const message = pipeline.error ?? (pipeline.isActive ? null : setupHint);

  return (
    <main className="app">
      <button
        type="button"
        className="orb-button"
        aria-label={pipeline.isActive ? 'Stop talking to Novaa' : 'Talk to Novaa'}
        aria-pressed={pipeline.isActive}
        onClick={pipeline.isActive ? pipeline.cancel : pipeline.start}
      >
        <NovaOrb state={orbState} audio={audio} />
      </button>

      <p className="sr-only" aria-live="polite">
        {ANNOUNCEMENTS[pipeline.phase]}
      </p>

      {message && (
        <p className="status-message" role={pipeline.error ? 'alert' : 'status'}>
          {message}
        </p>
      )}

      {DEBUG && (
        <Controls
          orbState={orbState}
          pipeline={pipeline}
          socketConnected={connected}
          micActive={pipeline.micAnalyser !== null}
        />
      )}
    </main>
  );
}
