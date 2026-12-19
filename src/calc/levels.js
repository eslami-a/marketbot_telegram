/**
 * Technical levels (Phase 2): support/resistance from daily closes.
 * Pivot rule: a local extremum over `window` neighbours on each side.
 * Clusters of nearby pivots form the levels (simple, explainable).
 */

/**
 * @param {Array<{t:number, close:number}>} rows old → new
 * @param {number} currentPrice
 * @returns {{supports:number[], resistances:number[], computed:boolean}}
 */
export function computeLevels(rows, currentPrice) {
  const empty = { supports: [], resistances: [], computed: false };
  if (!Array.isArray(rows) || rows.length < 30 || !Number.isFinite(currentPrice)) return empty;

  const window = 3;
  const pivotsHigh = [];
  const pivotsLow = [];
  for (let i = window; i < rows.length - window; i += 1) {
    const c = rows[i].close;
    if (!Number.isFinite(c)) continue;
    let isHigh = true;
    let isLow = true;
    for (let j = i - window; j <= i + window; j += 1) {
      if (j === i) continue;
      const o = rows[j].close;
      if (!Number.isFinite(o)) continue;
      if (o >= c) isHigh = false;
      if (o <= c) isLow = false;
    }
    if (isHigh) pivotsHigh.push(c);
    if (isLow) pivotsLow.push(c);
  }

  const resistances = [...new Set(pivotsHigh.filter((p) => p > currentPrice))].sort((a, b) => a - b);
  const supports = [...new Set(pivotsLow.filter((p) => p < currentPrice))].sort((a, b) => b - a);

  return {
    supports: supports.slice(0, 2),
    resistances: resistances.slice(0, 2),
    computed: resistances.length > 0 || supports.length > 0,
  };
}
