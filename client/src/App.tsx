import { useSocket } from './hooks/useSocket';
import NovaOrb from './components/NovaOrb';
import Controls from './components/Controls';
import './App.css';

export default function App() {
  const { state, emitState } = useSocket();

  return (
    <div className="app">
      <div className="title">
        <h1>Nova</h1>
        <p>ai presence indicator</p>
      </div>

      <div className="note">
        <span>integration:</span> replace buttons with<br />
        Web Audio API AnalyserNode to drive<br />
        waveAmplitude + pulseSpeed from<br />
        mic input or TTS output
      </div>

      <NovaOrb state={state} />
      <Controls activeState={state} onStateChange={emitState} />
    </div>
  );
}
