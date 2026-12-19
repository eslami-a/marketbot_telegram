/**
 * Bot command dispatch: parse updates, enforce rate limits, answer with
 * Persian messages. No user data is ever logged.
 */

import * as db from '../db.js';
import { collectMarketData, analyzeSymbol, marketMetrics } from '../market.js';
import * as ud from '../userdata.js';
import { getAnalysisText } from '../llm.js';
import { resolveSymbol, symbolLabel } from '../symbols.js';
import { sanitizeText, isUserInList } from '../security.js';
import * as t from './telegram.js';
import * as f from './format.js';

/**
 * Parse "/cmd @bot arg…" into {cmd, arg} with canonical cmd names:
 * start | help | about | price | source | analysis | null
 */
export function parseCommand(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Slash is optional: button taps arrive as plain Persian labels.
  const body = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
  const parts = body.split(/\s+/);
  const head = parts[0].replace(/@[^@]+$/, '').toLowerCase();
  const arg = parts.slice(1).join(' ').trim();

  const aliases = {
    start: 'start', شروع: 'start',
    help: 'help', راهنما: 'help', کمک: 'help',
    price: 'price', قیمت: 'price', 'قیمت‌ها': 'price', قیمتها: 'price',
    source: 'source', منبع: 'source', منابع: 'source',
    about: 'about', درباره: 'about',
    analysis: 'analysis', تحلیل: 'analysis', tahlil: 'analysis',
    admin: 'admin', مدیریت: 'admin',
    webapp: 'webapp', بازار: 'webapp', 'مینی‌اپ': 'webapp', مینیاپ: 'webapp',
    alerts: 'alerts', هشدار: 'alerts', هشدارها: 'alerts',
    watch: 'watch', واچ‌لیست: 'watch',
    portfolio: 'portfolio', پرتفوی: 'portfolio',
    report: 'report', گزارش: 'report',
  };
  const cmd = aliases[head] || null;
  return cmd ? { cmd, arg } : null;
}

/** Short display time from an ISO string or ms timestamp. */
function shortWhen(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
  const shifted = new Date(date.getTime() + 3.5 * 3600 * 1000);
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
}

/** Rows for the /قیمت message (every number carries source + time). */
export function priceRows(market) {
  const updated = shortWhen(market.popularUpdatedAt) || shortWhen(market.ts);
  return marketMetrics(market).map((m) => ({
    symbol: m.id,
    value: m.price,
    unit: m.unit,
    source: m.source,
    updated,
    change: m.change_pct,
    available: m.available,
  }));
}

/** Status rows for the /منبع message. */
export function sourceStatuses(market) {
  const s = market.sources || {};
  const via = market.via || {};
  const okOf = (...keys) => keys.some((k) => s[k] && s[k].ok);
  return [
    {
      title: 'دلار (فید ایران ← tgju)',
      ok: okOf('popular', 'tgju'),
      updated: shortWhen(s.popular && s.popular.updatedAt),
      via: via.usd,
    },
    {
      title: 'طلا و سکه (فید ایران ← tgju)',
      ok: okOf('popular', 'tgju'),
      updated: shortWhen(s.popular && s.popular.updatedAt),
      via: via.gold18,
    },
    {
      title: 'بیت‌کوین (CoinGecko ← Binance ← یاهو)',
      ok: okOf('coingecko', 'binance', 'yahooBtc'),
      updated: shortWhen(market.ts),
      via: via.btc,
    },
    {
      title: 'دامیننس (CoinGecko ← CoinPaprika)',
      ok: okOf('coingeckoGlobal', 'coinpaprika'),
      updated: shortWhen(market.ts),
      via: via.dominance,
    },
    { title: 'شاخص ترس و طمع (alternative.me)', ok: !!(s.fng && s.fng.ok), updated: shortWhen(market.ts) },
    {
      title: 'اونس (یاهو ← Stooq ← PAXG)',
      ok: okOf('yahoo', 'stooq', 'paxg'),
      updated: shortWhen(market.ts),
      via: via.ounce,
    },
    {
      title: 'تاریخچهٔ دلار',
      ok: !!(s.history_usd && s.history_usd.ok),
      updated: shortWhen(s.history_usd && s.history_usd.updatedAt),
    },
  ];
}

