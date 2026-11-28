export const DEBUG = new URLSearchParams(window.location.search).has('debug');

/** Console logging that only shows up with ?debug=true in the URL. */
export function debugLog(...args: unknown[]): void {
  if (DEBUG) console.log(...args);
}
