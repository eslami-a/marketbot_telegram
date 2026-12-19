/**
 * Persian (RTL) message templates — plain, professional tone (no emojis).
 * All numbers are rendered as Latin digits with thousands separators.
 */

import { tehranTime, formatJalali } from '../jalali.js';
import { symbolLabel } from '../symbols.js';

export const UNAVAILABLE = 'موقتاً در دسترس نیست';

/** 2872000 → "2,872,000"; non-finite → "—". */
export function groupDigits(value) {
  if (!Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('en-US');
}

/** Price text by unit: toman / usd / index / percent (Latin digits). */
export function formatPrice(value, unit) {
  if (!Number.isFinite(value)) return UNAVAILABLE;
  if (unit === 'toman') return `${groupDigits(value)} تومان`;
  if (unit === 'usd') return `${groupDigits(value)} دلار`;
  if (unit === 'percent') return `${value.toFixed(1)}%`;
  return value.toFixed(1);
}

/** "-3.0%" / "+2.0%" */
export function formatPct(value) {
  if (!Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}

/** Standard footer line. */
export function footer(sourceText, updatedAtText) {
  return `منبع: ${sourceText || UNAVAILABLE} | به‌روزرسانی: ${updatedAtText || '—'} تهران`;
}

/** Combine source names + a timestamp into the footer. */
export function footerFrom(sources, tsMs) {
  const names = sources.filter(Boolean).join(' + ');
  const time = tsMs ? `${tehranTime(new Date(tsMs))} (${formatJalali(new Date(tsMs))})` : '';
  return footer(names, time);
}

export function welcomeMessage(userId) {
  return [
    'ربات تحلیل بازار',
    '',
    'قیمت لحظه‌ای ایران و جهان، ارزش ذاتی و حباب طلا و سکه، روند و سناریو.',
    '',
    'از دکمه‌های پایین صفحه استفاده کنید:',
    'قیمت‌ها — قیمت همه نمادها',
    'تحلیل — تحلیل یک نماد (مثلاً دلار)',
    'منابع — منبع و زمان داده‌ها',
    'درباره — درباره ربات و سلب مسئولیت',
    '',
    'نوشتن مستقیم هم کار می‌کند؛ مثلاً: تحلیل دلار',
    '',
    `شناسهٔ شما: ${userId}`,
  ].join('\n');
}

/** Reply keyboard — the main way to use the bot (no typed commands). */
export function mainKeyboard(isAdmin) {
  const rows = [
    [{ text: 'قیمت‌ها' }, { text: 'تحلیل' }],
    [{ text: 'هشدارها' }, { text: 'واچ‌لیست' }],
    [{ text: 'پرتفوی من' }, { text: 'گزارش روزانه' }],
    [{ text: 'منابع' }, { text: 'راهنما' }],
    [{ text: 'بازار امروز' }],
  ];
  if (isAdmin) rows.push([{ text: 'مدیریت' }]);
  return { keyboard: rows, resize_keyboard: true };
}

/**
 * Proven-safe way to open the Mini App: an inline web_app button.
 * (Keyboard-button web_app links lose initData on some Telegram clients.)
 */
export function webappButton(webappUrl) {
  return {
    inline_keyboard: [[{ text: 'باز کردن بازار امروز', web_app: { url: webappUrl } }]],
  };
}

export function webappOpenMessage() {
  return 'برای باز کردن «بازار امروز»، دکمهٔ زیر را بزنید:';
}

/** Shown with the inline symbol keyboard when «تحلیل» has no symbol. */
export function askSymbolMessage() {
  return 'کدام نماد را تحلیل کنم؟';
}

/** Reply to unrecognized free text. */
export function hintMessage() {
  return 'پیام شما را متوجه نشدم. از دکمه‌های پایین استفاده کنید یا مثلاً بنویسید: تحلیل دلار';
}

/** Shown to users who are not on the ADMIN_IDS allowlist. */
export function deniedMessage(userId) {
  return [
    'این ربات خصوصی است و فقط برای کاربران مجاز فعال است.',
    `شناسهٔ تلگرام شما: ${userId}`,
    'برای دسترسی، این شناسه را به مدیر ربات بدهید.',
  ].join('\n');
}

/** /admin — status line; the actual controls live in the Mini App panel. */
export function adminMessage(mode, allowedRaw) {
  const allowed = String(allowedRaw || '')
    .split(/[\s,;]+/)
    .filter(Boolean);
  return [
    'پنل مدیریت',
    '',
    `حالت ربات: ${mode === 'private' ? 'خصوصی (فقط کاربران مجاز)' : 'عمومی (همه می‌توانند استفاده کنند)'}`,
    `کاربران مجاز: ${allowed.length ? allowed.join('، ') : '—'}`,
    '',
    'تنظیمات (قفل/باز کردن و مدیریت کاربران) در وب‌اپ است:',
    'دکمهٔ منوی ربات را باز کنید تا «پنل مدیریت» را ببینید.',
  ].join('\n');
}

/** Inline keyboard: quick symbol buttons (callback_data = a:<symbol>). */
export function quickKeyboard(webappUrl) {
  const rows = [
    [
      { text: 'دلار آزاد', callback_data: 'a:USD_IRR_FREE' },
      { text: 'طلای 18 عیار', callback_data: 'a:GOLD_18K_IRR' },
    ],
    [
      { text: 'سکه امامی', callback_data: 'a:COIN_EMAMI_IRR' },
      { text: 'بیت‌کوین', callback_data: 'a:BTC' },
    ],
  ];
  if (webappUrl) rows.push([{ text: 'بازار امروز (مینی‌اپ)', web_app: { url: webappUrl } }]);
  return { inline_keyboard: rows };
}

export function helpMessage() {
  return [
    'راهنما',
    '',
    'دکمه‌های پایین صفحه:',
    'قیمت‌ها — قیمت همه نمادها با منبع و زمان',
    'تحلیل — تحلیل روند، حباب و سناریو',
    '   نمادها: دلار، طلای 18، سکه، تتر، بیت‌کوین، اتریوم، اونس، ترس و طمع، دامیننس',
    'منابع — وضعیت منابع داده',
    'درباره — درباره ربات',
    '',
    'نوشتن مستقیم هم کار می‌کند؛ مثلاً: تحلیل دلار',
    'محدودیت: 20 درخواست در ساعت برای هر کاربر.',
  ].join('\n');
}

export function aboutMessage() {
  return [
    'درباره این ربات',
    '',
    'داده‌ها از منابع عمومی و غیررسمی گردآوری می‌شوند.',
    'ارزش ذاتی و حباب با فرمول‌های ساده و تقریبی محاسبه می‌شوند.',
  ].join('\n');
}

export function rateLimitMessage(retryAfterSec) {
  const minutes = Math.max(1, Math.ceil((retryAfterSec || 0) / 60));
  return `سهمیه درخواست شما تکمیل است (20 درخواست در ساعت).\nحدود ${minutes} دقیقه دیگر دوباره تلاش کنید.`;
}

/** /قیمت — all symbols, each with source + time (numbers never lack a source). */
export function priceListMessage(rows) {
  const lines = ['قیمت‌ها', ''];
  for (const row of rows) {
    const value = row.available ? formatPrice(row.value, row.unit) : UNAVAILABLE;
    lines.push(`• ${symbolLabel(row.symbol)}: ${value}`);
    if (Number.isFinite(row.change)) lines.push(`  تغییر روزانه: ${formatPct(row.change)}`);
    if (row.note) lines.push(`  ${row.note}`);
    lines.push(`  منبع: ${row.source || UNAVAILABLE} | به‌روزرسانی: ${row.updated || '—'}`);
  }
  return lines.join('\n');
}

/** /تحلیل — full analysis card. */
export function analysisMessage(analysis) {
  const lines = [`تحلیل ${symbolLabel(analysis.symbol)}`, ''];

  if (!analysis.available) {
    lines.push(`قیمت: ${UNAVAILABLE}`);
    lines.push('');
    lines.push(footerFrom(analysis.sources, analysis.ts));
    return lines.join('\n');
  }

  lines.push(`قیمت: ${formatPrice(analysis.price, analysis.unit)}`);
  if (Number.isFinite(analysis.intrinsicToman)) {
    lines.push(`ارزش ذاتی (تقریبی): ${formatPrice(analysis.intrinsicToman, 'toman')}`);
  }
  if (Number.isFinite(analysis.bubblePct)) {
    lines.push(`حباب: ${formatPct(analysis.bubblePct)}`);
  }
  if (Number.isFinite(analysis.changePct)) {
    lines.push(`تغییر روزانه: ${formatPct(analysis.changePct)}`);
  }

  const sc = analysis.scenario || {};
  const trendText = { up: 'صعودی', down: 'نزولی', flat: 'خنثی', unknown: 'نامشخص' }[sc.trend] || 'نامشخص';
  const momentumText = {
    overbought: 'اشباع خرید', oversold: 'اشباع فروش', normal: 'خنثی', unknown: 'نامشخص',
  }[sc.momentum] || 'نامشخص';
  const bubbleText = {
    high: 'حباب بالا', low: 'زیر ارزش ذاتی', normal: 'عادی', unknown: 'نامشخص',
  }[sc.bubble] || 'نامشخص';
  lines.push(`روند: ${trendText} | مومنتوم: ${momentumText} | حباب: ${bubbleText}`);
  lines.push(`سناریو: ${sc.scenario || '—'}`);
  lines.push('');

  if (analysis.text) lines.push(analysis.text);

  if (sc.reasons && sc.reasons.length) {
    lines.push('');
    lines.push('دلایل:');
    for (const reason of sc.reasons) lines.push(`• ${reason}`);
  }
  if (sc.risks && sc.risks.length) {
    lines.push('');
    lines.push('ریسک‌ها:');
    for (const risk of sc.risks) lines.push(`• ${risk}`);
  }

  lines.push('');
  lines.push(footerFrom(analysis.sources, analysis.ts));
  return lines.join('\n');
}

/** /منبع — source status table. */
export function sourcesMessage(statuses) {
  const lines = ['وضعیت منابع', ''];
  for (const s of statuses) {
    const state = s.ok ? '✓' : '✗';
    const via = s.ok && s.via ? ` — از ${s.via}` : '';
    lines.push(`${state} ${s.title}: ${s.ok ? (s.updated || 'آماده') : UNAVAILABLE}${via}`);
    if (!s.ok && s.error) lines.push(`  (${s.error})`);
  }
  return lines.join('\n');
}

export function genericErrorMessage() {
  return 'خطای موقت در پردازش. لطفاً کمی بعد دوباره تلاش کنید.';
}

/** ---------------- Phase 1: feature summaries + notifications ---------------- */

/** «هشدارها» — short status; management lives in the Mini App. */
export function alertsSummaryMessage(activeCount, totalCount) {
  return [
    `هشدارهای قیمت شما: ${activeCount} فعال${totalCount > activeCount ? ` از ${totalCount}` : ''}`,
    '',
    'برای افزودن یا حذف هشدار، مینی‌اپ «بازار امروز» را باز کنید (بخش هشدارها).',
  ].join('\n');
}

/** «واچ‌لیست» */
export function watchSummaryMessage(symbolIds) {
  const names = symbolIds.map((id) => symbolLabel(id)).join('، ');
  return [
    `واچ‌لیست شما: ${symbolIds.length} نماد${names ? ` — ${names}` : ''}`,
    '',
    'مدیریت واچ‌لیست در مینی‌اپ «بازار امروز» است (بخش واچ‌لیست).',
  ].join('\n');
}

/** «پرتفوی من» */
export function portfolioSummaryMessage(count, totalToman) {
  const total = Number.isFinite(totalToman) ? `${groupDigits(totalToman)} تومان` : '—';
  return [
    `پرتفوی شما: ${count} دارایی — ارزش امروز: ${total}`,
    '',
    'افزودن/حذف دارایی و سود و زیان در مینی‌اپ «بازار امروز» است (بخش پرتفوی).',
  ].join('\n');
}

/** «گزارش روزانه» */
export function reportSummaryMessage(settings) {
  const s = settings || {};
  const state = Number(s.report_active) === 1 ? `فعال — هر روز ساعت ${s.report_hour}` : 'غیرفعال';
  return [
    `گزارش روزانه: ${state}`,
    '',
    `هشدار خودکار جهش روزانه: ${Number(s.auto_jump_alerts) === 1 ? 'فعال' : 'غیرفعال'}`,
    '',
    'تنظیمات در مینی‌اپ «بازار امروز» است (بخش ابزارها).',
  ].join('\n');
}

/** Notification: a target alert was crossed (Phase 1 — the main push value). */
/** Escape user/symbol text for Telegram HTML parse mode. */
export function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function unitText(unit) {
  return unit === 'usd' ? 'دلار' : 'تومان';
}

/** Notification: a target price alert fired (HTML, emoji labels). */
export function alertFiredMessage({ label, price, unit, direction, target }) {
  const dirText = direction === 'above' ? 'بالای' : 'زیر';
  return [
    '🚨 هشدار قیمت',
    '',
    `<b>${escapeHtml(label)}</b> به <b>${escapeHtml(formatPrice(price, unit))}</b> رسید`,
    `🎯 شرط شما: ${dirText} ${escapeHtml(groupDigits(target))} ${unitText(unit)}`,
  ].join('\n');
}

/** Notification: a big automatic daily move (HTML, emoji labels). */
export function jumpAlertMessage({ label, price, unit, change }) {
  return [
    '🔥 جهش قیمت',
    '',
    `<b>${escapeHtml(label)}</b>: ${escapeHtml(formatPrice(price, unit))}`,
    `📈 تغییر 24 ساعته: ${escapeHtml(formatPct(change))}`,
  ].join('\n');
}

/** Notification: daily digest (HTML, emoji labels). */
export function dailyReportMessage({ dateJalali, lines, firedCount }) {
  const out = [`📊 <b>گزارش روزانه بازار</b> — ${escapeHtml(dateJalali)}`, ''];
  for (const line of lines) out.push(escapeHtml(line));
  out.push('');
  out.push(firedCount > 0 ? `🔔 امروز ${firedCount} هشدار فعال شد.` : '🔕 امروز هشداری فعال نشد.');
  return out.join('\n');
}
