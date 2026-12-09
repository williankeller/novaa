import { useRef, useState, useCallback, useEffect, useLayoutEffect } from 'react';
import { useWhisperRecorder, type Listener, type RecorderCallbacks } from './useWhisperRecorder';
import { useSpeechRecognizer } from './useSpeechRecognizer';
import { useDeviceRecognizer } from './useDeviceRecognizer';
import type { AudioAnalyser } from '../lib/audio';
import { friendlyError } from '../lib/api';
import { greet, streamChat, type ClientAction } from '../lib/chat';
import { deviceVoice, SpeechPlayer } from '../lib/speechPlayer';
import { BrowserSpeaker, type Speaker } from '../lib/speaker';
import { watchForSpeech } from '../lib/voiceActivity';
import { preloadSpeechDetector } from '../lib/vad';
import type { NovaStateName } from '../engine/states';
import type { ConversationLog } from './useConversationLog';
import type { ResolvedEngine } from '../lib/preferences';

export type PipelinePhase = NovaStateName;

export interface VoicePipeline {
  /** Starts a hands-free conversation: Novaa greets you, then listens after every reply. */
  start: () => void;
  cancel: () => void;
  /** Push-to-talk: listen while a key is held, answer when it's released. */
  pushToTalkStart: () => void;
  pushToTalkEnd: () => void;
  isActive: boolean;
  phase: PipelinePhase;
  transcript: string;
  reply: string;
  error: string | null;
  ttsAnalyser: AudioAnalyser | null;
  micAnalyser: AudioAnalyser | null;
}

/** One request/response cycle (greeting or reply). Aborting it stops its fetches and audio. */
interface Turn {
  abort: AbortController;
  player: Speaker | null;
  /** Stops listening for the person talking over Novaa. */
  stopWatching: (() => void) | null;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface VoicePipelineOptions {
  /** Where what's said (both sides) is written down, for the chat panel. */
  log: ConversationLog;
  /** Runs things tools ask for, like starting a timer. */
  onAction: (action: ClientAction) => void;
  /** Who turns speech into text, and text into speech. */
  engines: { listen: ResolvedEngine; speak: ResolvedEngine };
  /** Browser voice name, when the browser speaks. */
  browserVoice: string;
  /** Kokoro voice, when this device speaks. */
  deviceVoice: string;
  /** Let the person interrupt Novaa by talking over it. */
  interrupt: boolean;
  /** The model runs in this browser instead of on the server. */
  inBrowser: boolean;
}

export function useVoicePipeline(options: VoicePipelineOptions): VoicePipeline {
  // Latest options for the async conversation steps, without restarting them
  const opts = useRef(options);
  useLayoutEffect(() => {
    opts.current = options;
  });

  const [phase, setPhase] = useState<PipelinePhase>('idle');
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ttsAnalyser, setTtsAnalyser] = useState<AudioAnalyser | null>(null);

  const activeRef = useRef(false);
  /** Hands-free: keep listening after each reply. Off when the conversation is push-to-talk. */
  const continuousRef = useRef(false);
  const keyHeldRef = useRef(false);
  const turnRef = useRef<Turn | null>(null);

  const endTurn = useCallback(() => {
    const turn = turnRef.current;
    if (!turn) return;
    turn.abort.abort();
    turn.player?.stop();
    turn.stopWatching?.();
    turnRef.current = null;
    setTtsAnalyser(null);
  }, []);

  const newTurn = useCallback((): Turn => {
    endTurn();
    const turn: Turn = { abort: new AbortController(), player: null, stopWatching: null };
    turnRef.current = turn;
    return turn;
  }, [endTurn]);

  // Refs break the cycle between the listener (whose callbacks continue the
  // conversation) and the conversation steps (which restart the listener).
  const listenerRef = useRef<Listener | null>(null);
  const respondRef = useRef<(text: string) => void>(() => {});
  const interruptRef = useRef<() => void>(() => {});

  /** Plays whatever `produce` queues on the speaker, switching the orb to speaking on the first audio. */
  const speak = useCallback(async (turn: Turn, produce: (player: Speaker) => Promise<void>) => {
    const onFirstAudio = () => {
      if (turn.abort.signal.aborted) return;
      setTtsAnalyser(player.analyser);
      setPhase('speaking');
      if (opts.current.interrupt) {
        watchForSpeech(() => interruptRef.current())
          .then((stop) => {
            if (turn.abort.signal.aborted || turnRef.current !== turn) stop();
            else turn.stopWatching = stop;
          })
          .catch(() => {}); // no mic: you can still interrupt with the keyboard
      }
    };
    const player = createSpeaker(opts.current, onFirstAudio);
    turn.player = player;
    try {
      await Promise.all([produce(player).finally(() => player.end()), player.play()]);
    } finally {
      player.stop();
      turn.stopWatching?.();
      setTtsAnalyser(null);
    }
  }, []);

  const finishConversation = useCallback(() => {
    activeRef.current = false;
    setPhase('idle');
  }, []);

  const stopWithError = useCallback(
    (err: unknown) => {
      if (!activeRef.current) return;
      activeRef.current = false;
      endTurn();
      listenerRef.current?.cancel();
      setError(friendlyError(err));
      setPhase('idle');
    },
    [endTurn],
  );

  const listen = useCallback(async () => {
    if (!activeRef.current) return;
    try {
      await listenerRef.current?.start({ handsFree: true });
      if (activeRef.current) setPhase('listening');
    } catch (err) {
      stopWithError(err);
    }
  }, [stopWithError]);

