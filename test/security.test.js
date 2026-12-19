/** Security helpers: HMAC vectors, initData validation, webhook secret. */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hmacSha256Hex,
  computeInitDataHash,
  validateInitData,
  checkWebhookSecret,
  sanitizeText,
  timingSafeEqualHex,
  randomSecret,
  parseAllowedIds,
  isUserAllowed,
  isUserInList,
} from '../src/security.js';

const TOKEN = '123456789:TEST-token-for-hmac';

test('HMAC-SHA256 matches the RFC 4231 test vector', async () => {
  const hex = await hmacSha256Hex('Jefe', 'what do ya want for nothing?');
  assert.equal(hex, '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
});

async function makeInitData({ token = TOKEN, nowSec = 1_800_000_000, userName = 'Test User' } = {}) {
  const params = new URLSearchParams();
  params.set('user', JSON.stringify({ id: 777, first_name: userName }));
  params.set('auth_date', String(nowSec));
  params.set('hash', 'placeholder');
  const hash = await computeInitDataHash(params, token);
  params.set('hash', hash);
  return { initData: params.toString(), nowSec };
}

test('validateInitData accepts authentic data', async () => {
  const { initData, nowSec } = await makeInitData();
  const res = await validateInitData(initData, TOKEN, { nowSec });
  assert.equal(res.valid, true);
  assert.equal(res.user.id, 777);
});

test('validateInitData rejects tampering, staleness and garbage', async () => {
  const { initData, nowSec } = await makeInitData();

  const tampered = initData.replace('Test+User', 'Evil+User');
  assert.notEqual(tampered, initData); // make sure the replacement happened
  assert.equal((await validateInitData(tampered, TOKEN, { nowSec })).reason, 'BAD_HASH');

  const stale = await validateInitData(initData, TOKEN, { nowSec: nowSec + 90000 });
  assert.equal(stale.reason, 'STALE');

  assert.equal((await validateInitData('', TOKEN, { nowSec })).reason, 'MISSING');
  assert.equal((await validateInitData(initData, '', { nowSec })).reason, 'NO_TOKEN');

  const noHash = initData.replace(/hash=[^&]*/, '');
  const res = await validateInitData(noHash, TOKEN, { nowSec });
  assert.equal(res.valid, false);
});

test('checkWebhookSecret', () => {
  assert.equal(checkWebhookSecret('top-secret', 'top-secret'), true);
  assert.equal(checkWebhookSecret('wrong', 'top-secret'), false);
  assert.equal(checkWebhookSecret(null, 'top-secret'), false);
  // Empty configured secret allows requests (documented first-setup fallback).
  assert.equal(checkWebhookSecret('anything', ''), true);
});

test('sanitizeText trims, strips control chars and caps length', () => {
  assert.equal(sanitizeText('  /قیمت  '), '/قیمت');
  assert.equal(sanitizeText('abc\u0000def'), 'abc def');
  assert.equal(sanitizeText('x'.repeat(500)).length, 200);
  assert.equal(sanitizeText(null), '');
});

test('timingSafeEqualHex and randomSecret', () => {
  assert.equal(timingSafeEqualHex('abc', 'abc'), true);
  assert.equal(timingSafeEqualHex('abc', 'abd'), false);
  assert.equal(timingSafeEqualHex('abc', 'abcd'), false);
  const a = randomSecret();
  const b = randomSecret();
  assert.equal(a.length, 48);
  assert.notEqual(a, b);
});

test('admin allowlist (ADMIN_IDS)', () => {
  assert.deepEqual(parseAllowedIds('100, 200'), [100, 200]);
  assert.deepEqual(parseAllowedIds('100 200;300'), [100, 200, 300]);
  assert.deepEqual(parseAllowedIds(''), []);
  assert.deepEqual(parseAllowedIds(null), []);

  // Empty allowlist → everyone is allowed (default).
  assert.equal(isUserAllowed(999, ''), true);
  assert.equal(isUserAllowed(999, undefined), true);

  // Active allowlist → only listed IDs (fail-closed for unknown/NaN ids).
  assert.equal(isUserAllowed(100, '100,200'), true);
  assert.equal(isUserAllowed(300, '100,200'), false);
  assert.equal(isUserAllowed(null, '100'), false);
  assert.equal(isUserAllowed(undefined, '100'), false);
});

test('strict admin list (isUserInList)', () => {
  assert.equal(isUserInList(777, '777'), true);
  assert.equal(isUserInList(777, '100, 777'), true);
  assert.equal(isUserInList(777, ''), false);      // empty list → nobody
  assert.equal(isUserInList(777, undefined), false);
  assert.equal(isUserInList(null, '777'), false);
  assert.equal(isUserInList(999, '777'), false);
});
