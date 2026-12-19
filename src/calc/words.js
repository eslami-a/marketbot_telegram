/**
 * Persian number-to-words (banking style): 1250000 → «یک میلیون و دویست و پنجاه هزار».
 * Self-contained on purpose: the Mini App embeds this function's source
 * (toString()) so the page and this module can never drift apart.
 * Integers only — callers round; a positive value below 1 is handled by callers.
 */
export function numberToPersianWords(value) {
  var n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return '';
  var ones = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
  var teens = ['ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
  var tens = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
  var hundreds = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
  var scales = ['', 'هزار', 'میلیون', 'میلیارد', 'تریلیون'];
  function three(num) {
    var parts = [];
    var h = Math.floor(num / 100);
    var t = Math.floor((num % 100) / 10);
    var o = num % 10;
    if (h) parts.push(hundreds[h]);
    if (t === 1) parts.push(teens[o]);
    else {
      if (t) parts.push(tens[t]);
      if (o) parts.push(ones[o]);
    }
    return parts.join(' و ');
  }
  var out = [];
  var scale = 0;
  var num = n;
  while (num > 0 && scale < scales.length) {
    var chunk = num % 1000;
    if (chunk) {
      var words = three(chunk);
      // 1000 is «هزار», not «یک هزار» (banking convention).
      if (words === 'یک' && scale === 1) out.unshift(scales[scale]);
      else out.unshift(scales[scale] ? words + ' ' + scales[scale] : words);
    }
    num = Math.floor(num / 1000);
    scale++;
  }
  return out.join(' و ');
}
