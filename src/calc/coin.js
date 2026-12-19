/**
 * Coin (Emami) intrinsic value and bubble.
 *
 * The Emami coin contains ~8.136 g of pure gold, which equals ~9.76 g of
 * 18k gold (8.136 / 0.75 ≈ 10.85... we use the documented constant 9.76 g
 * of 18k-equivalent as fixed by the project spec). Explanatory note is
 * surfaced to the user alongside the number.
 */

export const COIN_GRAMS_18K_EQUIV = 9.76;

export const COIN_NOTE =
  'محاسبه بر پایهٔ حدود ۹٫۷۶ گرم طلای ۱۸عیار؛ تقریبی است.';

/** Intrinsic toman price of one Emami coin. */
export function coinIntrinsicToman(gold18IntrinsicPerGram) {
  if (typeof gold18IntrinsicPerGram !== 'number'
    || !Number.isFinite(gold18IntrinsicPerGram) || gold18IntrinsicPerGram <= 0) {
    throw new TypeError('gold18IntrinsicPerGram must be a positive finite number');
  }
  return gold18IntrinsicPerGram * COIN_GRAMS_18K_EQUIV;
}