/** Rate limit with graceful degradation if D1 is unavailable. */
async function rateLimit(env, userId, username, nowSec) {
  try {
    return await db.checkAndUpdateRateLimit(env.DB, userId, username, nowSec);
  } catch {
    return { allowed: true, count: 0, retryAfterSec: 0, degraded: true };
  }
}

/**
 * Access rule: admins always pass; BOT_MODE=private lets only admins and
 * ALLOWED_IDS through; default (public) lets everyone through.
 */
export async function accessBlocked(env, userId) {
  const admins = await db.getSecret(env, 'ADMIN_IDS');
  if (isUserInList(userId, admins)) return false;
  const mode = (await db.getSecret(env, 'BOT_MODE')) || 'public';
  if (mode !== 'private') return false;
  return !isUserInList(userId, await db.getSecret(env, 'ALLOWED_IDS'));
}

/** Full /تحلیل pipeline for one symbol. */
async function runAnalysis(env, symbolId, { fetchImpl }) {
  const market = await collectMarketData(env, { fetchImpl });
  const analysis = analyzeSymbol(market, symbolId);
  const textLayer = await getAnalysisText(env, symbolId, analysis.facts, { fetchImpl });
  return f.analysisMessage({ ...analysis, text: textLayer.text });
}

/**
 * Dispatch one Telegram update (message or callback query).
 * @returns {Promise<{handled:string, ok:boolean, symbol?:string, via?:string}>}
 */
