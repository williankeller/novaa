import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from './hooks/useSocket';
import { useVoicePipeline } from './hooks/useVoicePipeline';
import { useConversationLog } from './hooks/useConversationLog';
import { useTextChat } from './hooks/useTextChat';
import { useTimers } from './hooks/useTimers';
import type { ClientAction } from './lib/chat';
import { formatDuration } from './lib/conversationLog';
import { resetSession } from './lib/session';
import { DEBUG } from './lib/debug';
import NovaOrb from './components/NovaOrb';
import Controls from './components/Controls';
import ChatPanel from './components/ChatPanel';
import Notices from './components/Notices';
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

/** A note that shows for a few seconds, like "Remembered: likes tea". */
function useToast(): [string | null, (text: string) => void] {
  const [toast, setToast] = useState<string | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((text: string) => {
    clearTimeout(timeout.current);
    setToast(text);
    timeout.current = setTimeout(() => setToast(null), 3500);
  }, []);
  useEffect(() => () => clearTimeout(timeout.current), []);
  return [toast, show];
}

/** Typing in a field shouldn't trigger shortcuts. */
const isTyping = (el: Element | null) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement)?.isContentEditable;

export default function App() {
  const { externalState, connected } = useSocket();
  const log = useConversationLog();
  const timers = useTimers();
  const [toast, showToast] = useToast();
  const [memoryVersion, setMemoryVersion] = useState(0);
  const [chatOpen, setChatOpen] = useState(false);
  const setupHint = useSetupHint();

  const { add: addTimer } = timers;
  const { add: addToLog } = log;
  const onAction = useCallback(
    (action: ClientAction) => {
      if (action.type === 'timer') {
        addTimer(action.seconds, action.label);
        const what = action.label ? ` for ${action.label}` : '';
        addToLog('event', `⏱ Timer set${what}: ${formatDuration(action.seconds)}`, 'text');
      } else {
        const note = `${action.change === 'saved' ? 'Remembered' : 'Forgot'}: ${action.text}`;
        showToast(note);
        addToLog('event', note, 'text');
        setMemoryVersion((v) => v + 1);
      }
    },
    [addTimer, addToLog, showToast],
  );

  const pipeline = useVoicePipeline({ log, onAction });
  const chat = useTextChat(log, onAction);

  // Talking and typing don't overlap: starting one stops the other.
  const startVoice = () => {
    chat.cancel();
    pipeline.start();
  };
  const textChat = {
    ...chat,
    send: (text: string) => {
      if (pipeline.isActive) pipeline.cancel();
      chat.send(text);
    },
  };

  const newChat = () => {
    pipeline.cancel();
    chat.cancel();
    log.clear();
    resetSession();
  };

  // Keyboard: "/" opens the chat, Escape closes it or stops the conversation.
  const { isActive: voiceActive, cancel: stopVoice } = pipeline;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !isTyping(document.activeElement) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setChatOpen(true);
      } else if (e.key === 'Escape') {
        const inPanel = document.activeElement?.closest('.chat-panel');
        if (chatOpen && (inPanel || !voiceActive)) setChatOpen(false);
        else if (voiceActive) stopVoice();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chatOpen, voiceActive, stopVoice]);

  // Your own conversation drives the orb; when idle, external tools (POST /api/state) can.
  const orbState = pipeline.isActive ? pipeline.phase : chat.busy ? chat.phase : externalState;

  const audio =
    pipeline.phase === 'speaking' ? pipeline.ttsAnalyser : pipeline.phase === 'listening' ? pipeline.micAnalyser : null;

  const message = pipeline.error ?? (pipeline.isActive || chatOpen ? null : setupHint);

  return (
    <main className="app">
      <button
        type="button"
        className="orb-button"
        aria-label={pipeline.isActive ? 'Stop talking to Novaa' : 'Talk to Novaa'}
        aria-pressed={pipeline.isActive}
        onClick={pipeline.isActive ? pipeline.cancel : startVoice}
      >
        <NovaOrb state={orbState} audio={audio} />
      </button>

      <p className="sr-only" aria-live="polite">
        {ANNOUNCEMENTS[pipeline.phase]}
      </p>

      <Notices timers={timers} toast={toast} />

      {chatOpen ? (
        <ChatPanel
          log={log}
          chat={textChat}
          memoryVersion={memoryVersion}
          onClose={() => setChatOpen(false)}
          onNewChat={newChat}
        />
      ) : (
        <button
          type="button"
          className="chat-toggle"
          aria-label="Open chat (press /)"
          title="Chat (/)"
          onClick={() => setChatOpen(true)}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4 12a8 8 0 1 1 3.5 6.6L4 20l1.2-3.3A7.96 7.96 0 0 1 4 12Z"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}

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
