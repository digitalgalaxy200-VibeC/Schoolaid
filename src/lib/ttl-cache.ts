/**
 * A tiny in-process TTL cache.
 *
 * The school dashboard resolves the psychomotor and affective trait templates on
 * every request — eight queries whose answer only changes when a school admin
 * edits their traits. Caching them for a minute removes that cost without letting
 * the dashboard report stale traits for long.
 *
 * Deliberately tiny: one process, one Map, no distribution, no eviction beyond
 * expiry. A cold instance simply re-reads, and nothing here is a source of truth.
 */

export type TtlCache<K, V> = {
  get(key: K): V | undefined;
  set(key: K, value: V): void;
  clear(): void;
};

/**
 * `now` is injectable so the expiry can be tested without waiting a minute.
 */
export function createTtlCache<K, V>(
  ttlMs: number,
  now: () => number = Date.now,
): TtlCache<K, V> {
  const entries = new Map<K, { value: V; expiresAt: number }>();

  return {
    get(key: K): V | undefined {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },

    set(key: K, value: V): void {
      entries.set(key, { value, expiresAt: now() + ttlMs });
    },

    clear(): void {
      entries.clear();
    },
  };
}
