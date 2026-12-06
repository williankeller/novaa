import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createAnalyser, type AudioAnalyser } from '../lib/audio';
import { debugLog } from '../lib/debug';
import { recognitionError } from '../lib/speechErrors';
import type { Listener, ListenOptions, RecorderCallbacks } from './useWhisperRecorder';

// The Web Speech API isn't in TypeScript's DOM types everywhere, so describe the bits we use.
interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

const Recognition: RecognitionCtor | undefined =
  typeof window === 'undefined'
    ? undefined
    : ((window as unknown as Record<string, RecognitionCtor | undefined>).SpeechRecognition ??
      (window as unknown as Record<string, RecognitionCtor | undefined>).webkitSpeechRecognition);

/** Chrome, Edge and Safari can do this; Firefox can't. */
export const browserCanListen = Boolean(Recognition);

interface Session {
  recognition: Recognition;
  stream: MediaStream;
  audioCtx: AudioContext;
  discarded: boolean;
}

/** Speech-to-text with the browser's built-in recognizer: free and needs no API key. */
export function useSpeechRecognizer(callbacks: RecorderCallbacks): Listener {
  const [transcript, setTranscript] = useState('');
  const [analyser, setAnalyser] = useState<AudioAnalyser | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const callbacksRef = useRef(callbacks);
  useLayoutEffect(() => {
    callbacksRef.current = callbacks;
  });

  const release = useCallback((session: Session) => {
    session.stream.getTracks().forEach((t) => t.stop());
    void session.audioCtx.close().catch(() => {});
    if (sessionRef.current === session) {
      sessionRef.current = null;
      setAnalyser(null);
    }
  }, []);

  const cancel = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    session.discarded = true;
    session.recognition.abort();
    release(session);
  }, [release]);

  const start = useCallback(
    async ({ handsFree }: ListenOptions = { handsFree: true }) => {
      cancel();
      if (!Recognition) {
        throw new Error(
          "This browser can't recognize speech. Try Chrome, Edge or Safari, or add an OpenAI key in Settings.",
        );
      }

      // The recognizer has its own mic; this one only feeds the orb's waves.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const audioCtx = new AudioContext();
      const node = audioCtx.createAnalyser();
      node.fftSize = 256;
      audioCtx.createMediaStreamSource(stream).connect(node);

      const recognition = new Recognition();
      recognition.lang = navigator.language;
      recognition.interimResults = true;
      // Hands-free: the browser stops at the first pause. Push-to-talk: keep going until finish().
      recognition.continuous = !handsFree;

      const session: Session = { recognition, stream, audioCtx, discarded: false };
      sessionRef.current = session;
      setAnalyser(createAnalyser(node));
      setTranscript('');

      let finalText = '';
      let failure: Error | null = null;

      recognition.onresult = (e) => {
        let interim = '';
        finalText = '';
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        setTranscript((finalText + interim).trim());
      };
      recognition.onerror = (e) => {
        debugLog(`[Speech] error: ${e.error}`);
        failure = recognitionError(e.error);
      };
      recognition.onend = () => {
        release(session);
        if (session.discarded) return;
        if (failure) {
          callbacksRef.current.onError(failure);
          return;
        }
        const text = finalText.trim();
        debugLog(`[Speech] transcript: "${text}"`);
        if (text) callbacksRef.current.onRecorded();
        callbacksRef.current.onTranscript(text);
      };

      await new Promise<void>((resolve, reject) => {
        recognition.onstart = () => resolve();
        try {
          recognition.start();
        } catch (err) {
          release(session);
          reject(err);
        }
      });
    },
    [cancel, release],
  );

  const finish = useCallback(() => sessionRef.current?.recognition.stop(), []);

  return { transcript, analyser, start, finish, cancel };
}
