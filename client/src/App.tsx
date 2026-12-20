import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from './hooks/useSocket';
import { useVoicePipeline } from './hooks/useVoicePipeline';
import { useConversationLog } from './hooks/useConversationLog';
import { useTextChat } from './hooks/useTextChat';
import { useTimers } from './hooks/useTimers';
import { useServerStatus } from './hooks/useServerStatus';
import { usePreferences } from './hooks/usePreferences';
import { useBrowserModelSync, useLocalModel } from './hooks/useLocalModel';
import { useDeviceSpeech, useDeviceSpeechSync } from './hooks/useDeviceSpeech';
import { download, modelSize, UNSUPPORTED } from './lib/localModel';
import { resolveEngine, resolveVoice, speaksEnglish, voiceInUse } from './lib/preferences';
import { deviceCanRunSpeech, downloadDeviceModel } from './lib/deviceSpeech';
import { SPEAK_MODEL } from './lib/deviceModels';
import type { ClientAction } from './lib/chat';
import { formatDuration } from './lib/conversationLog';
import { resetSession } from './lib/session';
import { DEBUG } from './lib/debug';
import NovaOrb from './components/NovaOrb';
import Controls from './components/Controls';
import ChatPanel, { type PanelTab } from './components/ChatPanel';
import Notices from './components/Notices';
import './App.css';

const ANNOUNCEMENTS = {
  idle: '',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Novaa is speaking',
} as const;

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

interface Hint {
  text: string;
  action?: { label: string; run: () => void };
  /** 0 to 1, for a progress bar. */
  progress?: number;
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
  const [panelTab, setPanelTab] = useState<PanelTab>('chat');
  const [status, refreshStatus] = useServerStatus();
  const [prefs, setPrefs] = usePreferences();

  const openPanel = (tab: PanelTab) => {
    setPanelTab(tab);
    setChatOpen(true);
  };

  const local = useLocalModel();
  const inBrowser = status.browserModel !== null;
  useBrowserModelSync(status.browserModel);
  const listenWith = resolveEngine(prefs.listenWith, status.audio);
  // Kokoro on this device is Novaa's voice; on "auto" the browser's voice fills in until it's downloaded
  const wantedVoice = resolveVoice(prefs.speakWith, deviceCanRunSpeech, speaksEnglish(navigator.language));
  useDeviceSpeechSync(listenWith === 'device' ? prefs.deviceListenModel : null, wantedVoice === 'device');
  const deviceSpeech = useDeviceSpeech();
  const speakWith = voiceInUse(prefs.speakWith, wantedVoice, deviceSpeech.speak.status === 'ready');

  // Tells first-time users what's missing before they tap and nothing happens
  const openSettings = { label: 'Open settings', run: () => openPanel('settings') };
  const setupHint = ((): Hint | null => {
    if (status.reachable === false) return { text: "Can't reach the Novaa server. Start it with npm run dev." };
    if (!status.reachable) return null;
    if (!status.chat) return { text: status.missing ?? 'Novaa is not connected to an AI yet.', action: openSettings };
    return (inBrowser ? browserModelHint() : null) ?? voiceHint();
  })();

  function browserModelHint(): Hint | null {
    switch (local.status) {
      case 'unsupported':
        return { text: UNSUPPORTED, action: openSettings };
      case 'not-downloaded':
        return {
          text: `Novaa can run right in your browser, free and private. Download its AI once (${modelSize(local.model ?? '')}) to start.`,
          action: { label: 'Download', run: () => void download() },
        };
      case 'loading':
        return { text: `Getting Novaa's AI ready… ${Math.round(local.progress * 100)}%`, progress: local.progress };
      case 'error':
        return {
          text: local.error ?? "Novaa's AI couldn't load.",
          action: { label: 'Retry', run: () => void download() },
        };
      default:
        return null;
    }
  }

