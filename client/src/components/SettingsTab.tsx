import { useEffect, useState } from 'react';
import { useModels, useServerSettings, type Provider, type SettingsView } from '../hooks/useServerSettings';
import type { ServerStatus } from '../hooks/useServerStatus';
import { resolveEngine, type Engine, type Preferences } from '../lib/preferences';
import { browserCanSpeak, browserVoices, type Speaker } from '../lib/speaker';
import { browserCanListen } from '../hooks/useSpeechRecognizer';
import { createSpeaker } from '../hooks/useVoicePipeline';
import { useDeviceSpeech } from '../hooks/useDeviceSpeech';
import { deviceCanRunSpeech, DEVICE_UNSUPPORTED, downloadDeviceModel, removeDeviceModel } from '../lib/deviceSpeech';
import {
  DEVICE_VOICES,
  deviceModelInfo,
  LISTEN_MODELS,
  SPEAK_MODEL,
  type DeviceKind,
  type ListenModel,
} from '../lib/deviceModels';
import { friendlyError } from '../lib/api';
import { useLocalModel } from '../hooks/useLocalModel';
import {
  BROWSER_MODEL_INFO,
  browserCanRunModels,
  download,
  modelName,
  modelSize,
  removeDownload,
  UNSUPPORTED,
} from '../lib/localModel';

interface SettingsTabProps {
  status: ServerStatus;
  /** Re-reads the server's status after a change. */
  onSaved: () => void;
  prefs: Preferences;
  setPrefs: (patch: Partial<Preferences>) => void;
}

const PROVIDER_LABELS: Record<Provider, string> = {
  browser: 'In browser',
  openai: 'OpenAI',
  ollama: 'Ollama',
  custom: 'Other',
};

const PERSONALITY_LABELS: Record<string, [string, string]> = {
  warm: ['Warm', 'Friendly, curious, has opinions'],
  calm: ['Calm', 'Gentle and unhurried'],
  playful: ['Playful', 'Witty, teasing, silly'],
  concise: ['Concise', 'Straight to the point'],
};

const ENGINE_LABELS: Record<Engine, string> = {
  auto: 'Auto',
  server: 'OpenAI',
  browser: 'Browser',
  device: 'On device',
};

export default function SettingsTab({ status, onSaved, prefs, setPrefs }: SettingsTabProps) {
  const { view, error, saving, save } = useServerSettings(onSaved);

  return (
    <div className="settings-tab">
      {!status.editable && status.reachable && (
        <p className="settings-note">
          This server's AI and personality settings are locked. You can still choose how Novaa listens and speaks on
          this device.
        </p>
      )}
      {error && (
        <p className="chat-error" role="alert">
          {error}
        </p>
      )}

      {view && view.settings.editable && <Connection view={view} saving={saving} save={save} />}

      <VoiceSection view={view} status={status} prefs={prefs} setPrefs={setPrefs} save={save} />

      {view && view.settings.editable && <Personality view={view} saving={saving} save={save} />}
    </div>
  );
}

type Save = ReturnType<typeof useServerSettings>['save'];

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          disabled={disabled}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Connection({ view, saving, save }: { view: SettingsView; saving: boolean; save: Save }) {
  const { settings, options } = view;
  return (
    <section className="settings-section" aria-labelledby="settings-ai">
      <h3 id="settings-ai">AI</h3>
      <Segmented
        label="AI provider"
        value={settings.provider}
        options={options.providers
          // The in-browser option only where it can run (or when it's already chosen)
          .filter((p) => p !== 'browser' || browserCanRunModels || settings.provider === 'browser')
          .map((p) => [p, PROVIDER_LABELS[p] ?? p])}
        onChange={(provider) => void save({ provider })}
        disabled={saving}
      />
      {settings.provider === 'browser' ? (
        <BrowserModelForm view={view} saving={saving} save={save} />
      ) : (
        // Keyed so the form starts fresh when you switch provider or a save changes it
        <ConnectionForm
          key={`${settings.provider}|${settings.baseUrl}|${settings.chatModel}`}
          view={view}
          saving={saving}
          save={save}
        />
      )}
    </section>
  );
}

