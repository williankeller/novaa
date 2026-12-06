import { useRef, useState, useCallback, useEffect, useLayoutEffect } from 'react';
import { useWhisperRecorder } from './useWhisperRecorder';
import type { AudioAnalyser } from '../lib/audio';
import { friendlyError, postJson } from '../lib/api';
import { streamChat, type ClientAction } from '../lib/chat';
import { getSessionId, timezone } from '../lib/session';
import { SpeechPlayer } from '../lib/speechPlayer';
import type { NovaStateName } from '../engine/states';
import type { ConversationLog } from './useConversationLog';

export type PipelinePhase = NovaStateName;

export interface VoicePipeline {
  start: () => void;
  cancel: () => void;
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
  player: SpeechPlayer | null;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface VoicePipelineOptions {
  /** Where what's said (both sides) is written down, for the chat panel. */
  log: ConversationLog;
  /** Runs things tools ask for, like starting a timer. */
  onAction: (action: ClientAction) => void;
}

export function useVoicePipeline({ log, onAction }: VoicePipelineOptions): VoicePipeline {
  // Latest log/onAction for the async conversation steps, without restarting them
  const deps = useRef({ log, onAction });
  useLayoutEffect(() => {
    deps.current = { log, onAction };
  });

  const [phase, setPhase] = useState<PipelinePhase>('idle');
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ttsAnalyser, setTtsAnalyser] = useState<AudioAnalyser | null>(null);

  const activeRef = useRef(false);
  const turnRef = useRef<Turn | null>(null);

  const endTurn = useCallback(() => {
    const turn = turnRef.current;
    if (!turn) return;
    turn.abort.abort();
    turn.player?.stop();
    turnRef.current = null;
    setTtsAnalyser(null);
  }, []);

  const newTurn = useCallback((): Turn => {
    endTurn();
    const turn: Turn = { abort: new AbortController(), player: null };
    turnRef.current = turn;
    return turn;
  }, [endTurn]);

  /** Plays whatever `produce` queues on the player, switching the orb to speaking on the first audio. */
  const speak = useCallback(async (turn: Turn, produce: (player: SpeechPlayer) => Promise<void>) => {
    const player = new SpeechPlayer(() => {
      if (turn.abort.signal.aborted) return;
      setTtsAnalyser(player.analyser);
      setPhase('speaking');
    });
    turn.player = player;
    try {
      await Promise.all([produce(player).finally(() => player.end()), player.play()]);
    } finally {
      player.stop();
      setTtsAnalyser(null);
    }
  }, []);

  // Refs break the cycle between the recorder (whose callbacks continue the
  // conversation) and the conversation steps (which restart the recorder).
  const recorderRef = useRef<ReturnType<typeof useWhisperRecorder> | null>(null);
  const respondRef = useRef<(text: string) => void>(() => {});

  const stopWithError = useCallback(
    (err: unknown) => {
      if (!activeRef.current) return;
      activeRef.current = false;
      endTurn();
      recorderRef.current?.cancel();
      setError(friendlyError(err));
      setPhase('idle');
    },
    [endTurn],
  );

  const listen = useCallback(async () => {
    if (!activeRef.current) return;
    try {
      await recorderRef.current?.start();
      if (activeRef.current) setPhase('listening');
    } catch (err) {
      stopWithError(err);
    }
  }, [stopWithError]);

  const recorder = useWhisperRecorder({
    onRecorded: () => {
      if (activeRef.current) setPhase('thinking');
    },
    onTranscript: (text) => {
      if (!activeRef.current) return;
      if (text) {
        deps.current.log.add('user', text, 'voice');
        respondRef.current(text);
      } else void listen(); // nothing intelligible: just keep listening
    },
    onError: stopWithError,
  });
  useLayoutEffect(() => {
    recorderRef.current = recorder;
  });

  const respond = useCallback(
    (text: string) => {
      const turn = newTurn();
      setPhase('thinking');
      setReply('');
      speak(turn, async (player) => {
        let full = '';
        let replyId: string | null = null;
        for await (const line of streamChat(text, 'voice', turn.abort.signal)) {
          if (line.action) deps.current.onAction(line.action);
          if (line.sentence) {
            full = full ? `${full} ${line.sentence}` : line.sentence;
            setReply(full);
            if (replyId) deps.current.log.update(replyId, full);
            else replyId = deps.current.log.add('assistant', full, 'voice');
            player.say(line.sentence);
          }
        }
      })
        .then(() => pause(300))
        .then(() => {
          if (!turn.abort.signal.aborted) return listen();
        })
        .catch((err) => {
          if (!turn.abort.signal.aborted) stopWithError(err);
        });
    },
    [newTurn, speak, listen, stopWithError],
  );
  useLayoutEffect(() => {
    respondRef.current = respond;
  }, [respond]);

  const start = useCallback(async () => {
    activeRef.current = true;
    setError(null);
    setReply('');
    setPhase('thinking');
    const turn = newTurn();
    try {
      // Novaa speaks first
      await speak(turn, async (player) => {
        const res = await postJson(
          '/api/greet',
          { sessionId: getSessionId(), timezone: timezone() },
          turn.abort.signal,
        );
        const { greeting } = await res.json();
        if (greeting) {
          setReply(greeting);
          deps.current.log.add('assistant', greeting, 'voice');
          player.say(greeting);
        }
      });
      await pause(300);
      if (!turn.abort.signal.aborted) await listen();
    } catch (err) {
      if (!turn.abort.signal.aborted) stopWithError(err);
    }
  }, [newTurn, speak, listen, stopWithError]);

  const cancel = useCallback(() => {
    activeRef.current = false;
    endTurn();
    recorderRef.current?.cancel();
    setPhase('idle');
  }, [endTurn]);

  // Release the mic and audio if the component goes away mid-conversation
  useEffect(() => cancel, [cancel]);

  return {
    start,
    cancel,
    isActive: phase !== 'idle',
    phase,
    transcript: recorder.transcript,
    reply,
    error,
    ttsAnalyser,
    micAnalyser: recorder.analyser,
  };
}
