/** LLM layer: prompt shape, budgets, caching and rule-based fallback. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, chatCompletion, getAnalysisText, TEMPERATURE, MAX_TOKENS, MAX_TOKENS_REASONING, DEFAULT_MODEL } from '../src/llm.js';
import { makeFetchStub, makeFakeKv, jsonResponse } from './helpers.js';

const FACTS = {
  symbol: 'USD_IRR_FREE',
  label: 'دلار آزاد',
  price: 287200,
  price_unit: 'تومان',
  bubble_pct: null,
  scenario: 'خنثی',
};

function envWith(overrides = {}) {
  return {
    LLM_API_KEY: 'test-key',
    LLM_BASE_URL: 'https://llm.test/v1',
    LLM_MODEL: DEFAULT_MODEL,
    ...overrides,
  };
}

test('buildPrompt follows the spec sentence', () => {
  const prompt = buildPrompt(FACTS);
  assert.ok(prompt.includes('در ۴ جملهٔ کوتاه فارسی توضیح بده'));
  assert.ok(prompt.includes('عدد جدید اضافه نکن'));
  assert.ok(!prompt.includes('توصیهٔ سرمایه‌گذاری'));
  assert.ok(prompt.includes(JSON.stringify(FACTS)));
});

test('chatCompletion is disabled without a key', async () => {
  const res = await chatCompletion(envWith({ LLM_API_KEY: '' }), 'x');
  assert.equal(res.ok, false);
  assert.equal(res.error, 'LLM_DISABLED');
});

test('chatCompletion happy path and request shape', async () => {
  const { fetchImpl, calls } = makeFetchStub({
    'chat/completions': () => ({ choices: [{ message: { content: 'سلام' } }] }),
  });
  const res = await chatCompletion(envWith(), buildPrompt(FACTS), { fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.text, 'سلام');

  const body = JSON.parse(calls[0].body);
  assert.equal(body.model, DEFAULT_MODEL);
  assert.equal(body.temperature, TEMPERATURE);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key');
  assert.ok(calls[0].init.headers['User-Agent']);
});

test('reasoning models get a larger token budget', async () => {
  const { fetchImpl, calls } = makeFetchStub({
    'chat/completions': () => ({ choices: [{ message: { content: 'ok' } }] }),
  });
  await chatCompletion(envWith({ LLM_MODEL: 'openai/gpt-oss-120b' }), 'p', { fetchImpl });
  assert.equal(JSON.parse(calls[0].body).max_tokens, MAX_TOKENS_REASONING);

  await chatCompletion(envWith({ LLM_MODEL: 'llama-3.3-70b-versatile' }), 'p', { fetchImpl });
  assert.equal(JSON.parse(calls[1].body).max_tokens, MAX_TOKENS);
});

test('chatCompletion surfaces HTTP errors and empty content', async () => {
  const rate = makeFetchStub({ 'chat/completions': () => jsonResponse({ error: 'rate' }, 429) });
  const res = await chatCompletion(envWith(), 'p', { fetchImpl: rate.fetchImpl });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'HTTP 429');

  const empty = makeFetchStub({ 'chat/completions': () => ({ choices: [{ message: { content: '' } }] }) });
  const res2 = await chatCompletion(envWith(), 'p', { fetchImpl: empty.fetchImpl });
  assert.equal(res2.ok, false);
  assert.equal(res2.error, 'EMPTY_CONTENT');
});

test('getAnalysisText falls back to the rule line without a key', async () => {
  const res = await getAnalysisText(envWith({ LLM_API_KEY: '' }), 'USD_IRR_FREE', FACTS);
  assert.equal(res.via, 'fallback');
  assert.ok(res.text.includes('قیمت'));
  assert.ok(res.text.includes('روند خنثی'));
});

test('getAnalysisText caches LLM output in KV', async () => {
  const { fetchImpl, calls } = makeFetchStub({
    'chat/completions': () => ({ choices: [{ message: { content: 'متن تحلیل' } }] }),
  });
  const env = envWith({ CACHE: makeFakeKv() });

  const first = await getAnalysisText(env, 'USD_IRR_FREE', FACTS, { fetchImpl });
  assert.equal(first.via, 'llm');
  assert.equal(first.text, 'متن تحلیل');
  assert.equal(calls.length, 1);

  const second = await getAnalysisText(env, 'USD_IRR_FREE', FACTS, { fetchImpl });
  assert.equal(second.text, 'متن تحلیل');
  assert.equal(calls.length, 1); // served from cache — no new request

  // Different facts → different cache key → new request.
  await getAnalysisText(env, 'USD_IRR_FREE', { ...FACTS, price: 1 }, { fetchImpl });
  assert.equal(calls.length, 2);
});

test('getAnalysisText falls back when the LLM call fails', async () => {
  const { fetchImpl } = makeFetchStub({
    'chat/completions': () => jsonResponse({ error: 'boom' }, 500),
  });
  const res = await getAnalysisText(envWith({ CACHE: makeFakeKv() }), 'USD_IRR_FREE', FACTS, { fetchImpl });
  assert.equal(res.via, 'fallback');
  assert.ok(res.text.includes('قیمت'));
});