function ConnectionForm({ view, saving, save }: { view: SettingsView; saving: boolean; save: Save }) {
  const { settings, capabilities } = view;
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [chatModel, setChatModel] = useState(settings.chatModel);
  const { models, error: modelsError } = useModels(`${settings.provider}|${settings.baseUrl}|${settings.hasKey}`);
  const listId = 'novaa-models';
  const isOllama = settings.provider === 'ollama';
  const needsKey = settings.provider !== 'ollama';

  const dirty = apiKey.trim() !== '' || baseUrl !== settings.baseUrl || chatModel !== settings.chatModel;

  return (
    <form
      className="settings-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await save({ ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), baseUrl, chatModel });
        if (ok) setApiKey('');
      }}
    >
      {isOllama && (
        <p className="settings-hint">
          Free and private: everything runs on your computer. Install{' '}
          <a href="https://ollama.com" target="_blank" rel="noreferrer">
            Ollama
          </a>
          , run <code>ollama pull llama3.2</code>, and you're set. Speech uses your browser.
        </p>
      )}
      {settings.provider === 'openai' && (
        <p className="settings-hint">
          Best quality, including Novaa's own voice.{' '}
          <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">
            Get an API key
          </a>
          .
        </p>
      )}
      {needsKey && (
        <label className="settings-field">
          <span>API key{settings.provider === 'custom' ? ' (if needed)' : ''}</span>
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            placeholder={settings.hasKey ? 'Saved. Paste a new one to replace it' : 'sk-…'}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </label>
      )}
      {settings.provider !== 'openai' && (
        <label className="settings-field">
          <span>Server address</span>
          <input
            type="url"
            value={baseUrl}
            placeholder="http://localhost:1234/v1"
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </label>
      )}
      <label className="settings-field">
        <span>Model</span>
        <input
          list={listId}
          value={chatModel}
          placeholder={isOllama ? 'llama3.2' : 'gpt-4o-mini'}
          onChange={(e) => setChatModel(e.target.value)}
        />
        <datalist id={listId}>
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      {isOllama && !modelsError && models.length > 0 && <p className="settings-hint">Installed: {models.join(', ')}</p>}
      <ConnectionStatus
        missing={capabilities.missing}
        modelsError={modelsError}
        provider={settings.provider}
        model={settings.chatModel}
        models={models}
      />
      <button type="submit" className="settings-save" disabled={!dirty || saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </form>
  );
}