  /** On "auto", offers Kokoro's download; the browser's voice speaks until then. */
  function voiceHint(): Hint | null {
    if (prefs.speakWith !== 'auto' || wantedVoice !== 'device') return null;
    const voice = deviceSpeech.speak;
    switch (voice.status) {
      case 'not-downloaded':
        return {
          text: `Get Novaa's own voice: download it once (${SPEAK_MODEL.size}) and it runs on this computer, even offline. Until then, your browser's voice speaks.`,
          action: { label: 'Download', run: () => void downloadDeviceModel('speak') },
        };
      case 'loading':
        return { text: `Getting Novaa's voice ready… ${Math.round(voice.progress * 100)}%`, progress: voice.progress };
      default:
        return null;
    }
  }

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

  const pipeline = useVoicePipeline({
    log,
    onAction,
    engines: { listen: listenWith, speak: speakWith },
    browserVoice: prefs.browserVoice,
    deviceVoice: prefs.deviceVoice,
    interrupt: prefs.interrupt,
    inBrowser,
  });
  const chat = useTextChat(log, onAction, inBrowser);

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

  // Keyboard: "/" opens the chat, Escape closes it or stops the conversation,
  // Space tapped = tap the orb, Space held = push-to-talk.
  const { isActive: voiceActive, cancel: stopVoice, pushToTalkStart, pushToTalkEnd } = pipeline;
  const keyboard = useRef({ startVoice, stopVoice, voiceActive, cancelChat: chat.cancel });
  useEffect(() => {
    keyboard.current = { startVoice, stopVoice, voiceActive, cancelChat: chat.cancel };
  });
  useEffect(() => {
    let spaceDown: number | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let holding = false;
    // Space belongs to Novaa on the page and the orb; on any other control it does its usual job
    const spaceIsOurs = () => {
      const el = document.activeElement;
      return !el || el === document.body || el.classList.contains('orb-button');
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !isTyping(document.activeElement) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        openPanel('chat');
      } else if (e.key === 'Escape') {
        const inPanel = document.activeElement?.closest('.chat-panel');
        if (chatOpen && (inPanel || !keyboard.current.voiceActive)) setChatOpen(false);
        else if (keyboard.current.voiceActive) keyboard.current.stopVoice();
      } else if (e.code === 'Space' && spaceIsOurs()) {
        e.preventDefault();
        if (e.repeat || spaceDown !== null) return;
        spaceDown = performance.now();
        holdTimer = setTimeout(() => {
          holding = true;
          keyboard.current.cancelChat();
          pushToTalkStart();
        }, 250);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || spaceDown === null) return;
      e.preventDefault();
      clearTimeout(holdTimer);
      spaceDown = null;
      if (holding) {
        holding = false;
        pushToTalkEnd();
      } else if (keyboard.current.voiceActive) {
        keyboard.current.stopVoice();
      } else {
        keyboard.current.startVoice();
      }
    };
    // Switching windows mid-hold must not leave the mic open
    const onBlur = () => {
      clearTimeout(holdTimer);
      spaceDown = null;
      if (holding) {
        holding = false;
        pushToTalkEnd();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      clearTimeout(holdTimer);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [chatOpen, pushToTalkStart, pushToTalkEnd]);

  // Your own conversation drives the orb; when idle, external tools (POST /api/state) can.
  const orbState = pipeline.isActive ? pipeline.phase : chat.busy ? chat.phase : externalState;

  const audio =
    pipeline.phase === 'speaking' ? pipeline.ttsAnalyser : pipeline.phase === 'listening' ? pipeline.micAnalyser : null;

  const message: Hint | null = pipeline.error
    ? { text: pipeline.error }
    : pipeline.isActive || chatOpen
      ? null
      : setupHint;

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
          tab={panelTab}
          onTabChange={setPanelTab}
          status={status}
          onSettingsSaved={refreshStatus}
          prefs={prefs}
          setPrefs={setPrefs}
        />
      ) : (
        <button
          type="button"
          className="chat-toggle"
          aria-label="Open chat (press /)"
          title="Chat (/)"
          onClick={() => openPanel('chat')}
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
          {message.text}
          {message.progress !== undefined && (
            <progress className="setup-progress" value={message.progress} max={1} aria-hidden="true" />
          )}
          {message.action && (
            <button type="button" className="setup-hint-btn" onClick={message.action.run}>
              {message.action.label}
            </button>
          )}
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
