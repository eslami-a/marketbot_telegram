/**
 * Rule-based scenario engine (no LLM): deterministic, testable, and used
 * as both primary output and LLM fallback.
 *
 * Score model (each factor contributes -1, 0 or +1):
 *   trend:    up +1 / down -1
 *   momentum: oversold +1 / overbought -1  (RSI < 30 / > 70)
 *   bubble:   low (<= -10%) +1 / high (>= 10%) -1
 *   score >= 2 → 'صعودی'، score <= -2 → 'نزولی'، otherwise 'خنثی'
 *
 * Output shape (project spec): {trend, momentum, bubble, scenario, reasons[], risks[]}
 */

export const INSUFFICIENT_TEXT = 'دادهٔ کافی نیست';
export const BUBBLE_THRESHOLD_PCT = 10;
export const RSI_OVERBOUGHT = 70;
export const RSI_OVERSOLD = 30;

/** Classify raw facts into trend / momentum / bubble buckets. */
export function classify({ price, sma20, rsi14, bubblePct }) {
  let trend = 'unknown';
  if (Number.isFinite(sma20) && Number.isFinite(price)) {
    if (price > sma20 * 1.001) trend = 'up';
    else if (price < sma20 * 0.999) trend = 'down';
    else trend = 'flat';
  }

  let momentum = 'unknown';
  if (Number.isFinite(rsi14)) {
    if (rsi14 > RSI_OVERBOUGHT) momentum = 'overbought';
    else if (rsi14 < RSI_OVERSOLD) momentum = 'oversold';
    else momentum = 'normal';
  }

  let bubble = 'unknown';
  if (Number.isFinite(bubblePct)) {
    if (bubblePct >= BUBBLE_THRESHOLD_PCT) bubble = 'high';
    else if (bubblePct <= -BUBBLE_THRESHOLD_PCT) bubble = 'low';
    else bubble = 'normal';
  }

  return { trend, momentum, bubble };
}

/**
 * Build the full scenario object from market facts.
 * @param {{price:number, sma20:number|null, rsi14:number|null,
 *          bubblePct:number|null, stale?:boolean}} facts
 */
export function buildScenario(facts) {
  const { price, sma20, rsi14, bubblePct, stale = false } = facts || {};
  const { trend, momentum, bubble } = classify({ price, sma20, rsi14, bubblePct });

  let score = 0;
  const reasons = [];
  const risks = [];

  if (trend === 'up') {
    score += 1;
    reasons.push('قیمت بالای میانگین 20 روزه است (روند کوتاه‌مدت صعودی).');
  } else if (trend === 'down') {
    score -= 1;
    reasons.push('قیمت زیر میانگین 20 روزه است (روند کوتاه‌مدت نزولی).');
  } else if (trend === 'flat') {
    reasons.push('قیمت نزدیک میانگین 20 روزه است (روند خنثی).');
  } else {
    risks.push('میانگین 20 روزه در دسترس نیست؛ روند مشخص نشده است.');
  }

  if (momentum === 'oversold') {
    score += 1;
    reasons.push('شاخص RSI زیر 30 است (اشباع فروش).');
    risks.push('در اشباع فروش، احتمال ادامهٔ افت کوتاه‌مدت همچنان وجود دارد.');
  } else if (momentum === 'overbought') {
    score -= 1;
    reasons.push('شاخص RSI بالای 70 است (اشباع خرید).');
    risks.push('در اشباع خرید، ریسک اصلاح کوتاه‌مدت بالاست.');
  } else if (momentum === 'normal') {
    reasons.push('شاخص RSI در محدودهٔ خنثی است.');
  } else {
    risks.push('برای RSI دادهٔ کافی نیست.');
  }

  if (bubble === 'high') {
    score -= 1;
    reasons.push(`حباب قیمتی ${Math.round(Math.abs(bubblePct))}% بالای ارزش ذاتی است.`);
    risks.push('حباب بالای 10% ریسک اصلاح قیمت به سمت ارزش ذاتی را افزایش می‌دهد.');
  } else if (bubble === 'low') {
    score += 1;
    reasons.push(`قیمت ${Math.round(Math.abs(bubblePct))}% زیر ارزش ذاتی است (صرف منفی).`);
    risks.push('قیمت زیر ارزش ذاتی می‌تواند نشانهٔ فشار فروش یا خطای برآورد ارزش ذاتی باشد.');
  } else if (bubble === 'normal') {
    reasons.push('حباب قیمتی در محدودهٔ عادی است (کمتر از 10%).');
  }

  const scenario = score >= 2 ? 'صعودی' : score <= -2 ? 'نزولی' : 'خنثی';

  risks.push('منابع قیمتی غیررسمی‌اند و ممکن است با بازار واقعی اختلاف داشته باشند.');
  if (stale) risks.push('دادهٔ قیمت تازه نیست (نشانگر stale فعال است).');

  return { trend, momentum, bubble, scenario, reasons, risks };
}

/** Compact rule-based one-liner used when the LLM layer is unavailable.
 * Accepts the LLM `facts` object: {price, price_unit, bubble_pct, scenario}. */
export function fallbackLine(facts) {
  const f = facts || {};
  const priceText = Number.isFinite(f.price)
    ? `${Math.round(f.price).toLocaleString('en-US')} ${f.price_unit || ''}`.trim()
    : '—';
  const bubbleText = Number.isFinite(f.bubble_pct)
    ? `حباب ${f.bubble_pct < 0 ? '-' : '+'}${Math.abs(f.bubble_pct).toFixed(1)}%`
    : 'حباب —';
  return `قیمت ${priceText}؛ ${bubbleText}؛ روند ${f.scenario || '—'}.`;
}
