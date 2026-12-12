import { getStoredLocale, translate } from '../i18n';

const TOKEN_KEY = 'jitsideck_auth_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, body?: unknown, skipAuth = false): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (!skipAuth) {
    const token = getStoredToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const locale = getStoredLocale();
    let errMsg = translate(locale, 'Request failed ({status})', { status: res.status });
    try {
      const data = (await res.json()) as { error?: string; message?: string };
      const raw = data.error || data.message;
      if (raw) errMsg = translate(locale, raw);
    } catch {
      // keep fallback message
    }
    if (res.status === 401 && !skipAuth) {
      window.dispatchEvent(new CustomEvent('jitsideck:unauthorized'));
    }
    throw new ApiError(errMsg, res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, skipAuth = false) => request<T>('GET', path, undefined, skipAuth),
  post: <T>(path: string, body?: unknown, skipAuth = false) => request<T>('POST', path, body, skipAuth),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),

  async downloadFile(path: string, filename: string): Promise<void> {
    const token = getStoredToken();
    const res = await fetch(path, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(translate(getStoredLocale(), 'Failed to download file'));
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  recordingStreamUrl(recordingId: string): string {
    const token = getStoredToken();
    return `/api/recordings/${recordingId}/stream${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  },
};
