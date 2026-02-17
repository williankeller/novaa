import { useRef } from 'react';
import { useSocket } from './hooks/useSocket';
import type { AudioAnalyser } from './hooks/useAudioAnalyser';
import { useVoicePipeline } from './hooks/useVoicePipeline';
import NovaOrb from './components/NovaOrb';
import Controls from './components/Controls';
import './App.css';

const DEBUG = new URLSearchParams(window.location.search).has('debug');

export default function App() {
  const { state, emitState, connected } = useSocket();
  const pipeline = useVoicePipeline(emitState);
  const audioRef = useRef<AudioAnalyser | null>(null);

  // Use the pipeline's analysers — no separate mic stream needed
  if (pipeline.pipelinePhase === 'speaking' && pipeline.ttsAnalyser) {
    audioRef.current = pipeline.ttsAnalyser;
  } else if (pipeline.pipelinePhase === 'listening' && pipeline.micAnalyser) {
    audioRef.current = pipeline.micAnalyser;
  } else {
    audioRef.current = null;
  }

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
          micActive={pipeline.micAnalyser !== null}
        />
      )}
    </div>
  );
}
