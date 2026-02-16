import { useRef, useEffect } from 'react';
import { useSocket } from './hooks/useSocket';
import { useAudioAnalyser, type AudioAnalyser } from './hooks/useAudioAnalyser';
import { useVoicePipeline } from './hooks/useVoicePipeline';
import NovaOrb from './components/NovaOrb';
import Controls from './components/Controls';
import './App.css';

const DEBUG = new URLSearchParams(window.location.search).has('debug');

export default function App() {
  const { state, emitState, connected } = useSocket();
  const audio = useAudioAnalyser();
  const pipeline = useVoicePipeline(emitState);
  const audioRef = useRef<AudioAnalyser | null>(null);

  // Swap audio source based on pipeline phase
  if (pipeline.pipelinePhase === 'speaking' && pipeline.ttsAnalyser) {
    audioRef.current = pipeline.ttsAnalyser;
  } else if (pipeline.pipelinePhase === 'listening' && audio.isActive) {
    audioRef.current = { getAmplitude: audio.getAmplitude, getFrequency: audio.getFrequency };
  } else if (!pipeline.isActive && audio.isActive) {
    audioRef.current = { getAmplitude: audio.getAmplitude, getFrequency: audio.getFrequency };
  } else {
    audioRef.current = null;
  }

  // Auto-activate mic when entering listening state
  useEffect(() => {
    if (state === 'listening') {
      audio.start();
      return () => { audio.stop(); };
    }
  }, [state, audio]);

  return (
    <div className="app">
      <NovaOrb state={state} audioRef={audioRef} onClick={() => {
        if (pipeline.isActive) {
          pipeline.cancel();
        } else {
          pipeline.startListening();
        }
      }} />
      {DEBUG && (
        <Controls
          activeState={state}
          pipeline={pipeline}
          socketConnected={connected}
          micActive={audio.isActive}
        />
      )}
    </div>
  );
}
