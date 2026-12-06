import { formatClock } from '../lib/conversationLog';
import type { Timers } from '../hooks/useTimers';
import './Notices.css';

interface NoticesProps {
  timers: Timers;
  /** A short-lived note, e.g. "Remembered: likes tea". */
  toast: string | null;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Floating pills at the top of the screen: running timers, finished timers and quick notes. */
export default function Notices({ timers, toast }: NoticesProps) {
  if (!timers.active.length && !timers.rung.length && !toast) return null;
  return (
    <div className="notices">
      {timers.rung.map((t) => (
        <div key={t.id} className="notice notice-ring" role="alert">
          <span>⏰ {t.label ? `${capitalize(t.label)} timer is done` : 'Timer is done'}</span>
          <button type="button" className="notice-btn" onClick={() => timers.dismiss(t.id)}>
            Dismiss
          </button>
        </div>
      ))}
      {timers.active.map((t) => (
        <div key={t.id} className="notice">
          <span className="notice-clock" aria-hidden="true">
            {formatClock((t.endsAt - timers.now) / 1000)}
          </span>
          {t.label && <span className="notice-label">{t.label}</span>}
          <button
            type="button"
            className="notice-btn notice-x"
            aria-label={t.label ? `Cancel ${t.label} timer` : 'Cancel timer'}
            onClick={() => timers.cancel(t.id)}
          >
            ✕
          </button>
        </div>
      ))}
      {toast && (
        <div className="notice notice-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
