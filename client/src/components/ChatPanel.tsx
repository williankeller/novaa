import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ConversationLog } from '../hooks/useConversationLog';
import type { TextChat } from '../hooks/useTextChat';
import { useMemories } from '../hooks/useMemories';
import type { ServerStatus } from '../hooks/useServerStatus';
import type { Preferences } from '../lib/preferences';
import SettingsTab from './SettingsTab';
import './ChatPanel.css';

export type PanelTab = 'chat' | 'memory' | 'settings';

interface ChatPanelProps {
  log: ConversationLog;
  chat: TextChat;
  /** Bumped whenever Novaa saves or forgets something, so the Memory tab stays current. */
  memoryVersion: number;
  onClose: () => void;
  onNewChat: () => void;
  tab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  status: ServerStatus;
  onSettingsSaved: () => void;
  prefs: Preferences;
  setPrefs: (patch: Partial<Preferences>) => void;
}

const TABS: [PanelTab, string][] = [
  ['chat', 'Chat'],
  ['memory', 'Memory'],
  ['settings', 'Settings'],
];

export default function ChatPanel({
  log,
  chat,
  memoryVersion,
  onClose,
  onNewChat,
  tab,
  onTabChange: setTab,
  status,
  onSettingsSaved,
  prefs,
  setPrefs,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (tab === 'chat') inputRef.current?.focus();
  }, [tab]);

  // Follow the conversation as it grows
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [log.entries, tab]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!draft.trim() || chat.busy) return;
    chat.send(draft);
    setDraft('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  };

  return (
    <aside className="chat-panel" aria-label="Chat with Novaa">
      <header className="chat-header">
        <div className="chat-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="chat-header-actions">
          {tab === 'chat' && log.entries.length > 0 && (
            <button type="button" className="chat-icon-btn" onClick={onNewChat} title="Start a new conversation">
              New chat
            </button>
          )}
          <button type="button" className="chat-icon-btn" aria-label="Close chat" onClick={onClose}>
            ✕
          </button>
        </div>
      </header>

      {tab === 'chat' ? (
        <>
          <ol className="chat-log" ref={listRef} role="log" aria-live="polite">
            {log.entries.length === 0 && (
              <li className="chat-empty">
                Type a message, or tap the orb and talk. Everything you say by voice shows up here too.
              </li>
            )}
            {log.entries.map((e) =>
              e.role === 'event' ? (
                <li key={e.id} className="chat-event">
                  {e.text}
                </li>
              ) : (
                <li key={e.id} className={`chat-msg chat-msg-${e.role}`}>
                  <span className="sr-only">{e.role === 'user' ? 'You' : 'Novaa'}: </span>
                  {e.text}
                  {e.via === 'voice' && (
                    <span className="chat-via" title="Said out loud">
                      <span aria-hidden="true">🎙</span>
                      <span className="sr-only">(spoken)</span>
                    </span>
                  )}
                </li>
              ),
            )}
            {chat.phase === 'thinking' && (
              <li className="chat-msg chat-msg-assistant chat-typing" aria-label="Novaa is thinking">
                <span />
                <span />
                <span />
              </li>
            )}
          </ol>
          {chat.error && (
            <p className="chat-error" role="alert">
              {chat.error}
            </p>
          )}
          <form className="chat-composer" onSubmit={submit}>
            <textarea
              ref={inputRef}
              value={draft}
              rows={1}
              placeholder="Message Novaa…"
              aria-label="Message Novaa"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
            />
            {chat.busy ? (
              <button type="button" className="chat-send" onClick={chat.cancel} aria-label="Stop">
                ■
              </button>
            ) : (
              <button type="submit" className="chat-send" disabled={!draft.trim()} aria-label="Send">
                ↑
              </button>
            )}
          </form>
        </>
      ) : tab === 'memory' ? (
        <MemoryTab version={memoryVersion} />
      ) : (
        <SettingsTab status={status} onSaved={onSettingsSaved} prefs={prefs} setPrefs={setPrefs} />
      )}
    </aside>
  );
}

function MemoryTab({ version }: { version: number }) {
  const memories = useMemories(version);
  const [confirming, setConfirming] = useState(false);

  if (!memories.enabled) {
    return (
      <div className="memory-tab">
        <p className="chat-empty">
          Long-term memory is turned off. Set <code>NOVA_LONG_TERM_MEMORY=true</code> in <code>server/.env</code> to let
          Novaa remember things between conversations.
        </p>
      </div>
    );
  }

  return (
    <div className="memory-tab">
      <p className="memory-intro">
        Things Novaa remembers about you between conversations. They're stored on your server only. Ask Novaa to
        remember or forget something, or remove it here.
      </p>
      {memories.error && (
        <p className="chat-error" role="alert">
          {memories.error}
        </p>
      )}
      {memories.list.length === 0 && !memories.loading ? (
        <p className="chat-empty">Nothing yet. Tell Novaa about yourself and it'll remember.</p>
      ) : (
        <ul className="memory-list">
          {memories.list.map((m) => (
            <li key={m.id}>
              <span>{m.text}</span>
              <button
                type="button"
                className="chat-icon-btn"
                aria-label={`Forget: ${m.text}`}
                onClick={() => void memories.remove(m.id)}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {memories.list.length > 0 &&
        (confirming ? (
          <div className="memory-confirm">
            <span>Forget everything?</span>
            <button
              type="button"
              className="memory-danger"
              onClick={() => {
                setConfirming(false);
                void memories.clear();
              }}
            >
              Yes, forget all
            </button>
            <button type="button" className="chat-icon-btn" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="memory-clear" onClick={() => setConfirming(true)}>
            Forget everything
          </button>
        ))}
    </div>
  );
}
