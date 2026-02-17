import { useRef, useState, useCallback } from 'react';

interface UseSpeechRecognitionOpts {
  onFinalTranscript: (text: string) => void;
}

export function useSpeechRecognition({ onFinalTranscript }: UseSpeechRecognitionOpts) {
  const [transcript, setTranscript] = useState('');
  const [isListening, setIsListening] = useState(false);
  const recRef = useRef<SpeechRecognition | null>(null);
  const finalRef = useRef('');
  const callbackRef = useRef(onFinalTranscript);
  callbackRef.current = onFinalTranscript;

  const SRClass = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const supported = !!SRClass;

  const start = useCallback(() => {
    console.log('[STT] start() called, SRClass:', !!SRClass, 'existing rec:', !!recRef.current);
    if (!SRClass) return;

    // Force-kill previous instance if it's still lingering
    if (recRef.current) {
      console.log('[STT] clearing stale recognition instance');
      try { recRef.current.abort(); } catch {}
      recRef.current = null;
    }

    const rec = new SRClass();
    rec.lang = 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    finalRef.current = '';

    rec.onstart = () => {
      console.log('[STT] recognition started');
    };

    rec.onresult = (e: SpeechRecognitionEvent) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        if (result.isFinal) {
          finalRef.current += result[0].transcript;
        } else {
          interim += result[0].transcript;
        }
      }
      console.log('[STT] onresult — final:', JSON.stringify(finalRef.current), 'interim:', JSON.stringify(interim));
      setTranscript(finalRef.current + interim);
    };

    rec.onerror = (e: SpeechRecognitionErrorEvent) => {
      console.error('[STT] error:', e.error, e.message);
      setIsListening(false);
      recRef.current = null;
    };

    rec.onend = () => {
      console.log('[STT] onend — finalTranscript:', JSON.stringify(finalRef.current));
      setIsListening(false);
      recRef.current = null;
      const text = finalRef.current.trim();
      if (text) {
        callbackRef.current(text);
      }
    };

    recRef.current = rec;
    rec.start();
    setIsListening(true);
    setTranscript('');
  }, [SRClass]);

  const stop = useCallback(() => {
    console.log('[STT] stop() called');
    recRef.current?.stop();
  }, []);

  return { transcript, isListening, supported, start, stop };
}
