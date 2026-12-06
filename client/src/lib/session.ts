const KEY = 'novaa-session';

/**
 * Conversation ID for the server's short-term memory. It survives page refreshes
 * (not new tabs), and "New chat" swaps it so Novaa starts the conversation fresh.
 */
export function getSessionId(): string {
  let id = sessionStorage.getItem(KEY);
  if (!id) id = resetSession();
  return id;
}

export function resetSession(): string {
  const id = crypto.randomUUID();
  sessionStorage.setItem(KEY, id);
  return id;
}

export const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
