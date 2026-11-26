/**
 * localStorage that never throws (private mode, quota exceeded, SSR) and never returns
 * malformed JSON. Persistence is a best-effort optimisation; the server is the source of truth.
 */
export const safeStorage = {
  get<T>(key: string): T | null {
    try {
      const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown): void {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Quota exceeded or storage disabled: keep working in memory.
    }
  },
  remove(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};
