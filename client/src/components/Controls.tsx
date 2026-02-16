import type { NovaStateName } from '../engine/states';
import type { VoicePipeline } from '../hooks/useVoicePipeline';
import './Controls.css';

interface ControlsProps {
  activeState: NovaStateName;
  pipeline: VoicePipeline;
  socketConnected: boolean;
  micActive: boolean;
}

export default function Controls({ activeState, pipeline, socketConnected, micActive }: ControlsProps) {
  return (
    <div className="controls-wrap">
      <div className="voice-transcript">
        <p className="debug-text">
          state: {activeState} | phase: {pipeline.pipelinePhase}
        </p>
        <p className="debug-text">
          socket: {socketConnected ? 'connected' : 'disconnected'} | mic: {micActive ? 'on' : 'off'} | tts: {pipeline.ttsAnalyser ? 'playing' : 'off'}
        </p>
        {pipeline.transcript && (
          <p className="transcript-text">You: {pipeline.transcript}</p>
        )}
        {pipeline.reply && (
          <p className="reply-text">Nova: {pipeline.reply}</p>
        )}
        {pipeline.error && (
          <p className="error-text">Error: {pipeline.error}</p>
        )}
      </div>
    </div>
  );
}
