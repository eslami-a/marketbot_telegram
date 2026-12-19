/**
 * LLM text layer: OpenAI-compatible chat completions with KV caching and a
 * rule-based fallback. If LLM_API_KEY is empty the bot runs fully rule-based.
 *
 * Verified live: reasoning models (e.g. openai/gpt-oss-120b) consume
 * reasoning tokens out of max_tokens, so the budget is raised for them.
 */

import { cachedJson, TEXT_TTL_SECONDS } from './cache.js';
import { hmacSha256Hex } from './security.js';
import { getSecret } from './db.js';
import { USER_AGENT } from './sources/common.js';
import { fallbackLine } from './calc/scenario.js';

export const DEFAULT_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
export const TEMPERATURE = 0.2;
export const MAX_TOKENS = 220;
export const MAX_TOKENS_REASONING = 700;

/** Prompt per project spec: 4 short Persian sentences, no new numbers. */
export function buildPrompt(facts) {
  return [
    'بر اساس JSON زیر در ۴ جملهٔ کوتاه فارسی توضیح بده: وضعیت قیمت، حباب/صرف، روند، ریسک.',
    'عدد جدید اضافه نکن.',
    'JSON:',
    JSON.stringify(facts),
  ].join('\n');
}

function isReasoningModel(model) {
  return /gpt-oss|reasoning/i.test(model || '');
}

/**
 * One chat completion call. Returns {ok, text, error}; never throws.
 */
export async function chatCompletion(env, prompt, { fetchImpl } = {}) {
  const baseUrl = ((await getSecret(env, 'LLM_BASE_URL')) || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const apiKey = await getSecret(env, 'LLM_API_KEY');
  const model = (await getSecret(env, 'LLM_MODEL')) || DEFAULT_MODEL;
  if (!apiKey) return { ok: false, text: '', error: 'LLM_DISABLED' };

  const doFetch = fetchImpl || env.FETCH || globalThis.fetch;
  try {
    const res = await doFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: TEMPERATURE,
        max_tokens: isReasoningModel(model) ? MAX_TOKENS_REASONING : MAX_TOKENS,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, text: '', error: `HTTP ${res.status}` };

    const payload = JSON.parse(text);
    const message = payload && Array.isArray(payload.choices) && payload.choices[0]
      ? payload.choices[0].message
      : null;
    const content = message && typeof message.content === 'string' ? message.content.trim() : '';
    if (!content) {
      return { ok: false, text: '', error: 'EMPTY_CONTENT' };
    }
    return { ok: true, text: content, error: null };
  } catch (err) {
    return { ok: false, text: '', error: String(err && err.message ? err.message : err) };
  }
}

/**
 * Analysis text for a symbol: KV-cached LLM output, or the rule-based
 * fallback line. Cache key `txt:<symbol>:<hash>` with TTL 3600s.
 */
export async function getAnalysisText(env, symbol, facts, { fetchImpl } = {}) {
  const model = (await getSecret(env, 'LLM_MODEL')) || DEFAULT_MODEL;
  const hash = (await hmacSha256Hex(`${model}|${JSON.stringify(facts)}`, 'txt')).slice(0, 16);
  const key = `txt:${symbol}:${hash}`;
  const cache = env.CACHE || null;

  const fallback = () => ({
    text: fallbackLine(facts),
    via: 'fallback',
    cached: false,
  });

  if (!(await getSecret(env, 'LLM_API_KEY'))) return fallback();

  const { value } = await cachedJson(cache, key, TEXT_TTL_SECONDS, async () => {
    const result = await chatCompletion(env, buildPrompt(facts), { fetchImpl });
    if (!result.ok) return null;
    return { text: result.text, via: 'llm' };
  });

  if (value && typeof value === 'object' && typeof value.text === 'string' && value.text) {
    return { text: value.text, via: value.via || 'llm', cached: true };
  }
  return fallback();
}
