/**
 * Shared HTTP helper for all data sources.
 * Rules (project spec): timeout 8s, explicit User-Agent, and a failing
 * source must never break the others — adapters catch their own errors.
 */

export const USER_AGENT = 'marketbot-worker/1.0';
export const FETCH_TIMEOUT_MS = 8000;

/**
 * Resolve the fetch implementation. Tests inject a stub via `env.FETCH`;
 * in production the runtime's global fetch is used.
 */
export function getFetch(env) {
  if (env && typeof env.FETCH === 'function') return env.FETCH;
  return globalThis.fetch;
}

/**
 * GET a URL and parse JSON. Returns {ok, status, json, text, error}.
 * Never throws for network/HTTP problems; only for programmer errors.
 */
export async function httpGetJson(url, { fetchImpl, headers = {} } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...headers,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, status: res.status, json: null, text, error: `HTTP ${res.status}` };
    }
    try {
      return { ok: true, status: res.status, json: JSON.parse(text), text, error: null };
    } catch {
      return { ok: false, status: res.status, json: null, text, error: 'NON_JSON' };
    }
  } catch (err) {
    return { ok: false, status: 0, json: null, text: '', error: String(err && err.message ? err.message : err) };
  }
}

/** Parse numbers like "2,852,000" or "۲۸۵۲۰۰۰" into 2852000. */
export function parseLooseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const normalized = value
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/,/g, '')
    .replace(/[٫،]/g, '.')
    .trim();
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/** GET a URL and return raw text ({ok, status, text, error}). Never throws. */
export async function httpGetText(url, { fetchImpl, headers = {} } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(url, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, ...headers },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, status: res.status, text, error: `HTTP ${res.status}` };
    return { ok: true, status: res.status, text, error: null };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: String(err && err.message ? err.message : err) };
  }
}

/** Normalize any adapter failure into the shared shape. */
export function failure(source, error) {
  return { ok: false, source, ts: Date.now(), error: String(error || 'unknown error') };
}