  /** After a reply (or nothing heard): keep listening if hands-free, otherwise go quiet. */
  const carryOn = useCallback(() => {
    if (continuousRef.current) return listen();
    finishConversation();
  }, [listen, finishConversation]);

  const callbacks: RecorderCallbacks = {
    onRecorded: () => {
      if (activeRef.current) setPhase('thinking');
    },
    onTranscript: (text) => {
      if (!activeRef.current) return;
      if (text) {
        opts.current.log.add('user', text, 'voice');
        respondRef.current(text);
      } else void carryOn(); // nothing intelligible
    },
    onError: stopWithError,
  };
  const whisper = useWhisperRecorder(callbacks);
  const browser = useSpeechRecognizer(callbacks);
  const device = useDeviceRecognizer(callbacks);
  const listener = { server: whisper, browser, device }[options.engines.listen];
  useLayoutEffect(() => {
    listenerRef.current = listener;
  });

  const respond = useCallback(
    (text: string) => {
      const turn = newTurn();
      setPhase('thinking');
      setReply('');
      speak(turn, async (player) => {
        let full = '';
        let replyId: string | null = null;
        for await (const line of streamChat(text, 'voice', turn.abort.signal, opts.current.inBrowser)) {
          if (line.action) opts.current.onAction(line.action);
          if (line.sentence) {
            full = full ? `${full} ${line.sentence}` : line.sentence;
            setReply(full);
            if (replyId) opts.current.log.update(replyId, full);
            else replyId = opts.current.log.add('assistant', full, 'voice');
            player.say(line.sentence);
          }
        }
      })
        .then(() => pause(300))
        .then(() => {
          if (!turn.abort.signal.aborted) return carryOn();
        })
        .catch((err) => {
          if (!turn.abort.signal.aborted) stopWithError(err);
        });
    },
    [newTurn, speak, carryOn, stopWithError],
  );
  useLayoutEffect(() => {
    respondRef.current = respond;
  }, [respond]);

  // The person talked over Novaa: stop speaking and listen to them.
  useLayoutEffect(() => {
    interruptRef.current = () => {
      if (!activeRef.current || keyHeldRef.current) return;
      endTurn();
      void listen();
    };
  });

  const start = useCallback(async () => {
    // Loads while Novaa greets, so listening starts right away
    preloadSpeechDetector();
    activeRef.current = true;
    continuousRef.current = true;
    setError(null);
    setReply('');
    setPhase('thinking');
    const turn = newTurn();
    try {
      // Novaa speaks first
      await speak(turn, async (player) => {
        const greeting = await greet(turn.abort.signal, opts.current.inBrowser);
        if (greeting) {
          setReply(greeting);
          opts.current.log.add('assistant', greeting, 'voice');
          player.say(greeting);
        }
      });
      await pause(300);
      if (!turn.abort.signal.aborted) await listen();
    } catch (err) {
      if (!turn.abort.signal.aborted) stopWithError(err);
    }
  }, [newTurn, speak, listen, stopWithError]);

  const pushToTalkStart = useCallback(async () => {
    keyHeldRef.current = true;
    preloadSpeechDetector();
    if (!activeRef.current) {
      // A one-off question: answer it, then go quiet
      activeRef.current = true;
      continuousRef.current = false;
      setError(null);
      setReply('');
    }
    endTurn();
    whisper.cancel();
    browser.cancel();
    device.cancel();
    try {
      await listenerRef.current?.start({ handsFree: false });
      if (!activeRef.current) return;
      setPhase('listening');
      // Released before the mic was ready: take whatever was said
      if (!keyHeldRef.current) listenerRef.current?.finish();
    } catch (err) {
      stopWithError(err);
    }
  }, [endTurn, whisper, browser, device, stopWithError]);

  const pushToTalkEnd = useCallback(() => {
    if (!keyHeldRef.current) return;
    keyHeldRef.current = false;
    listenerRef.current?.finish();
  }, []);

  const { cancel: cancelWhisper } = whisper;
  const { cancel: cancelBrowser } = browser;
  const { cancel: cancelDevice } = device;
  const cancel = useCallback(() => {
    activeRef.current = false;
    keyHeldRef.current = false;
    endTurn();
    cancelWhisper();
    cancelBrowser();
    cancelDevice();
    setPhase('idle');
  }, [endTurn, cancelWhisper, cancelBrowser, cancelDevice]);

  // Release the mic and audio if the component goes away mid-conversation
  useEffect(() => cancel, [cancel]);

  return {
    start,
    cancel,
    pushToTalkStart,
    pushToTalkEnd,
    isActive: phase !== 'idle',
    phase,
    transcript: listener.transcript,
    reply,
    error,
    ttsAnalyser,
    micAnalyser: listener.analyser,
  };
}

/** The voice the person picked: OpenAI's, the browser's, or Kokoro on this device. */
export function createSpeaker(
  {
    engines,
    browserVoice,
    deviceVoice: kokoroVoice,
  }: Pick<VoicePipelineOptions, 'engines' | 'browserVoice' | 'deviceVoice'>,
  onFirstAudio: () => void,
): Speaker {
  switch (engines.speak) {
    case 'browser':
      return new BrowserSpeaker(onFirstAudio, browserVoice);
    case 'device':
      return new SpeechPlayer(onFirstAudio, deviceVoice(kokoroVoice));
    default:
      return new SpeechPlayer(onFirstAudio);
  }
}
