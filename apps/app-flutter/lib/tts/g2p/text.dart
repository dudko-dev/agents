// English text before Kokoro's phonemes: a port to Dart of misaki-js 0.2.0's `normalize.js` and
// `num2words-en.js` (Apache-2.0, misaki-js's authors; the app's G2P - `apps/app/src/device-models/
// kokoro-g2p.ts`), line for line, so that the same text gives the same phonemes as the app -
// held to misaki-js's own output by `test/fixtures/tts_g2p.json` (`tool/gen_tts.mjs`).
//
// - [normalize]: times and ratios with a colon, web and e-mail addresses, simple fractions,
//   St. / Mt. / Ft. and dashes without spaces, spelled out in words before the tokenizer.
// - [cardinal], [ordinal], [year], [decimal]: the number words misaki asks num2words for (written
//   independently by misaki-js; num2words itself, LGPL-2.1, is not used).

const _tld = 'com|org|net|edu|gov|io|ai|app|dev|info|biz|me|tv|co|us|uk|ru|de|fr|eu|ca|au|jp|cn|in';
final _email = RegExp(r'[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+', unicode: true);
final _url = RegExp(
  r'\b(?:https?:\/\/)?(?:www\.)?[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:' +
      _tld +
      r''')\b(?:\/[^\s"'<>()]*[^\s"'<>().,;:!?])?|\bhttps?:\/\/[^\s"'<>()]*[^\s"'<>().,;:!?]''',
  unicode: true,
  caseSensitive: false,
);
const _spoken = {
  '.': ' dot ',
  '/': ' slash ',
  '@': ' at ',
  '_': ' underscore ',
  '-': ' dash ',
  ':': ' colon ',
  '?': ' question mark ',
  '=': ' equals ',
  '&': ' and ',
  '#': ' hash ',
  '%': ' percent ',
  '+': ' plus ',
};

// misaki reads "www" as one word, so it is spelled letter by letter.
String _speak(String s) => s
    .replaceFirst(RegExp(r'^www\.', caseSensitive: false), 'w w w.')
    .replaceAllMapped(RegExp(r'[./@_\-:?=&#%+]'), (m) => _spoken[m[0]]!)
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

String _time(String h, String m) {
  final hour = '${int.parse(h)}';
  if (m == '00') return "$hour o'clock";
  return m[0] == '0' ? '$hour oh ${m[1]}' : '$hour $m';
}

const _denominators = {
  2: ['half', 'halves'],
  3: ['third', 'thirds'],
  4: ['quarter', 'quarters'],
  5: ['fifth', 'fifths'],
  6: ['sixth', 'sixths'],
  8: ['eighth', 'eighths'],
  10: ['tenth', 'tenths'],
  16: ['sixteenth', 'sixteenths'],
};

String _fraction(String m, String a, String b) {
  final bn = double.parse(b);
  final d = bn == bn.truncateToDouble() ? _denominators[bn.toInt()] : null;
  final an = double.parse(a);
  if (d == null || an == 0 || an >= 100) return m;
  return '$a ${an == 1 ? d[0] : d[1]}';
}

/// The text with what misaki would send to its neural fallback whole spelled out first.
String normalize(String text) => text
    .replaceAll(RegExp(r'\bSt\.(?= \p{Lu})', unicode: true), 'Saint')
    .replaceAllMapped(
      RegExp(r'(?<=\p{Lu}\p{Ll}+ )St(\.?)(?=[\s,;:!?)]|$)', unicode: true),
      (m) => 'Street${m[1]}',
    )
    .replaceAll(RegExp(r'\bMt\.(?= \p{Lu})', unicode: true), 'Mount')
    .replaceAll(RegExp(r'\bFt\.(?= \p{Lu})', unicode: true), 'Fort')
    .replaceAllMapped(
      RegExp(r'(?<![\d/.])\b(\d+)\/(\d+)\b(?!\/\d)'),
      (m) => _fraction(m[0]!, m[1]!, m[2]!),
    )
    .replaceAllMapped(_email, (m) => ' ${_speak(m[0]!)} ')
    .replaceAllMapped(
      _url,
      (m) =>
          ' ${_speak(m[0]!.replaceFirst(RegExp(r'^https?:\/\/', caseSensitive: false), '').replaceFirst(RegExp(r'\/$'), ''))} ',
    )
    .replaceAllMapped(
      RegExp(r'(?<![\d:])\b([01]?\d|2[0-3]):([0-5]\d)\b(?!:\d)'),
      (m) => _time(m[1]!, m[2]!),
    )
    .replaceAllMapped(RegExp(r'(?<![\d:.])\b(\d+):(\d+)\b(?![:.]\d)'), (m) => '${m[1]} to ${m[2]}')
    // misaki glues dashes without spaces to the words and sends them to its fallback whole.
    .replaceAllMapped(RegExp(r'\s*([—–])\s*'), (m) => ' ${m[1]} ')
    .replaceAll(RegExp(r' {2,}'), ' ')
    .replaceAllMapped(RegExp(r' ([,.;!?])'), (m) => m[1]!);

