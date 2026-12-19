/**
 * Jalali (Persian) calendar conversion — pure functions, no dependencies.
 *
 * Implements the well-known breaks-based arithmetic algorithm (see
 * Borkowski, "The Persian Calendar" and the fourmilab calendar notes)
 * that matches the official Iranian calendar for years 1300–1500.
 * Structure follows the widely used jalaali-js algorithm (MIT).
 */

export const JALALI_MONTHS = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];

// Jalaali years where the 33-year leap cycle shifts.
const BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210,
  1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178,
];

// Truncating division / remainder (sign follows the dividend).
const div = (a, b) => ~~(a / b);
const mod = (a, b) => a - ~~(a / b) * b;

/**
 * Core calendar facts for a Jalaali year.
 * @returns {{leap:number, gy:number, march:number}}
 *   leap  — years since the last leap year (0 means jy itself is leap)
 *   gy    — Gregorian year in which Jalaali year jy starts
 *   march — Gregorian day in March of Farvardin 1st
 */
function jalCal(jy) {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jm;
  let jump = 0;

  if (jy < jp || jy >= BREAKS[bl - 1]) {
    throw new Error(`Invalid Jalaali year ${jy}`);
  }

  for (let i = 1; i < bl; i += 1) {
    jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  const n0 = jy - jp;

  // Leap years from the start of the calendar to jy (Jalali side).
  let leapJ2 = leapJ + div(n0, 33) * 8 + div(mod(n0, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n0 === 4) leapJ2 += 1;

  // Leap years in the Gregorian calendar until gy.
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;

  const march = 20 + leapJ2 - leapG;

  // Years since the last leap year.
  let n = n0;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;

  return { leap, gy, march };
}

/** Is `jy` a leap (366-day) Jalaali year? */
export function isLeapJalaaliYear(jy) {
  return jalCal(jy).leap === 0;
}

/** Days in month `jm` (1..12) of Jalaali year `jy`. */
export function jalaaliMonthLength(jy, jm) {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isLeapJalaaliYear(jy) ? 30 : 29;
}

/** Gregorian date -> Julian Day Number. */
export function gregorianToJDN(gy, gm, gd) {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4)
    + div(153 * mod(gm + 9, 12) + 2, 5)
    + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

/** Julian Day Number -> Gregorian date. */
export function gregorianFromJDN(jdn) {
  let j = 4 * jdn + 139361631;
  j += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

/** Jalali date -> Julian Day Number. */
export function jalaliToJDN(jy, jm, jd) {
  const r = jalCal(jy);
  return gregorianToJDN(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

/** Julian Day Number -> Jalali date. */
export function jalaliFromJDN(jdn) {
  const { gy } = gregorianFromJDN(jdn);
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = gregorianToJDN(gy, 3, r.march);
  let k = jdn - jdn1f;
  let jm;
  let jd;

  if (k >= 0) {
    if (k <= 185) {
      return { jy, jm: 1 + div(k, 31), jd: mod(k, 31) + 1 };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  jm = 7 + div(k, 30);
  jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

/** Gregorian (y, m, d) -> Jalali {year, month, day}. */
export function gregorianToJalali(year, month, day) {
  const j = jalaliFromJDN(gregorianToJDN(year, month, day));
  return { year: j.jy, month: j.jm, day: j.jd };
}

/** Jalali (y, m, d) -> Gregorian {year, month, day}. */
export function jalaliToGregorian(year, month, day) {
  const g = gregorianFromJDN(jalaliToJDN(year, month, day));
  return { year: g.gy, month: g.gm, day: g.gd };
}

/** Today in Jalali, using Tehran time (UTC+3:30, Iran has no DST). */
export function todayJalali(date = new Date()) {
  const shifted = new Date(date.getTime() + 3.5 * 3600 * 1000);
  return gregorianToJalali(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

/** "1405/09/24" or "24 آذر 1405" for display. */
export function formatJalali(date = new Date(), { long = false } = {}) {
  const j = todayJalali(date);
  if (long) return `${j.day} ${JALALI_MONTHS[j.month - 1]} ${j.year}`;
  return `${j.year}/${String(j.month).padStart(2, '0')}/${String(j.day).padStart(2, '0')}`;
}

/** Convert ASCII digits in a string to Persian digits. */
export function toPersianDigits(value) {
  return String(value).replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

/** Format a number with Persian digits; `digits` decimals (0 = rounded int). */
export function faNumber(value, digits = 0) {
  if (!Number.isFinite(value)) return '—';
  const fixed = digits > 0 ? value.toFixed(digits) : String(Math.round(value));
  return toPersianDigits(fixed);
}

/** "HH:MM" in Tehran time (UTC+3:30). */
export function tehranTime(date = new Date()) {
  const shifted = new Date(date.getTime() + 3.5 * 3600 * 1000);
  return `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(
    shifted.getUTCMinutes(),
  ).padStart(2, '0')}`;
}
