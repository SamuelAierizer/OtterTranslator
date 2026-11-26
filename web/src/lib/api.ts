/** Talks to the server. Every failure is an ApiError with a message for the person. */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

const UNREACHABLE = 'The server cannot be reached. Check your connection.';
const UNKNOWN = 'Something went wrong. Please try again.';

const listeners = new Set<() => void>();
/** Called when the session ended while the app was open. Returns how to stop listening. */
export function onSignedOut(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
/** A wrong password is also a 401, but not the end of a session. */
const announces = (url: string): boolean => !url.startsWith('/api/auth/');
export function announceSignedOut(): void { for (const listener of listeners) listener(); }

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Sent as it is, instead of `body`. */
  file?: Blob;
  signal?: AbortSignal;
}

export async function api<T = unknown>(url: string, { method = 'GET', body, file, signal }: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method, signal,
      headers: file ? { 'Content-Type': 'application/octet-stream' } : body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: file ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, UNREACHABLE);
  }
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return data as T;
  if (response.status === 401 && announces(url)) announceSignedOut();
  throw new ApiError(response.status, (data as { error?: string } | null)?.error ?? UNKNOWN);
}

/** What to show a person for any error. */
export const messageOf = (error: unknown): string => (error instanceof ApiError ? error.message : UNKNOWN);

/**
 * Send a file. XMLHttpRequest, because it is the only way to show how much has been sent.
 * `onProgress` gets the share from 0 to 1.
 */
export function uploadFile<T>(url: string, form: FormData, onProgress: (share: number) => void, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.upload.addEventListener('progress', (event) => { if (event.lengthComputable) onProgress(event.loaded / event.total); });
    request.addEventListener('load', () => {
      let data: unknown = null;
      try { data = JSON.parse(request.responseText); } catch { /* not JSON */ }
      if (request.status >= 200 && request.status < 300) { resolve(data as T); return; }
      if (request.status === 401) announceSignedOut();
      reject(new ApiError(request.status, (data as { error?: string } | null)?.error ?? 'The upload failed. Please try again.'));
    });
    request.addEventListener('error', () => reject(new ApiError(0, 'The upload was interrupted. Check your connection and try again.')));
    request.addEventListener('abort', () => reject(new DOMException('Upload cancelled', 'AbortError')));
    signal?.addEventListener('abort', () => request.abort(), { once: true });
    request.send(form);
  });
}