// ── number words ──

const _ones = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten', //
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const _tens = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
];
const _scales = [
  '',
  'thousand',
  'million',
  'billion',
  'trillion',
  'quadrillion',
  'quintillion',
  'sextillion', //
  'septillion', 'octillion', 'nonillion',
];
const _ords = {
  'one': 'first',
  'two': 'second',
  'three': 'third',
  'four': 'fourth',
  'five': 'fifth',
  'six': 'sixth',
  'seven': 'seventh',
  'eight': 'eighth',
  'nine': 'ninth',
  'twelve': 'twelfth',
};

String _under1000(int n) {
  final words = <String>[];
  final h = n ~/ 100;
  final r = n % 100;
  if (h > 0) words.add('${_ones[h]} hundred');
  if (r > 0) {
    if (h > 0) words.add('and');
    words.add(r < 20 ? _ones[r] : _tens[r ~/ 10] + (r % 10 > 0 ? '-${_ones[r % 10]}' : ''));
  }
  return words.join(' ');
}

/// A whole number from what JavaScript's `BigInt()` takes here: digits (an empty text is 0).
BigInt bigOf(String s) {
  final t = s.trim();
  return t.isEmpty ? BigInt.zero : BigInt.parse(t);
}

/// A number's words, as num2words(n): "one thousand and one".
String cardinal(BigInt n) {
  if (n < BigInt.zero) return 'minus ${cardinal(-n)}';
  final thousand = BigInt.from(1000);
  if (n < thousand) return n == BigInt.zero ? 'zero' : _under1000(n.toInt());
  final groups = <int>[];
  var v = n;
  while (v > BigInt.zero) {
    groups.add((v % thousand).toInt());
    v = v ~/ thousand;
  }
  final parts = <String>[];
  for (var i = groups.length - 1; i >= 0; i--) {
    if (groups[i] == 0) continue;
    final scale = i < _scales.length ? _scales[i] : '';
    final text = _under1000(groups[i]) + (scale.isNotEmpty ? ' $scale' : '');
    // "and" before a last group under 100, like num2words' merge(): "one thousand and one".
    if (i == 0 && groups[i] < 100 && parts.isNotEmpty) {
      parts.add('and $text');
    } else {
      parts.add(text);
    }
  }
  return parts.fold('', (s, p) => s.isNotEmpty ? '$s${p.startsWith('and ') ? ' ' : ', '}$p' : p);
}

String ordinal(BigInt n) {
  final words = cardinal(n).split(' ');
  final last = words.last.split('-');
  var w = last.last;
  w = _ords[w] ?? '${w.endsWith('y') ? '${w.substring(0, w.length - 1)}ie' : w}th';
  last[last.length - 1] = w;
  words[words.length - 1] = last.join('-');
  return words.join(' ');
}

String year(int value) {
  final val = value.abs();
  final high = val ~/ 100;
  final low = val % 100;
  final String text;
  if (high == 0 || (high % 10 == 0 && low < 10) || high >= 100) {
    text = cardinal(BigInt.from(val));
  } else {
    final h = cardinal(BigInt.from(high));
    final l = low == 0
        ? 'hundred'
        : low < 10
        ? 'oh-${cardinal(BigInt.from(low))}'
        : cardinal(BigInt.from(low));
    text = '$h $l';
  }
  return value < 0 ? '$text BC' : text;
}

/// A number as JavaScript's `String(Number(...))` writes it.
String jsNumber(double x) {
  if (x.isNaN) return 'NaN';
  if (x.isInfinite) return x > 0 ? 'Infinity' : '-Infinity';
  if (x == x.truncateToDouble() && x.abs() < 1e21) {
    final s = BigInt.from(x).toString();
    return x == 0 && x.isNegative ? '0' : s;
  }
  return x.toString();
}

/// num2words(float(s)): the whole part in words, "point", then the digits one by one.
String decimal(String s) {
  final x = double.tryParse(s.trim().isEmpty ? '0' : s) ?? double.nan;
  final repr = jsNumber(x);
  if (!repr.contains('.')) {
    if (x.isNaN || x.isInfinite) throw RangeError('not a whole number: $repr');
    return cardinal(BigInt.from(x.truncateToDouble()));
  }
  final at = repr.indexOf('.');
  final pre = repr.substring(0, at);
  final post = repr.substring(at + 1).split('.').first;
  final head = pre == '-0' ? 'minus zero' : cardinal(bigOf(pre));
  return [
    head,
    'point',
    for (final d in post.split('')) int.tryParse(d) == null ? 'undefined' : _ones[int.parse(d)],
  ].join(' ');
}
