// The words of a text as the search index keeps them (apps/app's `knowledge/tokenize.ts`), with
// the app's FALLBACK word rule: runs of letters, marks and digits (the app uses the browser's word
// segmentation where there is one; Dart has none). The rest is the app's:
//
// - case and diacritics folded: lower case, the app's `foldText` per character where it differs
//   from that (`fold.g.dart`, generated from the app: NFKC, the letters that do not decompose, the
//   accents of precomposed letters), then the combining accents, Arabic's tashkeel and Hebrew's
//   points removed - "Café" is "cafe", "Ёлка" is "елка";
// - scripts written without spaces (Han, kana, Hangul, Thai, Lao, Khmer, Myanmar): overlapping
//   bigrams of each run (a lone character is itself);
// - no stemming; apostrophes split words; a token of one letter is dropped (not a digit, not a
//   character of a script without spaces); a token is cut at 48 characters.
//
// `test/search_test.dart` holds it to the app's own results (`search_cases.g.dart`).

import 'fold.g.dart';

/// A token longer than this many characters is cut to it.
const maxTokenChars = 48;

final _noSpace = RegExp(
  r'[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]',
  unicode: true,
);
final _noSpaceRun = RegExp(
  r'[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]+',
  unicode: true,
);
final _marks = RegExp(
  '[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u0640\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]',
);
final _apostrophes = RegExp("['\u2019\u02bc\u2018`\u00b4]");
final _wordFallback = RegExp(r'[\p{L}\p{M}\p{N}]+', unicode: true);
final _format = RegExp(r'\p{Cf}', unicode: true);
final _digit = RegExp(r'\p{N}', unicode: true);
final _letterOrDigit = RegExp(r'[\p{L}\p{N}]', unicode: true);

/// One text as it is matched: case and diacritics folded.
String foldText(String text) {
  final out = StringBuffer();
  for (final cp in text.replaceAll(_format, '').runes) {
    final folded = foldTable[cp];
    out.write(folded ?? String.fromCharCode(cp).toLowerCase());
  }
  return out.toString().replaceAll(_marks, '');
}

/// A token with where it is in the text (UTF-16 offsets of the ORIGINAL text).
typedef TokenSpan = ({String token, int start, int end});

String _cut(String token) {
  final runes = token.runes;
  return runes.length > maxTokenChars ? String.fromCharCodes(runes.take(maxTokenChars)) : token;
}

/// A word of a script with spaces: folded, split at apostrophes, filtered.
void _pushWord(List<TokenSpan> out, String word, int start) {
  var at = 0;
  for (final part in word.split(_apostrophes)) {
    final from = start + at;
    at += part.length + 1;
    if (part.isEmpty) continue;
    final token = foldText(part);
    if (!_letterOrDigit.hasMatch(token)) continue;
    // One letter is noise ("a", "и", "l'"); one digit is not.
    if (token.runes.length == 1 && !_digit.hasMatch(token)) continue;
    out.add((token: _cut(token), start: from, end: from + part.length));
  }
}

/// A run of a script without spaces: its bigrams (one character alone is itself).
void _pushRun(List<TokenSpan> out, String run, int start) {
  final chars = <({String c, int at, int end})>[];
  var at = start;
  for (final cp in run.runes) {
    final c = String.fromCharCode(cp);
    chars.add((c: foldText(c), at: at, end: at + c.length));
    at += c.length;
  }
  if (chars.length == 1) {
    out.add((token: chars[0].c, start: start, end: at));
    return;
  }
  for (var i = 0; i + 1 < chars.length; i++) {
    out.add((token: chars[i].c + chars[i + 1].c, start: chars[i].at, end: chars[i + 1].end));
  }
}

void _pushWords(List<TokenSpan> out, String text, int start) {
  if (text.isEmpty) return;
  for (final m in _wordFallback.allMatches(text)) {
    _pushWord(out, m[0]!, start + m.start);
  }
}

/// The tokens of [text] with their places.
List<TokenSpan> tokenSpans(String text) {
  final out = <TokenSpan>[];
  if (!_noSpace.hasMatch(text)) {
    _pushWords(out, text, 0);
    return out;
  }
  var last = 0;
  for (final m in _noSpaceRun.allMatches(text)) {
    _pushWords(out, text.substring(last, m.start), last);
    _pushRun(out, m[0]!, m.start);
    last = m.end;
  }
  _pushWords(out, text.substring(last), last);
  return out;
}

/// The tokens of [text], in order (repeats kept).
List<String> tokenize(String text) => [for (final s in tokenSpans(text)) s.token];

/// The distinct tokens of a query, in order, at most [max].
List<String> queryTerms(String query, int max) => tokenize(query).toSet().take(max).toList();

/// Whether a query word also matches the words it begins: 4 letters or more of a script with spaces.
bool expandsAsPrefix(String term) => term.runes.length >= 4 && !_noSpace.hasMatch(term);
