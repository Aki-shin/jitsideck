// Lightweight in-memory SWR cache + in-flight request deduplication
interface CacheEntry<T = unknown> {
  data: T;
  updatedAt: number;
}

const dataCache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<unknown>>();

export function getCached<T>(key: string, maxAgeMs = 120_000): T | undefined {
  const entry = dataCache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.updatedAt > maxAgeMs) return undefined;
  return entry.data as T;
}

export function setCached<T>(key: string, data: T): void {
  dataCache.set(key, { data, updatedAt: Date.now() });
}

export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    dataCache.clear();
    return;
  }
  for (const key of dataCache.keys()) {
    if (key.startsWith(prefix)) {
      dataCache.delete(key);
    }
  }
}

export async function dedupFetch<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = fetcher()
    .then((res) => {
      setCached(key, res);
      return res;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}
