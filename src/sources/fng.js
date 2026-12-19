/**
 * Alternative.me Fear & Greed index (0–100).
 * Note: the API may return the value as a numeric string ("5").
 */

import { httpGetJson, parseLooseNumber, failure } from './common.js';

export const SOURCE_NAME = 'alternative.me/fng';
export const URL = 'https://api.alternative.me/fng/';

/** Map index value to a Persian label. */
export function fngLabel(value) {
  if (!Number.isFinite(value)) return '—';
  if (value <= 24) return 'ترس شدید';
  if (value <= 44) return 'ترس';
  if (value <= 55) return 'خنثی';
  if (value <= 75) return 'طمع';
  return 'طمع شدید';
}

/** @returns {{ok:boolean, source:string, ts:number, value:number, label:string}} */
export async function fetchFng({ fetchImpl } = {}) {
  const res = await httpGetJson(URL, { fetchImpl });
  if (!res.ok) return failure(SOURCE_NAME, res.error);

  const payload = res.json;
  const entry = payload && Array.isArray(payload.data) ? payload.data[0] : null;
  const value = parseLooseNumber(entry && entry.value);
  if (value === null) return failure(SOURCE_NAME, 'MISSING value');

  return { ok: true, source: SOURCE_NAME, ts: Date.now(), value, label: fngLabel(value) };
}
