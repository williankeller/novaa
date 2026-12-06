import { useRef, useState, useCallback, useLayoutEffect } from 'react';
import { createAnalyser, rms, type AudioAnalyser } from '../lib/audio';
import { errorFrom } from '../lib/api';
import { debugLog } from '../lib/debug';

export interface ListenOptions {
  /** Stop by itself once the person goes quiet. Off for push-to-talk, which stops on finish(). */
  handsFree: boolean;
}

/** Turns speech into text. Implemented with OpenAI (this file) or the browser (useSpeechRecognizer). */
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
  raf: number;
  warmup: ReturnType<typeof setTimeout> | null;
  discarded: boolean;
}

interface UseWhisperRecorderOpts extends RecorderCallbacks {
  silenceThreshold?: number; // amplitude below this = silence (0-1)
  silenceTimeout?: number; // ms of silence before auto-stop
}

export function useWhisperRecorder({
  silenceThreshold = 0.15,
  silenceTimeout = 1800,
  ...callbacks
}: UseWhisperRecorderOpts): Listener {
  const [transcript, setTranscript] = useState('');
  const [analyser, setAnalyser] = useState<AudioAnalyser | null>(null);

  const sessionRef = useRef<Session | null>(null);
  // Always call the latest callbacks without restarting the recorder when they change
  const callbacksRef = useRef(callbacks);
  useLayoutEffect(() => {
    callbacksRef.current = callbacks;
  });

  // Releases one recording's mic, audio graph and timers. Safe to call twice.
  const release = useCallback((session: Session) => {
    if (session.warmup) clearTimeout(session.warmup);
    cancelAnimationFrame(session.raf);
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
      audioCtx.createMediaStreamSource(stream).connect(node);
      const freqData = new Uint8Array(node.frequencyBinCount);

      // webm/opus on Chrome and Firefox, mp4 on Safari
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      const session: Session = { recorder, stream, audioCtx, raf: 0, warmup: null, discarded: false };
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

      // Two thresholds: a higher one to confirm real speech (not background noise),
      // then a lower one to notice when the speaker has stopped.
      const speechThreshold = silenceThreshold * 2;
      let hasHeardSpeech = false;
      let silentSince: number | null = null;

      const checkSilence = () => {
        if (session.discarded || recorder.state !== 'recording') return;
        node.getByteFrequencyData(freqData);
        const level = rms(freqData);

        if (!hasHeardSpeech) {
          if (level >= speechThreshold) {
            debugLog(`[Whisper] speech detected (rms ${level.toFixed(3)})`);
            hasHeardSpeech = true;
          }
        } else if (level >= silenceThreshold) {
          silentSince = null;
        } else if (silentSince === null) {
          silentSince = performance.now();
        } else if (performance.now() - silentSince > silenceTimeout) {
          debugLog('[Whisper] silence after speech, stopping');
          recorder.stop();
          return;
        }
        session.raf = requestAnimationFrame(checkSilence);
      };

      // Give the mic a moment to warm up before listening for silence
      session.warmup = setTimeout(() => {
        session.raf = requestAnimationFrame(checkSilence);
      }, 1000);
    },
    [discard, release, silenceThreshold, silenceTimeout],
  );

  /** Stops recording and throws the audio away (used when the person taps to cancel). */
  const cancel = useCallback(() => discard(sessionRef.current), [discard]);

  const finish = useCallback(() => {
    const session = sessionRef.current;
    if (session?.recorder.state === 'recording') session.recorder.stop();
  }, []);

  return { transcript, analyser, start, finish, cancel };
}
