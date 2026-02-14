import { useState, useEffect, useRef } from 'react';
import { STATES, type NovaStateName } from '../engine/states';
import './Controls.css';

interface ControlsProps {
  activeState: NovaStateName;
  onStateChange: (state: NovaStateName) => void;
}

const BUTTONS: { state: NovaStateName; icon: string; color: string }[] = [
  { state: 'idle', icon: '\u25CB', color: '#6366f1' },
  { state: 'listening', icon: '\u25C9', color: '#22d3ee' },
  { state: 'thinking', icon: '\u27F3', color: '#f97316' },
  { state: 'speaking', icon: '\u224B', color: '#a855f7' },
];

export default function Controls({ activeState, onStateChange }: ControlsProps) {
  const [demo, setDemo] = useState(false);
  const demoRef = useRef(false);

  useEffect(() => {
    demoRef.current = demo;
    if (!demo) return;
    const order: NovaStateName[] = ['idle', 'listening', 'thinking', 'speaking'];
    let i = order.indexOf(activeState);
    const iv = setInterval(() => {
      if (!demoRef.current) return;
      i = (i + 1) % 4;
      onStateChange(order[i]);
    }, 3000);
    return () => clearInterval(iv);
  }, [demo, activeState, onStateChange]);

  const pick = (s: NovaStateName) => {
    setDemo(false);
    onStateChange(s);
  };

  return (
    <div className="controls-wrap">
      <div className="state-indicator">
        <span className="state-indicator-label">State</span>
        <span
          className="state-indicator-name"
          style={{ color: BUTTONS.find((b) => b.state === activeState)?.color }}
        >
          {STATES[activeState].label}
        </span>
      </div>

      <div className="controls-bar">
        {BUTTONS.map(({ state, icon, color }) => (
          <button
            key={state}
            className={`ctrl-btn ${activeState === state ? 'active' : ''}`}
            onClick={() => pick(state)}
            title={STATES[state].label}
            style={{
              borderColor: activeState === state ? color : undefined,
              background: activeState === state ? `${color}22` : undefined,
              color: activeState === state ? color : undefined,
            }}
          >
            {icon}
          </button>
        ))}
        <div className="ctrl-divider" />
        <button
          className={`ctrl-demo ${demo ? 'active' : ''}`}
          onClick={() => {
            setDemo(!demo);
            if (!demo) onStateChange('idle');
          }}
        >
          {demo ? '\u23F8 Stop' : '\u25B6 Demo'}
        </button>
      </div>
    </div>
  );
}