export async function dispatch(env, update, options = {}) {
  const fetchImpl = options.fetchImpl || env.FETCH || globalThis.fetch;
  const token = await db.getSecret(env, 'BOT_TOKEN');
  const webappUrl = await db.getSecret(env, 'WEBAPP_URL');
  const nowSec = options.nowSec || Math.floor(Date.now() / 1000);

  // ----- callback query (inline buttons) -----
  if (update && update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message && cq.message.chat ? cq.message.chat.id : (cq.from ? cq.from.id : null);
    const userId = cq.from ? cq.from.id : chatId;
    const username = cq.from && cq.from.username ? cq.from.username : '';
    const data = sanitizeText(cq.data, 64);
    const send = (text, markup) => t.sendMessage(token, chatId, text, { replyMarkup: markup, fetchImpl });

    if (data.startsWith('a:') && chatId !== null) {
      const symbolId = data.slice(2);
      if (await accessBlocked(env, userId)) {
        await t.answerCallbackQuery(token, cq.id, 'دسترسی مجاز نیست', { fetchImpl });
        await send(f.deniedMessage(userId));
        return { handled: 'denied', ok: true };
      }
      const limit = await rateLimit(env, userId, username, nowSec);
      await t.answerCallbackQuery(token, cq.id, limit.allowed ? 'در حال آماده‌سازی…' : 'سهمیه تمام شد', { fetchImpl });
      if (!limit.allowed) {
        await send(f.rateLimitMessage(limit.retryAfterSec));
        return { handled: 'ratelimit', ok: true };
      }
      try {
        const text = await runAnalysis(env, symbolId, { fetchImpl });
        await send(text, f.quickKeyboard(webappUrl));
        return { handled: 'analysis', ok: true, symbol: symbolId };
      } catch (err) {
        console.error('analysis dispatch error', err);
        await send(f.genericErrorMessage());
        return { handled: 'analysis', ok: false, symbol: symbolId };
      }
    }
    await t.answerCallbackQuery(token, cq.id, '', { fetchImpl });
    return { handled: 'callback', ok: true };
  }

  // ----- text message -----
  const message = update && update.message;
  if (!message || typeof message.text !== 'string') return { handled: 'none', ok: true };

  const chatId = message.chat ? message.chat.id : null;
  const userId = message.from ? message.from.id : chatId;
  const username = message.from && message.from.username ? message.from.username : '';
  const text = sanitizeText(message.text, 200);
  const send = (msg, markup) => t.sendMessage(token, chatId, msg, { replyMarkup: markup, fetchImpl });

  const parsed = parseCommand(text);
  if (await accessBlocked(env, userId)) {
    await send(f.deniedMessage(userId));
    return { handled: 'denied', ok: true };
  }
  const limit = await rateLimit(env, userId, username, nowSec);
  if (!limit.allowed) {
    await send(f.rateLimitMessage(limit.retryAfterSec));
    return { handled: 'ratelimit', ok: true };
  }

  if (!parsed) {
    await send(f.hintMessage(), f.mainKeyboard(isUserInList(userId, await db.getSecret(env, 'ADMIN_IDS'))));
    return { handled: 'unknown', ok: true };
  }

  try {
    await ud.ensureUserSchema(env.DB);
    switch (parsed.cmd) {
      case 'start': {
        const isAdmin = isUserInList(userId, await db.getSecret(env, 'ADMIN_IDS'));
        await send(f.welcomeMessage(userId), f.mainKeyboard(isAdmin));
        return { handled: 'start', ok: true };
      }

      case 'help':
        await send(f.helpMessage(), f.mainKeyboard(isUserInList(userId, await db.getSecret(env, 'ADMIN_IDS'))));
        return { handled: 'help', ok: true };

      case 'about':
        await send(f.aboutMessage());
        return { handled: 'about', ok: true };

      case 'admin': {
        const admins = await db.getSecret(env, 'ADMIN_IDS');
        if (!isUserInList(userId, admins)) {
          await send('این بخش فقط برای مدیر ربات است.');
          return { handled: 'admin-denied', ok: true };
        }
        const mode = (await db.getSecret(env, 'BOT_MODE')) || 'public';
        const allowed = await db.getSecret(env, 'ALLOWED_IDS');
        await send(f.adminMessage(mode, allowed));
        return { handled: 'admin', ok: true };
      }

      case 'webapp': {
        if (!webappUrl) {
          await send('مینی‌اپ هنوز تنظیم نشده است.');
          return { handled: 'webapp-unset', ok: true };
        }
        await send(f.webappOpenMessage(), f.webappButton(webappUrl));
        return { handled: 'webapp', ok: true };
      }

      case 'alerts': {
        const rows = await ud.listAlerts(env.DB, userId);
        const active = rows.filter((r) => Number(r.active) === 1);
        await send(f.alertsSummaryMessage(active.length, rows.length),
          webappUrl ? f.webappButton(webappUrl) : undefined);
        return { handled: 'alerts', ok: true };
      }

      case 'watch': {
        const rows = await ud.listWatch(env.DB, userId);
        await send(f.watchSummaryMessage(rows.map((r) => r.symbol)),
          webappUrl ? f.webappButton(webappUrl) : undefined);
        return { handled: 'watch', ok: true };
      }

      case 'portfolio': {
        const items = await ud.listPortfolio(env.DB, userId);
        let total = null;
        if (items.length) {
          const market = await collectMarketData(env, { fetchImpl });
          total = 0;
          for (const it of items) {
            const a = analyzeSymbol(market, it.symbol);
            if (!a.available) continue;
            const fx = a.unit === 'usd' ? (market.usdToman || 0) : 1;
            total += Number(it.amount) * a.price * fx;
          }
        }
        await send(f.portfolioSummaryMessage(items.length, total),
          webappUrl ? f.webappButton(webappUrl) : undefined);
        return { handled: 'portfolio', ok: true };
      }

      case 'report': {
        const settings = await ud.getSettings(env.DB, userId);
        await send(f.reportSummaryMessage(settings),
          webappUrl ? f.webappButton(webappUrl) : undefined);
        return { handled: 'report', ok: true };
      }

      case 'price': {
        const market = await collectMarketData(env, { fetchImpl });
        await send(f.priceListMessage(priceRows(market)));
        return { handled: 'price', ok: true };
      }

      case 'source': {
        const market = await collectMarketData(env, { fetchImpl });
        await send(f.sourcesMessage(sourceStatuses(market)));
        return { handled: 'source', ok: true };
      }

      case 'analysis': {
        const symbolId = resolveSymbol(parsed.arg);
        if (!symbolId) {
          await send(f.askSymbolMessage(), f.quickKeyboard(webappUrl));
          return { handled: 'analysis-badarg', ok: true };
        }
        const textOut = await runAnalysis(env, symbolId, { fetchImpl });
        await send(textOut, f.quickKeyboard(webappUrl));
        return { handled: 'analysis', ok: true, symbol: symbolId };
      }

      default:
        await send(f.helpMessage());
        return { handled: 'help', ok: true };
    }
  } catch (err) {
    console.error('dispatch error', err);
    await send(f.genericErrorMessage());
    return { handled: parsed.cmd, ok: false };
  }
}
