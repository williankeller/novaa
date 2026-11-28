export interface Logger {
  info: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  /** Conversation content (transcripts, replies). Only printed when NOVA_DEBUG is on. */
  debug: (...args: unknown[]) => void;
}

export function createLogger(debug: boolean): Logger {
  return {
    info: (...args) => console.log('[Novaa]', ...args),
    error: (...args) => console.error('[Novaa]', ...args),
    debug: (...args) => {
      if (debug) console.log('[Novaa:debug]', ...args);
    },
  };
}

export const silentLogger: Logger = { info() {}, error() {}, debug() {} };
