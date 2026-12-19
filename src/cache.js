/**
 * Tiny KV cache helper (namespace CACHE).
 * Keys: `data:<source>` (TTL 900s) and `txt:<symbol>:<hash>` (TTL 3600s).
 */

export const DATA_TTL_SECONDS = 900;
export const TEXT_TTL_SECONDS = 3600;

/**
 * Read JSON from cache; on miss run `loader` and store the result.
 * A cache failure never breaks the request (loader still runs).
 */
export async function cachedJson(cache, key, ttlSeconds, loader) {
  let cached = null;
  if (cache && typeof cache.get === 'function') {
    try {
      cached = await cache.get(key, 'json');
    } catch {
      cached = null;
    }
  }
  if (cached !== null && cached !== undefined) return { value: cached, cached: true };

  const value = await loader();
  if (cache && typeof cache.put === 'function' && value !== null && value !== undefined) {
    try {
      await cache.put(key, JSON.stringify(value), { expirationTtl: ttlSeconds });
    } catch {
      // Cache write failures are non-fatal.
    }
  }
  return { value, cached: false };
}
