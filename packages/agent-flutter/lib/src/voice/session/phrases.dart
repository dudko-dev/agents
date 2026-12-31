// Whether what was said is one of the phrases a voice conversation listens for: a port of
// agent-web-ui's `voice/phrases.ts`. A SECURITY BOUNDARY: "stop", the option of a question and "yes,
// send it" are told apart here.

import 'package:unorm_dart/unorm_dart.dart' show nfc, nfd, nfkc;

final _notWord = RegExp(r'[^\p{L}\p{M}\p{N}]+', unicode: true);
final _filler = RegExp(r' (?:please|the)(?= )');

/// Words alone, small, without "please" and "the". What capitals leave behind goes too: Turkish "İ"
/// with its dot, and the Greek sigma, which Dart writes as in the middle of a word.
String _bare(String text) => ' ${nfkc(text).toLowerCase()} '
    .replaceAll('i\u0307', 'i')
    .replaceAll('ς', 'σ')
    .replaceAll(_notWord, ' ')
    .replaceAll(_filler, '')
    .trim();

String _itself(String words) => words;

/// "ё" is mostly written "е".
String _withoutYo(String words) => words.replaceAll('ё', 'е');

final _accents = RegExp(r'([\p{Script=Latin}\p{Script=Greek}])[\u0300-\u036f]+', unicode: true);

/// Letters whose plain form is no accent away.
const _plain = {'ø': 'o', 'ł': 'l', 'đ': 'd', 'ħ': 'h', 'ı': 'i', 'ß': 'ss', 'æ': 'ae'};
final _noAccentAway = RegExp('[${_plain.keys.join()}]');

/// Without the accents a recognizer may leave out. In other scripts a mark makes another letter
/// ("мой" is not "мои") or a vowel.
String _unaccented(String words) => nfc(
  nfd(words).replaceAllMapped(_accents, (m) => m[1]!),
).replaceAllMapped(_noAccentAway, (m) => _plain[m[0]]!);

/// These scripts put no spaces between words.
final _unspaced = RegExp(
  r'[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}'
  r'\p{Script=Khmer}\p{Script=Myanmar}]',
  unicode: true,
);
String _joined(String text) => text.replaceAll(' ', '');

/// How words are compared, one after another. An accent may be all that tells two words apart
/// ("Läs" and "Lås", "annule" and "annulé"), so they count: only words that are written without
/// any, and are none of the phrases as they are, are looked for among the phrases without theirs.
List<String Function(String words)> _waysOf(String said) => [
  _itself,
  _withoutYo,
  if (_unaccented(said) == said) _unaccented,
];

/// What of [items] an utterance says.
List<T> _matching<T>(
  String utterance,
  List<T> items,
  String Function(T item) phraseOf,
  bool Function(String said, String phrase) says,
) {
  final said = _bare(utterance);
  if (said.isEmpty) return const [];
  for (final as in _waysOf(said)) {
    final found = [
      for (final item in items)
        if (says(as(said), as(_bare(phraseOf(item))))) item,
    ];
    if (found.isNotEmpty) return found;
  }
  return const [];
}

bool _same(String said, String phrase) =>
    _unspaced.hasMatch(said) ? _joined(said) == _joined(phrase) : said == phrase;

bool _holds(String said, String phrase) => _unspaced.hasMatch(phrase)
    ? _joined(said).contains(_joined(phrase))
    : phrase.isNotEmpty && ' $said '.contains(' $phrase ');

/// The options of a question that all of an utterance names: more than one when it is not clear. One
/// of the [commands] as it is written is no option without its accents: "annule" is not "Annulé".
List<String> optionsSaid(String utterance, List<String> labels, List<String> commands) => [
  for (final (text, option) in _matching(
    utterance,
    [for (final label in labels) (label, true), for (final text in commands) (text, false)],
    (item) => item.$1,
    _same,
  ))
    if (option) text,
];

/// Whether all of an utterance is one of the phrases.
bool isVoicePhrase(String utterance, List<String> phrases) =>
    _matching(utterance, phrases, _itself, _same).isNotEmpty;

/// Whether one of the phrases is in an utterance, as whole words where the script has them.
bool hasVoicePhrase(String utterance, List<String> phrases) =>
    _matching(utterance, phrases, _itself, _holds).isNotEmpty;

/// Whether an utterance is nothing but phrases of the list, one or several of them after another:
/// "yes, send it".
bool isMadeOfVoicePhrases(String utterance, List<String> phrases) {
  final said = _bare(utterance);
  if (said.isEmpty) return false;
  final unspaced = _unspaced.hasMatch(said);
  List<String> units(String text) => unspaced
      ? [for (final rune in _joined(text).runes) String.fromCharCode(rune)]
      : text.split(' ');
  return _waysOf(said).any((as) {
    final words = units(as(said));
    final known = [
      for (final phrase in phrases)
        if (as(_bare(phrase)) case final text when text.isNotEmpty) units(text),
    ];
    final reached = {0};
    for (var from = 0; from < words.length; from++) {
      if (!reached.contains(from)) continue;
      for (final parts in known) {
        if (from + parts.length > words.length) continue;
        if (parts.indexed.every((p) => words[from + p.$1] == p.$2)) {
          reached.add(from + parts.length);
        }
      }
    }
    return reached.contains(words.length);
  });
}
