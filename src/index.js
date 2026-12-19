/**
 * Worker entry point: HTTP router (webhook, Mini App, API, health) and the
 * scheduled job. ES Modules, no framework, no build step.
 */

import { handleScheduled } from './cron.js';
import { dispatch, accessBlocked } from './bot/commands.js';
import { checkWebhookSecret, validateInitData, isUserInList, parseAllowedIds, timingSafeEqualHex } from './security.js';
import { getSecret, setMeta } from './db.js';
import { buildOverview } from './overview.js';
import { MINI_APP_HTML } from './miniapp.js';
import { SYMBOLS } from './symbols.js';
import { buildCandles, smaSeries, rsiSeries, TIMEFRAMES } from './calc/candles.js';
import * as ud from './userdata.js';

const MAX_WEBHOOK_BODY = 65536;

import { BUILD } from './build.js';

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function htmlPage(body) {
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

/**
 * GET /health?diag=<BOT_SECRET> — extended diagnostics (token/webhook/D1/KV state).
 * Only answers when the diag query matches BOT_SECRET; never returns secret values.
 */
async function runDiagnostics(env) {
  const fetchImpl = env.FETCH || globalThis.fetch;
  const token = await getSecret(env, 'BOT_TOKEN');
  const out = { time: new Date().toISOString() };

  // Validates the stored bot token against Telegram.
  try {
    const r = await fetchImpl(`https://api.telegram.org/bot${token}/getMe`, {
      headers: { 'User-Agent': 'marketbot/1.0' },
    });
    const j = await r.json();
    out.telegram_token_ok = !!(j.ok && j.result && j.result.username);
    out.bot_username = (j.ok && j.result && j.result.username) || null;
  } catch {
    out.telegram_token_ok = false;
    out.bot_username = null;
  }

  // What Telegram sees: webhook url and the last delivery error (401 = secret mismatch).
  try {
    const r = await fetchImpl(`https://api.telegram.org/bot${token}/getWebhookInfo`, {
      headers: { 'User-Agent': 'marketbot/1.0' },
    });
    const j = await r.json();
    const w = (j.ok && j.result) || {};
    out.webhook_url = w.url || null;
    out.webhook_pending = typeof w.pending_update_count === 'number' ? w.pending_update_count : null;
    out.webhook_last_error = w.last_error_message || null;
    out.webhook_last_error_date = w.last_error_date || null;
  } catch {
    out.webhook_url = null;
    out.webhook_last_error = 'getWebhookInfo failed';
  }

  try {
    await env.DB.prepare('SELECT COUNT(*) AS c FROM users').first();
    out.d1_ok = true;
    out.d1_error = null;
  } catch (e) {
    out.d1_ok = false;
    out.d1_error = String((e && e.message) || e).slice(0, 160);
  }

  try {
    await env.CACHE.put('diag', '1', { expirationTtl: 60 });
    out.kv_ok = true;
  } catch {
    out.kv_ok = false;
  }

  out.admin_ids = (await getSecret(env, 'ADMIN_IDS')) || '';
  out.build = BUILD;
  return out;
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'GET' && (path === '/' || path === '/index.html')) {
    return htmlPage(MINI_APP_HTML);
  }

  if (request.method === 'GET' && path === '/health') {
    const diag = url.searchParams.get('diag');
    if (diag && timingSafeEqualHex(diag, await getSecret(env, 'BOT_SECRET'))) {
      return json(await runDiagnostics(env));
    }
    return json({ ok: true, time: new Date().toISOString() });
  }

  if (request.method === 'GET' && path === '/api/overview') {
    const initData = request.headers.get('X-Telegram-Init-Data')
      || url.searchParams.get('initData')
      || '';
    const check = await validateInitData(initData, await getSecret(env, 'BOT_TOKEN'));
    if (!check.valid) {
      return json({ error: 'BAD_INITDATA', reason: check.reason }, 403);
    }
    const userId = check.user ? check.user.id : null;
    if (await accessBlocked(env, userId)) {
      return json({ error: 'FORBIDDEN' }, 403);
    }
    const data = await buildOverview(env, {}, userId);
    const admins = await getSecret(env, 'ADMIN_IDS');
    data.is_admin = isUserInList(userId, admins);
    if (data.is_admin) {
      data.admin = {
        mode: (await getSecret(env, 'BOT_MODE')) || 'public',
        allowed_ids: await getSecret(env, 'ALLOWED_IDS'),
        admin_ids: admins,
      };
    }
    return json(data);
  }

  if (request.method === 'POST' && path === '/api/user') {
    const initData = request.headers.get('X-Telegram-Init-Data')
      || url.searchParams.get('initData')
      || '';
    const check = await validateInitData(initData, await getSecret(env, 'BOT_TOKEN'));
    if (!check.valid) {
      return json({ error: 'BAD_INITDATA', reason: check.reason }, 403);
    }
    const userId = check.user ? check.user.id : null;
    if (userId === null || await accessBlocked(env, userId)) {
      return json({ error: 'FORBIDDEN' }, 403);
    }

    let body = null;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return json({ error: 'BAD_JSON' }, 400);
    }
    const type = body && body.type;
    const action = body && body.action;
    const now = Date.now();

    try {
      await ud.ensureUserSchema(env.DB);
      if (type === 'watch') {
        const symbol = String(body.symbol || '');
        if (!SYMBOLS[symbol]) return json({ error: 'BAD_VALUE' }, 400);
        if (action === 'add') await ud.addWatch(env.DB, userId, symbol, now);
        else if (action === 'remove') await ud.removeWatch(env.DB, userId, symbol);
        else return json({ error: 'BAD_ACTION' }, 400);
      } else if (type === 'alert') {
        if (action === 'add') {
          const symbol = String(body.symbol || '');
          const direction = body.direction;
          const target = Number(body.target_price);
          if (!SYMBOLS[symbol] || (direction !== 'above' && direction !== 'below')
            || !Number.isFinite(target) || target <= 0 || target > 1e15) {
            return json({ error: 'BAD_VALUE' }, 400);
          }
          await ud.addAlert(env.DB, { userId, symbol, direction, targetPrice: target, now });
        } else if (action === 'remove') {
          await ud.removeAlert(env.DB, userId, body.id);
        } else return json({ error: 'BAD_ACTION' }, 400);
      } else if (type === 'portfolio') {
        if (action === 'add') {
          const symbol = String(body.symbol || '');
          const amount = Number(body.amount);
          const avg = Number(body.avg_buy_price);
          if (!SYMBOLS[symbol] || !Number.isFinite(amount) || amount <= 0
            || !Number.isFinite(avg) || avg <= 0) {
            return json({ error: 'BAD_VALUE' }, 400);
          }
          await ud.addPortfolioItem(env.DB, {
            userId, symbol, amount, avgBuyPrice: avg, now,
          });
        } else if (action === 'remove') {
          await ud.removePortfolioItem(env.DB, userId, body.id);
        } else return json({ error: 'BAD_ACTION' }, 400);
      } else if (type === 'settings') {
        await ud.updateSettings(env.DB, userId, body);
      } else {
        return json({ error: 'BAD_TYPE' }, 400);
      }
    } catch (err) {
      console.error('api/user error', err);
      return json({ error: 'DB_ERROR' }, 500);
    }

    const [watch, alerts, portfolio, settings] = await Promise.all([
      ud.listWatch(env.DB, userId),
      ud.listAlerts(env.DB, userId),
      ud.listPortfolio(env.DB, userId),
      ud.getSettings(env.DB, userId),
    ]);
    return json({ ok: true, user: { watch, alerts, portfolio, settings } });
  }

  // Phase 3: candle history for the trader chart (real OHLC from our samples).
  if (request.method === 'GET' && path === '/api/history') {
    const initData = request.headers.get('X-Telegram-Init-Data')
      || url.searchParams.get('initData')
      || '';
    const check = await validateInitData(initData, await getSecret(env, 'BOT_TOKEN'));
    if (!check.valid) {
      return json({ error: 'BAD_INITDATA', reason: check.reason }, 403);
    }
    const symbol = url.searchParams.get('symbol') || '';
    const tf = url.searchParams.get('tf') || '1h';
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 300, 10), 1000);
    if (!SYMBOLS[symbol] || !TIMEFRAMES[tf]) {
      return json({ error: 'BAD_VALUE' }, 400);
    }
    try {
      const rows = await env.DB
        .prepare('SELECT symbol, source, value, ts FROM prices WHERE symbol = ?1 ORDER BY ts DESC LIMIT ?2')
        .bind(symbol, Math.min(limit * 8, 8000))
        .all();
      const samples = (rows.results || []).map((r) => ({ ts: r.ts, value: r.value }));
      const candles = buildCandles(samples, TIMEFRAMES[tf], limit);
      return json({
        ok: true,
        symbol,
        tf,
        candles,
        sma20: smaSeries(candles, 20),
        sma50: smaSeries(candles, 50),
        rsi: rsiSeries(candles, 14),
      });
    } catch (err) {
      console.error('api/history error', err);
      return json({ error: 'DB_ERROR' }, 500);
    }
  }

  if (request.method === 'POST' && path === '/api/admin') {
    const initData = request.headers.get('X-Telegram-Init-Data')
      || url.searchParams.get('initData')
      || '';
    const check = await validateInitData(initData, await getSecret(env, 'BOT_TOKEN'));
    if (!check.valid) {
      return json({ error: 'BAD_INITDATA', reason: check.reason }, 403);
    }
    const userId = check.user ? check.user.id : null;
    const admins = await getSecret(env, 'ADMIN_IDS');
    if (!isUserInList(userId, admins)) {
      return json({ error: 'FORBIDDEN' }, 403);
    }

    let body = null;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return json({ error: 'BAD_JSON' }, 400);
    }
    const action = body && body.action;
    const value = body && body.value !== undefined ? String(body.value).trim() : '';

    if (action === 'set_mode') {
      if (value !== 'public' && value !== 'private') {
        return json({ error: 'BAD_VALUE' }, 400);
      }
      await setMeta(env.DB, 'BOT_MODE', value);
    } else if (action === 'add_user' || action === 'remove_user') {
      if (!/^\d{1,15}$/.test(value)) {
        return json({ error: 'BAD_VALUE' }, 400);
      }
      const list = parseAllowedIds(await getSecret(env, 'ALLOWED_IDS'));
      const idNum = Number(value);
      const next = action === 'add_user'
        ? Array.from(new Set([...list, idNum]))
        : list.filter((x) => x !== idNum);
      await setMeta(env.DB, 'ALLOWED_IDS', next.join(','));
    } else {
      return json({ error: 'BAD_ACTION' }, 400);
    }

    return json({
      ok: true,
      admin: {
        mode: (await getSecret(env, 'BOT_MODE')) || 'public',
        allowed_ids: await getSecret(env, 'ALLOWED_IDS'),
        admin_ids: admins,
      },
    });
  }

  if (request.method === 'POST' && path === '/webhook') {
    const secretHeader = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
    if (!checkWebhookSecret(secretHeader, await getSecret(env, 'BOT_SECRET'))) {
      return json({ error: 'BAD_SECRET' }, 401);
    }
    const body = await request.text();
    if (body.length > MAX_WEBHOOK_BODY) {
      return json({ error: 'TOO_LARGE' }, 413);
    }
    let update = null;
    try {
      update = JSON.parse(body);
    } catch {
      return json({ error: 'BAD_JSON' }, 400);
    }
    // Process inline (typical round trip is a few seconds, well inside
    // Telegram's webhook timeout) so failures are visible to the caller.
    await dispatch(env, update);
    return json({ ok: true });
  }

  return json({ error: 'NOT_FOUND' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env);
    } catch (err) {
      // Log only the error message — never user data.
      console.log('route error:', err && err.message ? err.message : String(err));
      return json({ error: 'INTERNAL' }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    try {
      await handleScheduled(env);
    } catch (err) {
      console.log('scheduled error:', err && err.message ? err.message : String(err));
    }
  },
};
