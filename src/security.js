/**
 * Security helpers: Telegram Mini App initData validation (HMAC-SHA256),
 * webhook secret check and input sanitization. WebCrypto only.
 */

const encoder = new TextEncoder();

function bytesToHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time-ish comparison of two hex strings. */
export function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** HMAC-SHA256 as hex; key may be raw bytes (Uint8Array) or a string. */
export async function hmacSha256Hex(key, message) {
  const keyBytes = typeof key === 'string' ? encoder.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message));
  return bytesToHex(signature);
}

/**
 * Expected `hash` for Telegram Mini Apps initData.
 * secret_key = HMAC_SHA256("WebAppData", bot_token)
 * hash       = hex(HMAC_SHA256(secret_key, data_check_string))
 * data_check_string = sorted "key=value" lines of every field except `hash`.
 */
export async function computeInitDataHash(params, botToken) {
  const pairs = [];
  for (const [key, value] of params) {
    if (key !== 'hash') pairs.push(`${key}=${value}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = await crypto.subtle.importKey(
    'raw', encoder.encode('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const secretKeyBytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', secretKey, encoder.encode(botToken)),
  );
  return hmacSha256Hex(secretKeyBytes, dataCheckString);
}

/**
 * Validate initData. Returns {valid, reason, user}.
 * auth_date must be fresher than maxAgeSec (default 24h).
 */
export async function validateInitData(initData, botToken, options = {}) {
  const { maxAgeSec = 86400, nowSec = Math.floor(Date.now() / 1000) } = options;
  if (!initData || typeof initData !== 'string') return { valid: false, reason: 'MISSING' };
  if (!botToken) return { valid: false, reason: 'NO_TOKEN' };
  if (initData.length > 4096) return { valid: false, reason: 'TOO_LONG' };

  const params = new URLSearchParams(initData);
  const received = params.get('hash');
  if (!received) return { valid: false, reason: 'NO_HASH' };

  const expected = await computeInitDataHash(params, botToken);
  if (!timingSafeEqualHex(expected, String(received).toLowerCase())) {
    return { valid: false, reason: 'BAD_HASH' };
  }

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || nowSec - authDate > maxAgeSec) {
    return { valid: false, reason: 'STALE' };
  }

  let user = null;
  const userRaw = params.get('user');
  if (userRaw) {
    try {
      user = JSON.parse(userRaw);
    } catch {
      user = null;
    }
  }
  return { valid: true, reason: null, user };
}

/**
 * Webhook authenticity: compare X-Telegram-Bot-Api-Secret-Token with the
 * configured BOT_SECRET. An empty BOT_SECRET allows the request (documented
 * fallback for first setup), but is reported in /health.
 */
export function checkWebhookSecret(headerValue, botSecret) {
  if (!botSecret) return true;
  return timingSafeEqualHex(String(headerValue || ''), String(botSecret));
}

/** Trim, strip control characters and cap length (project cap: 200 chars). */
export function sanitizeText(value, maxLen = 200) {
  const text = String(value || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim();
  return text.slice(0, maxLen);
}

/** Generate a random secret (for BOT_SECRET generation in the README flow). */
export function randomSecret(bytes = 24) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

/**
 * Admin allowlist: `ADMIN_IDS` holds comma/space-separated Telegram user IDs.
 * When empty or unset the bot is open to everyone (default behavior).
 */
export function parseAllowedIds(raw) {
  if (!raw) return [];
  return String(raw)
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => Number.isInteger(n));
}

/** Is this user allowed? Empty allowlist → everyone. Active allowlist → exact IDs. */
export function isUserAllowed(userId, rawAllowed) {
  const allowed = parseAllowedIds(rawAllowed);
  if (allowed.length === 0) return true;
  return allowed.includes(Number(userId));
}

/** Strict list membership (empty list matches nobody) — for admin checks. */
export function isUserInList(userId, raw) {
  return parseAllowedIds(raw).includes(Number(userId));
}
