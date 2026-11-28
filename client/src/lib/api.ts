export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export async function errorFrom(res: Response): Promise<ApiError> {
  try {
    const { error } = await res.json();
    if (typeof error === 'string' && error) return new ApiError(error, res.status);
  } catch {
    // body wasn't JSON
  }
  return new ApiError(`Request failed (${res.status})`, res.status);
}

export async function postJson(url: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw await errorFrom(res);
  return res;
}

/** Parses a newline-delimited JSON stream, yielding each object as soon as its line is complete. */
export async function* readNdjson<T = unknown>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) yield JSON.parse(line) as T;
      if (done) break;
    }
    if (buffer.trim()) yield JSON.parse(buffer) as T;
  } finally {
    reader.releaseLock();
  }
}

/** Turns any failure into something a person can act on. */
export function friendlyError(err: unknown): string {
  if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
    return "Novaa can't hear you: microphone access is blocked. Allow it in your browser's site settings, then tap again.";
  }
  if (err instanceof DOMException && err.name === 'NotFoundError') {
    return 'No microphone found. Plug one in and tap again.';
  }
  if (err instanceof TypeError) {
    return "Can't reach the Novaa server. Is it running? (npm run dev)";
  }
  if (err instanceof Error) return err.message;
  return String(err);
}
