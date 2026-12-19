/**
 * End-to-end worker tests: router, webhook flow, Mini App API, rate limits
 * and the scheduled job — all against fixture data and in-memory doubles.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { BUILD } from '../src/build.js';
import { readFileSync } from 'node:fs';
import { computeInitDataHash } from '../src/security.js';
import {
  makeFetchStub, makeFakeDb, makeFakeKv, dataRoutes, textUpdate,
} from './helpers.js';

const BOT_TOKEN = '123456789:TESTTOKEN';
const BOT_SECRET = 'test-secret';

function makeEnv(overrides = {}) {
  const routes = dataRoutes({
    'api.telegram.org': (url, init) => ({ ok: true, result: { message_id: 1 } }),
    ...overrides.routes,
  });
  const { fetchImpl, calls } = makeFetchStub(routes);
  const env = {
    DB: makeFakeDb(),
    CACHE: makeFakeKv(),
    BOT_TOKEN,
    BOT_SECRET,
    LLM_API_KEY: '',
    FETCH: fetchImpl,
    ...overrides.env,
  };
  return { env, calls };
}

function get(path, { headers = {} } = {}) {
  return new Request(`https://bot.example${path}`, { method: 'GET', headers });
}

function post(path, body, secret = BOT_SECRET) {
  return new Request(`https://bot.example${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': secret,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function makeInitData(nowSec, userId = 777) {
  const params = new URLSearchParams();
  params.set('user', JSON.stringify({ id: userId, first_name: 'Test' }));
  params.set('auth_date', String(nowSec));
  params.set('hash', 'placeholder');
  params.set('hash', await computeInitDataHash(params, BOT_TOKEN));
  return params.toString();
}

function sentTexts(calls) {
  return calls
    .filter((c) => c.url.includes('sendMessage') && c.body)
    .map((c) => JSON.parse(c.body).text);
}

test('GET /health responds ok', async () => {
  const { env } = makeEnv();
  const res = await worker.fetch(get('/health'), env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.time);
});

test('/health?diag= reports state only to the secret holder', async () => {
  const { env } = makeEnv({
    env: { BOT_SECRET: 'SECR', ADMIN_IDS: '100' },
    routes: {
      'api.telegram.org': (url) => {
        if (url.includes('getMe')) return { ok: true, result: { username: 'bazar_negar_bot' } };
        if (url.includes('getWebhookInfo')) {
          return {
            ok: true,
            result: {
              url: 'https://marketbot.example.workers.dev/webhook',
              pending_update_count: 2,
              last_error_message: 'Wrong response from the webhook: 401 Unauthorized',
            },
          };
        }
        return { ok: true, result: {} };
      },
    },
  });

  // Wrong secret → plain health only.
  const plain = await (await worker.fetch(get('/health?diag=NOPE'), env)).json();
  assert.equal(plain.ok, true);
  assert.equal(plain.telegram_token_ok, undefined);

  // Correct secret → full diagnostics.
  const d = await (await worker.fetch(get('/health?diag=SECR'), env)).json();
  assert.equal(d.telegram_token_ok, true);
  assert.equal(d.bot_username, 'bazar_negar_bot');
  assert.equal(d.webhook_url, 'https://marketbot.example.workers.dev/webhook');
  assert.ok(d.webhook_last_error.includes('401'));
  assert.equal(d.webhook_pending, 2);
  assert.equal(d.d1_ok, true);
  assert.equal(d.kv_ok, true);
  assert.equal(d.admin_ids, '100');
});

test('entry module exports only the worker handlers (runtime contract)', () => {
  // workerd rejects non-handler exports on the entry module ("Incorrect type
  // for map entry ..."), so anything else must live in a helper module.
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.ok(!/\bexport\s+(const|let|var|function|class)\b/.test(src), 'no named exports in src/index.js');
});

test('/api/history serves real candles for the chart', async () => {
  const { env } = makeEnv();
  const denied = await worker.fetch(get('/api/history?symbol=BTC'), env);
  assert.equal(denied.status, 403);

  const initData = await makeInitData(Math.floor(Date.now() / 1000));
  // seed 5 hours of samples (one per 30 min)
  const now = Date.now();
  for (let i = 10; i >= 0; i--) {
    env.DB.__state.prices.push({ symbol: 'BTC', source: 'x', value: 100 + i, ts: now - i * 30 * 60 * 1000 });
  }
  const res = await worker.fetch(get('/api/history?symbol=BTC&tf=1h&limit=50', {
    headers: { 'X-Telegram-Init-Data': initData },
  }), env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.symbol, 'BTC');
  assert.equal(body.tf, '1h');
  assert.ok(body.candles.length >= 4, 'candles built from samples');
  for (const c of body.candles) {
    assert.ok(c.high >= c.low && c.high >= c.open && c.high >= c.close && c.low <= c.open && c.low <= c.close);
  }
  assert.ok(Array.isArray(body.sma20));
  assert.ok(Array.isArray(body.rsi));
  const bad = await worker.fetch(get('/api/history?symbol=NOPE&tf=1h', {
    headers: { 'X-Telegram-Init-Data': initData },
  }), env);
  assert.equal(bad.status, 400);
});

test('GET / serves the Mini App page', async () => {
  const { env } = makeEnv();
  const res = await worker.fetch(get('/'), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('Content-Type'), /text\/html/);
  const html = await res.text();
  assert.ok(html.includes('بازار امروز'));
  assert.ok(html.includes('build: ' + BUILD), 'build marker present');
  assert.ok(html.includes('prefers-color-scheme'));
  assert.ok(!html.includes('http://') || !html.includes('src="http')); // no external assets
});

test('unknown routes return JSON 404', async () => {
  const { env } = makeEnv();
  const res = await worker.fetch(get('/nope'), env);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'NOT_FOUND');
});

test('webhook rejects a bad secret', async () => {
  const { env, calls } = makeEnv();
  const res = await worker.fetch(post('/webhook', textUpdate('/start'), 'WRONG'), env);
  assert.equal(res.status, 401);
  assert.equal(calls.filter((c) => c.url.includes('sendMessage')).length, 0);
});

test('webhook rejects malformed JSON and oversized bodies', async () => {
  const { env } = makeEnv();
  const bad = await worker.fetch(post('/webhook', '{not json'), env);
  assert.equal(bad.status, 400);
  const big = await worker.fetch(post('/webhook', 'x'.repeat(70000)), env);
  assert.equal(big.status, 413);
});

test('/start answers with the welcome keyboard', async () => {
  const { env, calls } = makeEnv();
  const res = await worker.fetch(post('/webhook', textUpdate('/start')), env);
  assert.equal(res.status, 200);
  const texts = sentTexts(calls);
  assert.equal(texts.length, 1);
  assert.ok(texts[0].includes('ربات تحلیل بازار'));
  const markup = JSON.parse(calls.find((c) => c.url.includes('sendMessage')).body).reply_markup;
  assert.equal(markup.keyboard[0][0].text, 'قیمت‌ها');
  assert.equal(markup.resize_keyboard, true);
});

test('user-feature commands self-heal the schema and answer', async () => {
  // No migrations applied: the fake db starts with zero tables — the command
  // must create them itself and answer instead of «خطای موقت».
  const { env, calls } = makeEnv();
  await worker.fetch(post('/webhook', textUpdate('واچ‌لیست')), env);
  const texts = sentTexts(calls);
  assert.equal(texts.length, 1);
  assert.ok(!texts[0].includes('خطای موقت'), 'must not hit the generic error');
  assert.ok(texts[0].includes('واچ‌لیست'), 'watch summary rendered');
  const ddl = env.DB.__state.ddl;
  assert.ok(ddl.some((q) => q.includes('watchlist')), 'watchlist table created on demand');
});

test('/قیمت lists all symbols with source lines', async () => {
  const { env, calls } = makeEnv();
  await worker.fetch(post('/webhook', textUpdate('/قیمت')), env);
  const text = sentTexts(calls)[0];
  assert.ok(text.includes('دلار آزاد'));
  assert.ok(text.includes('بیت‌کوین'));
  assert.ok(text.includes('منبع:'));
  assert.ok(text.includes('به‌روزرسانی:'));
});

test('/تحلیل produces a full analysis with footer and fallback text', async () => {
  const { env, calls } = makeEnv();
  await worker.fetch(post('/webhook', textUpdate('/تحلیل دلار')), env);
  const text = sentTexts(calls)[0];
  assert.ok(text.includes('تحلیل دلار آزاد'));
  assert.ok(text.includes('قیمت:'));
  assert.ok(text.includes('سناریو:'));
  assert.ok(text.includes('منبع:'));
  assert.ok(!text.includes('توصیهٔ سرمایه‌گذاری'));
  // No LLM key configured → rule-based fallback line.
  assert.ok(text.includes('روند'));
});

test('unknown symbol and unknown command get polite replies', async () => {
  const { env, calls } = makeEnv();
  await worker.fetch(post('/webhook', textUpdate('/تحلیل چیزناشناخته')), env);
  await worker.fetch(post('/webhook', textUpdate('سلام')), env);
  const texts = sentTexts(calls);
  assert.ok(texts[0].includes('کدام نماد'));
  assert.ok(texts[1].includes('متوجه نشدم'));
});

test('inline button callbacks run the analysis', async () => {
  const { env, calls } = makeEnv();
  const update = {
    update_id: 2,
    callback_query: {
      id: 'cb1',
      from: { id: 100, username: 'tester' },
      message: { chat: { id: 100 }, message_id: 9 },
      data: 'a:BTC',
    },
  };
  await worker.fetch(post('/webhook', update), env);
  assert.ok(calls.some((c) => c.url.includes('answerCallbackQuery')));
  const text = sentTexts(calls)[0];
  assert.ok(text.includes('تحلیل بیت‌کوین'));
});

test('rate limit: 20 requests per hour, then a polite refusal', async () => {
  const { env, calls } = makeEnv();
  for (let i = 0; i < 20; i += 1) {
    await worker.fetch(post('/webhook', textUpdate('/قیمت')), env);
  }
  await worker.fetch(post('/webhook', textUpdate('/قیمت')), env);
  const texts = sentTexts(calls);
  assert.equal(texts.length, 21);
  assert.ok(texts[20].includes('سهمیه'));
  // Other users are unaffected.
  await worker.fetch(post('/webhook', textUpdate('/قیمت', { userId: 200, chatId: 200 })), env);
  assert.ok(sentTexts(calls)[22 - 1].includes('دلار آزاد'));
});

test('/api/overview rejects missing initData and serves valid ones', async () => {
  const { env } = makeEnv();
  const denied = await worker.fetch(get('/api/overview'), env);
  assert.equal(denied.status, 403);

  const initData = await makeInitData(Math.floor(Date.now() / 1000));
  const res = await worker.fetch(get('/api/overview', {
    headers: { 'X-Telegram-Init-Data': initData },
  }), env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.metrics.length, 13);
  assert.equal(body.fear_greed.value, 5);
  assert.ok(body.chart.length > 0);
  const usd = body.metrics.find((c) => c.id === 'USD_IRR_FREE');
  assert.equal(usd.available, true);
  assert.equal(usd.price, 287200);
  assert.ok(body.movers);
});

test('scheduled job persists prices, analyses and meta', async () => {
  const { env } = makeEnv();
  await worker.scheduled({}, env, {});
  const state = env.DB.__state;

  assert.equal(state.prices.length, 15);
  assert.ok(state.prices.some((p) => p.symbol === 'USD_IRR_FREE' && p.value === 287200));
  assert.ok(state.prices.some((p) => p.symbol === 'BTC' && p.value === 44556));
  assert.ok(state.prices.some((p) => p.symbol === 'GOLD_OUNCE_USD' && p.value === 3731.24));

  assert.equal(state.analyses.length, 3);
  for (const row of state.analyses) {
    const json = JSON.parse(row.json);
    assert.ok(['USD_IRR_FREE', 'GOLD_18K_IRR', 'COIN_EMAMI_IRR'].includes(row.symbol));
    assert.ok(json.scenario && json.scenario.scenario);
    assert.ok(typeof json.text === 'string' && json.text.length > 0);
  }
  // Gold analysis carries intrinsic value and bubble (control numbers).
  const gold = JSON.parse(state.analyses.find((a) => a.symbol === 'GOLD_18K_IRR').json);
  assert.ok(Math.abs(gold.intrinsic_toman - 25_800_000) < 100_000);
  assert.ok(Math.abs(gold.bubble_pct - -3.0) < 0.15);

  assert.ok(state.meta.has('last_cron_ok'));
  assert.equal(state.meta.get('last_cron_errors'), '');
});

test('scheduled job survives a failing source', async () => {
  const { env } = makeEnv({
    routes: {
      'query1.finance.yahoo.com': () => { throw new Error('boom'); },
    },
  });
  await worker.scheduled({}, env, {});
  const state = env.DB.__state;
  // Every metric still recorded: the ounce falls back to tgju (ons row).
  assert.equal(state.prices.length, 15);
  assert.ok(state.prices.some((p) => p.symbol === 'GOLD_OUNCE_USD' && p.value === 3661.43));
  // Gold analysis produced with intrinsic value from the fallback ounce.
  const gold = JSON.parse(state.analyses.find((a) => a.symbol === 'GOLD_18K_IRR').json);
  assert.ok(Number.isFinite(gold.intrinsic_toman));
  assert.ok(Number.isFinite(gold.bubble_pct));
});

test('webhook with a failing Telegram API still returns 200', async () => {
  const { env } = makeEnv({
    routes: {
      'api.telegram.org': () => { throw new Error('telegram down'); },
    },
  });
  const res = await worker.fetch(post('/webhook', textUpdate('/start')), env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
});

test('ADMIN_IDS allowlist locks the bot and the Mini App', async () => {
  const { env, calls } = makeEnv({ env: { ADMIN_IDS: '100', BOT_MODE: 'private' } });

  // Unknown user gets the private message including their own id.
  await worker.fetch(post('/webhook', textUpdate('/قیمت', { userId: 999, chatId: 999 })), env);
  const texts = sentTexts(calls);
  assert.equal(texts.length, 1);
  assert.ok(texts[0].includes('خصوصی'));
  assert.ok(texts[0].includes('شناسهٔ تلگرام شما: 999'));

  // Allowed user works normally.
  await worker.fetch(post('/webhook', textUpdate('/قیمت', { userId: 100, chatId: 100 })), env);
  assert.ok(sentTexts(calls)[1].includes('دلار آزاد'));

  // Mini App: valid initData but user 777 is not on the list → 403.
  const initData = await makeInitData(Math.floor(Date.now() / 1000));
  const res = await worker.fetch(get('/api/overview', {
    headers: { 'X-Telegram-Init-Data': initData },
  }), env);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'FORBIDDEN');
});

test('admin panel API: private mode and allowlist management', async () => {
  const { env, calls } = makeEnv();
  env.DB.__state.meta.set('ADMIN_IDS', '777');
  const now = Math.floor(Date.now() / 1000);
  const initData777 = await makeInitData(now, 777);
  const initData999 = await makeInitData(now, 999);
  const adminReq = (initData, body) => new Request('https://bot.example/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData },
    body: JSON.stringify(body),
  });

  // Overview: admin sees the panel config, others do not.
  const ov = await (await worker.fetch(get('/api/overview', {
    headers: { 'X-Telegram-Init-Data': initData777 },
  }), env)).json();
  assert.equal(ov.is_admin, true);
  assert.equal(ov.admin.mode, 'public');

  const ov999 = await (await worker.fetch(get('/api/overview', {
    headers: { 'X-Telegram-Init-Data': initData999 },
  }), env)).json();
  assert.equal(ov999.is_admin, false);
  assert.equal(ov999.admin, undefined);

  // Non-admin cannot change settings.
  const denied = await worker.fetch(adminReq(initData999, { action: 'set_mode', value: 'private' }), env);
  assert.equal(denied.status, 403);

  // Admin flips to private.
  const set = await (await worker.fetch(adminReq(initData777, { action: 'set_mode', value: 'private' }), env)).json();
  assert.equal(set.ok, true);
  assert.equal(set.admin.mode, 'private');

  // Public access is now cut: unknown user blocked in bot and Mini App.
  await worker.fetch(post('/webhook', textUpdate('/قیمت', { userId: 999, chatId: 999 })), env);
  assert.ok(sentTexts(calls)[0].includes('خصوصی'));
  const res999 = await worker.fetch(get('/api/overview', {
    headers: { 'X-Telegram-Init-Data': initData999 },
  }), env);
  assert.equal(res999.status, 403);

  // Admin adds the user → access restored.
  await worker.fetch(adminReq(initData777, { action: 'add_user', value: '999' }), env);
  await worker.fetch(post('/webhook', textUpdate('/قیمت', { userId: 999, chatId: 999 })), env);
  assert.ok(sentTexts(calls)[1].includes('دلار آزاد'));

  // Remove again and validate inputs.
  const rm = await (await worker.fetch(adminReq(initData777, { action: 'remove_user', value: '999' }), env)).json();
  assert.equal(rm.admin.allowed_ids, '');
  const badAction = await worker.fetch(adminReq(initData777, { action: 'hack' }), env);
  assert.equal(badAction.status, 400);
  const badValue = await worker.fetch(adminReq(initData777, { action: 'add_user', value: 'abc' }), env);
  assert.equal(badValue.status, 400);
});

test('welcome message shows the user id (for admin setup)', async () => {
  const { env, calls } = makeEnv();
  await worker.fetch(post('/webhook', textUpdate('/start')), env);
  assert.ok(sentTexts(calls)[0].includes('شناسهٔ شما: 100'));
});

test('keyboard button «بازار امروز» answers with an inline web_app button', async () => {
  const { env, calls } = makeEnv({ env: { WEBAPP_URL: 'https://marketbot.example.workers.dev' } });
  await worker.fetch(post('/webhook', textUpdate('بازار امروز')), env);
  const send = calls.find((c) => c.url.includes('sendMessage'));
  assert.ok(JSON.parse(send.body).text.includes('دکمهٔ زیر'));
  const markup = JSON.parse(send.body).reply_markup;
  assert.equal(markup.inline_keyboard[0][0].web_app.url, 'https://marketbot.example.workers.dev');
});

test('secrets fall back to the D1 meta table when env is empty', async () => {
  const { env, calls } = makeEnv({
    env: { BOT_TOKEN: '', BOT_SECRET: '' },
    routes: {
      'api.telegram.org': (url) => (url.includes('getMe')
        ? { ok: true, result: { username: 'bazar_negar_bot' } }
        : { ok: true, result: { message_id: 1 } }),
    },
  });
  env.DB.__state.meta.set('BOT_TOKEN', '999:METATOKEN');
  env.DB.__state.meta.set('BOT_SECRET', 'MSEC');

  // Meta secret is now enforced: garbage header rejected.
  const bad = await worker.fetch(post('/webhook', textUpdate('/قیمت'), 'GARBAGE'), env);
  assert.equal(bad.status, 401);

  // Correct meta secret works and replies go out via the meta token.
  const ok = await worker.fetch(post('/webhook', textUpdate('/قیمت'), 'MSEC'), env);
  assert.equal(ok.status, 200);
  const send = calls.find((c) => c.url.includes('sendMessage'));
  assert.ok(send.url.includes('bot999:METATOKEN'));
  assert.ok(sentTexts(calls)[0].includes('دلار آزاد'));

  // Diagnostics gate also reads the meta secret.
  const d = await (await worker.fetch(get('/health?diag=MSEC'), env)).json();
  assert.equal(d.telegram_token_ok, true);
});