/** The AI runs on this computer's graphics card, inside the browser. */
function BrowserModelForm({ view, saving, save }: { view: SettingsView; saving: boolean; save: Save }) {
  const { settings, options } = view;
  const local = useLocalModel();
  const [removing, setRemoving] = useState(false);
  const current = settings.chatModel;
  // The hook follows the server's choice; until it catches up, show the chosen model as checking
  const state = local.model === current ? local : { ...local, status: 'checking' as const };

  return (
    <div className="settings-form">
      <p className="settings-hint">
        Free and private: the AI runs on your graphics card, right here. It downloads once, then works without the
        internet. Best on a recent computer; no tools like timers or weather.
      </p>
      {!browserCanRunModels && <p className="settings-warn">{UNSUPPORTED}</p>}
      <div className="personality-grid" role="radiogroup" aria-label="In-browser model">
        {options.browserModels.map((id) => {
          const info = BROWSER_MODEL_INFO[id];
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={current === id}
              className="personality-card"
              disabled={saving || state.status === 'loading'}
              onClick={() => void save({ chatModel: id })}
            >
              <strong>
                {info?.name ?? id} <small>{info?.size}</small>
              </strong>
              <span>{info?.blurb}</span>
            </button>
          );
        })}
      </div>

      {browserCanRunModels && (
        <div className="local-model" role="status">
          {state.status === 'checking' && <p className="settings-hint">Checking for {modelName(current)}…</p>}
          {state.status === 'not-downloaded' && (
            <>
              <p className="settings-hint">
                {modelName(current)} isn't downloaded yet ({modelSize(current)}).
              </p>
              <button type="button" className="settings-save" onClick={() => void download()}>
                Download {modelSize(current)}
              </button>
            </>
          )}
          {state.status === 'loading' && (
            <>
              <progress className="local-progress" value={state.progress} max={1} />
              <p className="settings-hint">
                Getting {modelName(current)} ready… {Math.round(state.progress * 100)}%. You can keep using the page.
              </p>
            </>
          )}
          {state.status === 'error' && (
            <>
              <p className="settings-warn">{state.error}</p>
              <button type="button" className="settings-save" onClick={() => void download()}>
                Retry
              </button>
            </>
          )}
          {state.status === 'ready' && (
            <>
              <p className="settings-ok">✓ Ready · {modelName(current)} runs in this browser</p>
              <button
                type="button"
                className="settings-secondary"
                disabled={removing}
                onClick={async () => {
                  setRemoving(true);
                  try {
                    await removeDownload();
                  } finally {
                    setRemoving(false);
                  }
                }}
              >
                {removing ? 'Removing…' : `Remove download (frees ${modelSize(current)})`}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Listing the provider's models doubles as a connection check: it proves the address and key work. */
function ConnectionStatus({
  missing,
  modelsError,
  provider,
  model,
  models,
}: {
  missing: string | null;
  modelsError: string | null;
  provider: Provider;
  model: string;
  models: string[];
}) {
  let warning: string | null = missing;
  if (!warning && modelsError) {
    warning =
      provider === 'ollama'
        ? "Can't reach Ollama. Is it running? Start the Ollama app, or run ollama serve."
        : provider === 'custom'
          ? `Couldn't list models (${modelsError}). Some servers don't support that, so try talking to Novaa.`
          : `Can't connect: ${modelsError}`;
  } else if (
    !warning &&
    provider === 'ollama' &&
    models.length &&
    !models.some((m) => m.split(':')[0] === model.split(':')[0])
  ) {
    warning = `"${model}" isn't installed. Run ollama pull ${model}, or pick one of the installed models.`;
  }
  return (
    <p className={warning ? 'settings-warn' : 'settings-ok'} role="status">
      {warning ?? `✓ Connected · ${model}`}
    </p>
  );
}

function VoiceSection({
  view,
  status,
  prefs,
  setPrefs,
  save,
}: {
  view: SettingsView | null;
  status: ServerStatus;
  prefs: Preferences;
  setPrefs: (patch: Partial<Preferences>) => void;
  save: Save;
}) {
  const listenWith = resolveEngine(prefs.listenWith, status.audio);
  const speakWith = resolveEngine(prefs.speakWith, status.audio);
  const voices = useBrowserVoices();
  const [preview, setPreview] = useState<Speaker | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // On-device speech only where it can run (or when it's already chosen)
  const engineOptions = (current: Engine): [Engine, string][] =>
    (['auto', 'server', 'browser', 'device'] as Engine[])
      .filter((e) => e !== 'device' || deviceCanRunSpeech || current === 'device')
      .map((e) => [e, ENGINE_LABELS[e]]);

  const playPreview = async () => {
    preview?.stop();
    setPreviewError(null);
    const speaker: Speaker = createSpeaker(
      {
        engines: { listen: listenWith, speak: speakWith },
        browserVoice: prefs.browserVoice,
        deviceVoice: prefs.deviceVoice,
      },
      () => {},
    );
    setPreview(speaker);
    speaker.say("Hi, I'm Novaa. This is how I sound.");
    speaker.end();
    try {
      await speaker.play();
    } catch (err) {
      setPreviewError(friendlyError(err));
    } finally {
      speaker.stop();
      setPreview((p) => (p === speaker ? null : p));
    }
  };

  return (
    <section className="settings-section" aria-labelledby="settings-voice">
      <h3 id="settings-voice">Voice</h3>

      <div className="settings-row">
        <span className="settings-label">Hears you with</span>
        <Segmented
          label="Speech recognition"
          value={prefs.listenWith}
          options={engineOptions(prefs.listenWith)}
          onChange={(listenWith) => setPrefs({ listenWith })}
        />
      </div>
      {listenWith === 'device' ? (
        <DeviceListen
          model={prefs.deviceListenModel}
          onChange={(deviceListenModel) => setPrefs({ deviceListenModel })}
        />
      ) : (
        <p className="settings-hint">
          {listenWith === 'server'
            ? 'OpenAI Whisper: accurate, any language.'
            : browserCanListen
              ? 'Your browser: free. Chrome and Edge send the audio to their own speech service.'
              : "This browser can't recognize speech. Try Chrome, Edge or Safari, choose On device, or add an OpenAI key."}
          {prefs.listenWith === 'server' &&
            !status.audio &&
            ' OpenAI speech needs an OpenAI key, so the browser is used.'}
        </p>
      )}

      <div className="settings-row">
        <span className="settings-label">Speaks with</span>
        <Segmented
          label="Speech voice"
          value={prefs.speakWith}
          options={engineOptions(prefs.speakWith)}
          onChange={(speakWith) => setPrefs({ speakWith })}
        />
      </div>

      {speakWith === 'server' && view ? (
        <label className="settings-field">
          <span>OpenAI voice</span>
          <select
            value={view.settings.ttsVoice}
            disabled={!view.settings.editable}
            onChange={(e) => void save({ ttsVoice: e.target.value })}
          >
            {view.options.voices.map((v) => (
              <option key={v} value={v}>
                {v[0].toUpperCase() + v.slice(1)}
              </option>
            ))}
          </select>
        </label>
      ) : speakWith === 'device' ? (
        <DeviceSpeak voice={prefs.deviceVoice} onChange={(deviceVoice) => setPrefs({ deviceVoice })} />
      ) : (
        speakWith === 'browser' &&
        (browserCanSpeak ? (
          <label className="settings-field">
            <span>Browser voice</span>
            <select value={prefs.browserVoice} onChange={(e) => setPrefs({ browserVoice: e.target.value })}>
              <option value="">Default for your language</option>
              {voices.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="settings-warn">This browser has no built-in voices.</p>
        ))
      )}
      <button type="button" className="settings-secondary" onClick={() => void playPreview()}>
        {preview ? 'Playing…' : '▶ Preview voice'}
      </button>
      {previewError && <p className="settings-warn">{previewError}</p>}

      <label className="settings-check">
        <input type="checkbox" checked={prefs.interrupt} onChange={(e) => setPrefs({ interrupt: e.target.checked })} />
        <span>
          Interrupt Novaa by talking
          <small>If it cuts itself off on speakers, turn this off or use headphones.</small>
        </span>
      </label>
      <p className="settings-hint">
        Tip: hold <kbd>Space</kbd> to talk and let go to send. It works any time, even while Novaa is speaking.
      </p>
    </section>
  );
}

/** Speech-to-text on this device: pick a model, download it once. */
function DeviceListen({ model, onChange }: { model: ListenModel; onChange: (m: ListenModel) => void }) {
  const { listen } = useDeviceSpeech();
  return (
    <div className="settings-form">
      <p className="settings-hint">
        Private: your voice never leaves this computer, and it works offline once downloaded.
      </p>
      <div className="personality-grid" role="radiogroup" aria-label="On-device speech recognition model">
        {(Object.keys(LISTEN_MODELS) as ListenModel[]).map((id) => {
          const info = LISTEN_MODELS[id];
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={model === id}
              className="personality-card"
              disabled={listen.status === 'loading'}
              onClick={() => onChange(id)}
            >
              <strong>
                {info.name} <small>{info.size}</small>
              </strong>
              <span>{info.blurb}</span>
            </button>
          );
        })}
      </div>
      <DeviceDownload kind="listen" model={model} />
    </div>
  );
}

/** Novaa's voice made on this device by Kokoro. Optional, since it's a sizable download. */
function DeviceSpeak({ voice, onChange }: { voice: string; onChange: (v: string) => void }) {
  return (
    <div className="settings-form">
      <p className="settings-hint">
        {SPEAK_MODEL.name}: {SPEAK_MODEL.blurb} Downloads once ({SPEAK_MODEL.size}), then works offline.
      </p>
      <label className="settings-field">
        <span>Voice</span>
        <select value={voice} onChange={(e) => onChange(e.target.value)}>
          {DEVICE_VOICES.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <DeviceDownload kind="speak" model="kokoro" />
    </div>
  );
}

/** Download, progress and "remove" for an on-device speech model. */
function DeviceDownload({ kind, model }: { kind: DeviceKind; model: string }) {
  const states = useDeviceSpeech();
  const [removing, setRemoving] = useState(false);
  const info = deviceModelInfo(kind, model);
  if (!info) return null;
  if (!deviceCanRunSpeech) return <p className="settings-warn">{DEVICE_UNSUPPORTED}</p>;
  // The app loads the chosen model; until it catches up, show it as checking
  const state = states[kind].model === model ? states[kind] : { ...states[kind], status: 'checking' as const };

  return (
    <div className="local-model" role="status">
      {state.status === 'checking' && <p className="settings-hint">Checking for {info.name}…</p>}
      {state.status === 'not-downloaded' && (
        <>
          <p className="settings-hint">
            {info.name} isn't downloaded yet ({info.size}).
          </p>
          <button type="button" className="settings-save" onClick={() => void downloadDeviceModel(kind)}>
            Download {info.size}
          </button>
        </>
      )}
      {state.status === 'loading' && (
        <>
          <progress className="local-progress" value={state.progress} max={1} />
          <p className="settings-hint">
            Getting {info.name} ready… {Math.round(state.progress * 100)}%. You can keep using the page.
          </p>
        </>
      )}
      {state.status === 'error' && (
        <>
          <p className="settings-warn">{state.error}</p>
          <button type="button" className="settings-save" onClick={() => void downloadDeviceModel(kind)}>
            Retry
          </button>
        </>
      )}
      {state.status === 'ready' && (
        <>
          <p className="settings-ok">✓ Ready · {info.name} runs on this device</p>
          <button
            type="button"
            className="settings-secondary"
            disabled={removing}
            onClick={async () => {
              setRemoving(true);
              try {
                await removeDeviceModel(kind);
              } finally {
                setRemoving(false);
              }
            }}
          >
            {removing ? 'Removing…' : `Remove download (frees ${info.size})`}
          </button>
        </>
      )}
    </div>
  );
}

function Personality({ view, saving, save }: { view: SettingsView; saving: boolean; save: Save }) {
  const { settings, options } = view;
  const [instructions, setInstructions] = useState(settings.customInstructions);

  return (
    <section className="settings-section" aria-labelledby="settings-personality">
      <h3 id="settings-personality">Personality</h3>
      <div className="personality-grid" role="radiogroup" aria-label="Personality">
        {options.personalities.map((p) => {
          const [name, blurb] = PERSONALITY_LABELS[p] ?? [p, ''];
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={settings.personality === p}
              className="personality-card"
              disabled={saving}
              onClick={() => void save({ personality: p })}
            >
              <strong>{name}</strong>
              <span>{blurb}</span>
            </button>
          );
        })}
      </div>
      <label className="settings-field">
        <span>Your instructions</span>
        <textarea
          rows={3}
          maxLength={2000}
          value={instructions}
          placeholder="e.g. Call me Sam. I'm learning Spanish, so slip in a Spanish word now and then."
          onChange={(e) => setInstructions(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="settings-save"
        disabled={saving || instructions === settings.customInstructions}
        onClick={() => void save({ customInstructions: instructions })}
      >
        Save instructions
      </button>
    </section>
  );
}

/** Browser voices load asynchronously in Chrome. */
function useBrowserVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState(browserVoices);
  useEffect(() => {
    if (!browserCanSpeak) return;
    const update = () => setVoices(browserVoices());
    speechSynthesis.addEventListener('voiceschanged', update);
    return () => speechSynthesis.removeEventListener('voiceschanged', update);
  }, []);
  return voices;
}
