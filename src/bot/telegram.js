/**
 * Minimal Telegram Bot API client (webhook mode, no libraries).
 * All calls return {ok, result, error} and never throw.
 */

import { USER_AGENT } from '../sources/common.js';

export const API_TIMEOUT_MS = 10000;

export function telegramUrl(token, method) {
  return `https://api.telegram.org/bot${token}/${method}`;
}

/** POST JSON to a Bot API method. */
export async function apiCall(token, method, params = {}, { fetchImpl } = {}) {
  if (!token) return { ok: false, result: null, error: 'NO_BOT_TOKEN' };
  const doFetch = fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(telegramUrl(token, method), {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    const text = await res.text();
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    if (!res.ok || !payload || payload.ok !== true) {
      const desc = payload && payload.description ? payload.description : `HTTP ${res.status}`;
      return { ok: false, result: payload, error: desc };
    }
    return { ok: true, result: payload.result, error: null };
  } catch (err) {
    return { ok: false, result: null, error: String(err && err.message ? err.message : err) };
  }
}

/** Send a plain-text message (no parse_mode → no escaping issues). */
export async function sendMessage(token, chatId, text, { replyMarkup, parseMode, fetchImpl } = {}) {
  const params = { chat_id: chatId, text };
  if (replyMarkup) params.reply_markup = replyMarkup;
  if (parseMode) params.parse_mode = parseMode;
  return apiCall(token, 'sendMessage', params, { fetchImpl });
}

/** Answer a callback query (stops the client loading spinner). */
export async function answerCallbackQuery(token, callbackQueryId, text, { fetchImpl } = {}) {
  const params = { callback_query_id: callbackQueryId };
  if (text) params.text = text;
  return apiCall(token, 'answerCallbackQuery', params, { fetchImpl });
}

/** Edit an existing message text (used for callback updates). */
export async function editMessageText(token, chatId, messageId, text, { replyMarkup, fetchImpl } = {}) {
  const params = { chat_id: chatId, message_id: messageId, text };
  if (replyMarkup) params.reply_markup = replyMarkup;
  return apiCall(token, 'editMessageText', params, { fetchImpl });
}
