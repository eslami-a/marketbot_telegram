/**
 * Canonical symbol registry: ids, Persian labels, units and input aliases.
 * Shared by the bot commands, the scheduler and the Mini App.
 */

export const SYMBOLS = {
  USD_IRR_FREE: {
    id: 'USD_IRR_FREE',
    label: 'دلار آزاد',
    unit: 'toman',
    aliases: ['دلار', 'دلار آزاد', 'usd', 'ارز'],
  },
  GOLD_18K_IRR: {
    id: 'GOLD_18K_IRR',
    label: 'طلای 18 عیار',
    unit: 'toman',
    aliases: ['طلا', 'طلا ۱۸', 'طلای 18', 'طلای ۱۸', 'gold18', 'طلا18'],
  },
  COIN_EMAMI_IRR: {
    id: 'COIN_EMAMI_IRR',
    label: 'سکه امامی',
    unit: 'toman',
    aliases: ['سکه', 'سکه امامی', 'امامی', 'coin'],
  },
  USDT_IRR: {
    id: 'USDT_IRR',
    label: 'تتر (تومان)',
    unit: 'toman',
    aliases: ['تتر', 'usdt'],
  },
  BTC: {
    id: 'BTC',
    label: 'بیت‌کوین',
    unit: 'usd',
    aliases: ['بیت کوین', 'بیت‌کوین', 'btc', 'bitcoin'],
  },
  ETH: {
    id: 'ETH',
    label: 'اتریوم',
    unit: 'usd',
    aliases: ['اتریوم', 'eth', 'ethereum'],
  },
  GOLD_OUNCE_USD: {
    id: 'GOLD_OUNCE_USD',
    label: 'اونس طلا',
    unit: 'usd',
    aliases: ['اونس', 'اونس طلا', 'ounce', 'انس'],
  },
  EUR_IRR: {
    id: 'EUR_IRR',
    label: 'یورو',
    unit: 'toman',
    aliases: ['یورو', 'euro', 'eur'],
  },
  AED_IRR: {
    id: 'AED_IRR',
    label: 'درهم',
    unit: 'toman',
    aliases: ['درهم', 'aed'],
  },
  MESGHAL_IRR: {
    id: 'MESGHAL_IRR',
    label: 'مثقال طلا',
    unit: 'toman',
    aliases: ['مثقال', 'mesghal'],
  },
  COIN_NIM_IRR: {
    id: 'COIN_NIM_IRR',
    label: 'نیم‌سکه',
    unit: 'toman',
    aliases: ['نیم سکه', 'نیم‌سکه', 'نیم', 'nim'],
  },
  COIN_ROB_IRR: {
    id: 'COIN_ROB_IRR',
    label: 'ربع‌سکه',
    unit: 'toman',
    aliases: ['ربع سکه', 'ربع‌سکه', 'ربع', 'rob'],
  },
  COIN_GERAMI_IRR: {
    id: 'COIN_GERAMI_IRR',
    label: 'سکه گرمی',
    unit: 'toman',
    aliases: ['گرمی', 'سکه گرمی', 'gerami'],
  },
  FEAR_GREED: {
    id: 'FEAR_GREED',
    label: 'شاخص ترس و طمع',
    unit: 'index',
    aliases: ['ترس', 'ترس و طمع', 'fng'],
  },
  BTC_DOMINANCE: {
    id: 'BTC_DOMINANCE',
    label: 'دامیننس بیت‌کوین',
    unit: 'percent',
    aliases: ['دامیننس', 'dominance'],
  },
};

/** Symbols that the analysis engine (bubble / SMA / RSI) works on. */
export const ANALYSIS_SYMBOLS = ['USD_IRR_FREE', 'GOLD_18K_IRR', 'COIN_EMAMI_IRR'];

/** Symbols shown as inline buttons on /start. */
export const QUICK_SYMBOLS = ['USD_IRR_FREE', 'GOLD_18K_IRR', 'COIN_EMAMI_IRR', 'BTC'];

/** Resolve user text ("دلار", "btc", "USD_IRR_FREE") to a symbol id, or null. */
export function resolveSymbol(text) {
  if (typeof text !== 'string') return null;
  const norm = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return null;
  for (const sym of Object.values(SYMBOLS)) {
    if (sym.id.toLowerCase() === norm) return sym.id;
  }
  for (const sym of Object.values(SYMBOLS)) {
    for (const alias of sym.aliases) {
      if (alias.toLowerCase() === norm) return sym.id;
    }
  }
  return null;
}

/** Persian label for a symbol id. */
export function symbolLabel(id) {
  return SYMBOLS[id] ? SYMBOLS[id].label : id;
}
