import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createAnalyser, type AudioAnalyser } from '../lib/audio';
import { debugLog } from '../lib/debug';
import { deviceModelReady, transcribe } from '../lib/deviceSpeech';
import { FRAME_SAMPLES, joinFrames, SAMPLE_RATE, watchSpeech, type SpeechWatcher } from '../lib/vad';
import type { Listener, ListenOptions, RecorderCallbacks } from './useWhisperRecorder';

/** Audio kept from before speech was confirmed, so the first word isn't clipped. */
const LEAD_IN_FRAMES = Math.ceil((0.8 * SAMPLE_RATE) / FRAME_SAMPLES);
/** Shorter than this isn't worth transcribing (models tend to invent words for clicks). */
const MIN_SAMPLES = 0.3 * SAMPLE_RATE;

interface Session {
  stream: MediaStream;
  audioCtx: AudioContext;
  watcher: SpeechWatcher | null;
  frames: Float32Array[];
  heardSpeech: boolean;
  done: boolean;
  discarded: boolean;
  abort: AbortController;
}

/** Speech-to-text with Whisper or Moonshine running on this device: private, and works offline. */
export function useDeviceRecognizer(callbacks: RecorderCallbacks): Listener {
  const [transcript, setTranscript] = useState('');
  const [analyser, setAnalyser] = useState<AudioAnalyser | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const callbacksRef = useRef(callbacks);
  useLayoutEffect(() => {
    callbacksRef.current = callbacks;
  });

  const release = useCallback((session: Session) => {
    session.watcher?.stop();
    session.stream.getTracks().forEach((t) => t.stop());
    void session.audioCtx.close().catch(() => {});
    if (sessionRef.current === session) {
      sessionRef.current = null;
      setAnalyser(null);
    }
  }, []);

  /** Stops listening and turns what was said into text. */
  const complete = useCallback(
    async (session: Session) => {
      if (session.done) return;
      session.done = true;
      release(session);
      if (session.discarded) return;

      const audio = joinFrames(session.frames);
      session.frames = [];
      if (!session.heardSpeech || audio.length < MIN_SAMPLES) {
        debugLog('[Device STT] no speech heard');
        callbacksRef.current.onTranscript('');
        return;
      }
      callbacksRef.current.onRecorded();
      try {
        setTranscript('...');
        debugLog(`[Device STT] transcribing ${(audio.length / SAMPLE_RATE).toFixed(1)} s`);
        const started = performance.now();
        const text = await transcribe(audio, session.abort.signal);
        debugLog(`[Device STT] "${text}" in ${Math.round(performance.now() - started)} ms`);
        setTranscript(text);
        if (!session.discarded) callbacksRef.current.onTranscript(text);
      } catch (err) {
        setTranscript('');
        if (!session.discarded) callbacksRef.current.onError(err);
      }
    },
    [release],
  );

  const cancel = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    session.discarded = true;
    session.done = true;
    session.abort.abort();
    release(session);
  }, [release]);

  const start = useCallback(
    async ({ handsFree }: ListenOptions = { handsFree: true }) => {
      cancel();
      // Fails fast with "download it in Settings first" rather than after the person has talked
      await deviceModelReady('listen');

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const audioCtx = new AudioContext();
      const node = audioCtx.createAnalyser();
      node.fftSize = 256;
      const source = audioCtx.createMediaStreamSource(stream);
      source.connect(node);

      const session: Session = {
        stream,
        audioCtx,
        watcher: null,
        frames: [],
        heardSpeech: false,
        done: false,
        discarded: false,
        abort: new AbortController(),
      };
      sessionRef.current = session;
      setAnalyser(createAnalyser(node));
      setTranscript('');

      try {
        session.watcher = await watchSpeech(audioCtx, source, {
          onFrame: (frame) => {
            session.frames.push(frame);
            // Until someone talks, keep only a short lead-in
            if (!session.heardSpeech && session.frames.length > LEAD_IN_FRAMES) session.frames.shift();
          },
          onSpeechStart: () => (session.heardSpeech = true),
          // Hands-free: the turn ends when they go quiet. Push-to-talk: when the key is released.
          onSpeechEnd: handsFree ? () => void complete(session) : undefined,
        });
      } catch (err) {
        release(session);
        throw err;
      }
      if (session.done) session.watcher.stop();
    },
    [cancel, complete, release],
  );

  const finish = useCallback(() => {
    const session = sessionRef.current;
    if (session) void complete(session);
  }, [complete]);

  return { transcript, analyser, start, finish, cancel };
}
