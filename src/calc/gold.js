/**
 * Pure gold math: intrinsic value of 18k gold and bubble percentage.
 *
 *   gold18_intrinsic_toman = ounce_usd × usd_toman / 31.1035 × 0.75
 *   bubble_pct = (market − intrinsic) / intrinsic × 100
 */

export const GRAMS_PER_OUNCE = 31.1035;
export const GOLD18_PURITY = 0.75;

function requirePositiveFinite(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive finite number`);
  }
}

/** Intrinsic toman price of one gram of 18k gold. */
export function gold18IntrinsicToman(ounceUsd, usdToman) {
  requirePositiveFinite('ounceUsd', ounceUsd);
  requirePositiveFinite('usdToman', usdToman);
  return (ounceUsd * usdToman) / GRAMS_PER_OUNCE * GOLD18_PURITY;
}

/**
 * Bubble percentage of a market price over an intrinsic price.
 * Positive → market trades above intrinsic (premium), negative → below.
 */
export function bubblePct(marketPrice, intrinsicPrice) {
  requirePositiveFinite('marketPrice', marketPrice);
  requirePositiveFinite('intrinsicPrice', intrinsicPrice);
  return ((marketPrice - intrinsicPrice) / intrinsicPrice) * 100;
}
