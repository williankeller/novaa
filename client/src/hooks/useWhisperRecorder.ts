import { useRef, useState, useCallback, useLayoutEffect } from 'react';
import { createAnalyser, type AudioAnalyser } from '../lib/audio';
import { errorFrom } from '../lib/api';
import { debugLog } from '../lib/debug';
import { watchSpeech, type SpeechWatcher } from '../lib/vad';

export interface ListenOptions {
  /** Stop by itself once the person goes quiet. Off for push-to-talk, which stops on finish(). */
  handsFree: boolean;
}

/**
 * Turns speech into text. Implemented with OpenAI (this file), the browser (useSpeechRecognizer)
 * or a model on this device (useDeviceRecognizer).
 */
export interface Listener {
  transcript: string;
  analyser: AudioAnalyser | null;
  start: (opts?: ListenOptions) => Promise<void>;
  /** Stops listening and transcribes what was said. */
  finish: () => void;
  /** Stops listening and throws the audio away. */
  cancel: () => void;
}

export interface RecorderCallbacks {
  /** Recording stopped and the audio is being transcribed. */
  onRecorded: () => void;
  /** Transcription finished. Empty string when nothing intelligible was said. */
  onTranscript: (text: string) => void;
  onError: (err: unknown) => void;
}

interface Session {
  recorder: MediaRecorder;
  stream: MediaStream;
  audioCtx: AudioContext;
  /** Notices when the person stops talking (hands-free only). */
  watcher: SpeechWatcher | null;
  discarded: boolean;
}

export function useWhisperRecorder(callbacks: RecorderCallbacks): Listener {
  const [transcript, setTranscript] = useState('');
  const [analyser, setAnalyser] = useState<AudioAnalyser | null>(null);

  const sessionRef = useRef<Session | null>(null);
  // Always call the latest callbacks without restarting the recorder when they change
  const callbacksRef = useRef(callbacks);
  useLayoutEffect(() => {
    callbacksRef.current = callbacks;
  });

  // Releases one recording's mic, audio graph and speech detector. Safe to call twice.
  const release = useCallback((session: Session) => {
    session.watcher?.stop();
    session.stream.getTracks().forEach((t) => t.stop());
    void session.audioCtx.close().catch(() => {});
    if (sessionRef.current === session) {
      sessionRef.current = null;
      setAnalyser(null);
    }
  }, []);

  const discard = useCallback(
    (session: Session | null) => {
      if (!session) return;
      session.discarded = true;
      if (session.recorder.state === 'recording') session.recorder.stop();
      else release(session);
    },
    [release],
  );

  const start = useCallback(
    async ({ handsFree }: ListenOptions = { handsFree: true }) => {
      discard(sessionRef.current);

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const audioCtx = new AudioContext();
      const node = audioCtx.createAnalyser();
      node.fftSize = 256;
      const source = audioCtx.createMediaStreamSource(stream);
      source.connect(node);

      // webm/opus on Chrome and Firefox, mp4 on Safari
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      const session: Session = { recorder, stream, audioCtx, watcher: null, discarded: false };
      sessionRef.current = session;
      setAnalyser(createAnalyser(node));

      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        release(session);
        if (session.discarded) return;
        if (chunks.length === 0) {
          callbacksRef.current.onTranscript('');
          return;
        }
        callbacksRef.current.onRecorded();

        const blob = new Blob(chunks, { type: mimeType });
        debugLog(`[Whisper] sending ${blob.size} bytes (${mimeType})`);
        const form = new FormData();
        form.append('audio', blob, `recording.${mimeType.includes('webm') ? 'webm' : 'm4a'}`);

        try {
          setTranscript('...');
          const res = await fetch('/api/transcribe', { method: 'POST', body: form });
          if (!res.ok) throw await errorFrom(res);
          const text = String((await res.json()).text ?? '').trim();
          debugLog(`[Whisper] transcript: "${text}"`);
          setTranscript(text);
          if (!session.discarded) callbacksRef.current.onTranscript(text);
        } catch (err) {
          setTranscript('');
          if (!session.discarded) callbacksRef.current.onError(err);
        }
      };

      // Wait for the recorder to actually start before signalling ready, so no words are lost
      await new Promise<void>((resolve) => {
        recorder.onstart = () => resolve();
        recorder.start(250);
      });
      setTranscript('');
      if (!handsFree) return;

      // Stop once the person has talked and then gone quiet
      const watcher = await watchSpeech(audioCtx, source, {
        onSpeechEnd: () => {
          debugLog('[Whisper] silence after speech, stopping');
          if (recorder.state === 'recording') recorder.stop();
        },
      });
      if (session.discarded || recorder.state !== 'recording') watcher.stop();
      else session.watcher = watcher;
    },
    [discard, release],
  );

  /** Stops recording and throws the audio away (used when the person taps to cancel). */
  const cancel = useCallback(() => discard(sessionRef.current), [discard]);

  const finish = useCallback(() => {
    const session = sessionRef.current;
    if (session?.recorder.state === 'recording') session.recorder.stop();
  }, []);

  return { transcript, analyser, start, finish, cancel };
}
