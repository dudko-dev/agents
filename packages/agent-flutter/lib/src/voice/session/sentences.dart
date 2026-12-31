// A streamed answer cut into sentences, so that the first one is spoken while the rest is still
// being written: a port of agent-web-ui's `voice/sentences.ts`. Pure, and linear in the length of
// the text.
//
// The pieces joined are the text itself (but for blanks at its end), so "what was spoken" can be
// said in the answer's own characters. The text is Markdown: a line break ends a piece, and a
// fenced code block is a piece of its own (`speakableText` makes nothing of it).

import 'dart:math' as math;

/// Stops written with no blank after them.
const _wideStops = '。！？｡';

/// Stops that end a sentence only before a blank.
const _stops = '.!?…؟۔।॥';

/// What may stand between a stop and the blank: closing quotes and brackets, Markdown's marks.
const _closers = '"\'”’»)]}*_~`」』）】》〉］';

/// What may stand between the blank and the next word.
const _openers = '"\'“‘„«([{*_~`¿¡—–-';

/// How far past a stop the next word is looked for.
const _lookahead = 48;

/// A name or a word always follows: the stop is never the end - unless a number stands before.
final _titles =
    ('mr mrs ms dr prof st gen col lt capt sgt rev hon vs cf viz им ул просп пл пер наб гр акад '
            'проф доц напр см тов гос')
        .split(' ')
        .toSet();

/// The stop belongs to the word when a number follows (`No. 5`, `рис. 2`); else it may be the end.
final _beforeNumber =
    ('no nos p pp fig figs vol ch sec eq art approx ca jan feb mar apr jun jul aug sep sept oct '
            'nov dec стр рис гл табл ст илл разд кв корп тел ок ср п дек янв фев авг сент окт нояб')
        .split(' ')
        .toSet();

final _blank = RegExp(r'\s');
final _notBlank = RegExp(r'\S');
final _wordChar = RegExp(r'[\p{L}\p{N}.]', unicode: true);
final _digits = RegExp(r'^\d+$');
final _listStart = RegExp(r'(^|\n)[ \t>]*$');
final _number = RegExp(r'\p{N}', unicode: true);
final _numberBefore = RegExp(r'\p{N}\s*$', unicode: true);
final _oneLetter = RegExp(r'^\p{L}$', unicode: true);
final _letterBefore = RegExp(r'(^|[^\p{L}])\p{L}\.\s*$', unicode: true);
final _dotted = RegExp(r'^(\p{L}\.)+\p{L}$', unicode: true);
final _dottedEnd = RegExp(r'^(т\.[дп]|[ap]\.m)$');
final _lower = RegExp(r'\p{Ll}', unicode: true);
final _fence = RegExp(r'^[ \t]*(`{3,}|~{3,})');
final _maybeFence = RegExp(r'^[ \t]*[`~]{0,2}$');
final _lastWord = RegExp(r'\s\S*$');
final _lastWide = RegExp(r'[、，；：][^、，；：]*$');
const _clauses = [', ', '; ', ': ', ' - ', ' — '];

bool _isBlank(String c) => _blank.hasMatch(c);

/// The character (a whole code point) at [at].
String _characterAt(String text, int at) {
  final a = text.codeUnitAt(at);
  if (a >= 0xd800 && a < 0xdc00 && at + 1 < text.length) {
    final b = text.codeUnitAt(at + 1);
    if (b >= 0xdc00 && b < 0xe000) return text.substring(at, at + 2);
  }
  return text[at];
}

/// Whether the `.` at [at] belongs to the word before it. [next] is the next word's first letter.
bool _isAbbreviation(String text, int at, String next) {
  var from = at;
  while (from > 0 && at - from < 16 && _wordChar.hasMatch(text[from - 1])) {
    from--;
  }
  final word = text.substring(from, at);
  if (word.isEmpty) return false;
  final before = text.substring(math.max(0, from - 12), from);
  // `1. First`: a list's marker, at the start of a line.
  if (_digits.hasMatch(word)) {
    return _listStart.hasMatch(text.substring(math.max(0, from - 24), from));
  }
  final number = _number.hasMatch(next);
  final afterNumber = _numberBefore.hasMatch(before);
  final low = word.toLowerCase();
  if (_oneLetter.hasMatch(word)) {
    // An initial (`J. Smith`), `г. Москва`, `д. 5` - but `в 2024 г. Потом`, `и т. д. Потом`.
    if (afterNumber && !number) return false;
    return !(word == low && _letterBefore.hasMatch(before));
  }
  // `т.д.`, `т.п.`, `p.m.`, `a.m.` end a sentence before a capital; `т.е.`, `U.S.`, `e.g.` do not.
  if (_dotted.hasMatch(word)) return number || !_dottedEnd.hasMatch(low);
  if (_beforeNumber.contains(low)) return number;
  return _titles.contains(low) && !afterNumber;
}

/// Whether the stop at [at] ends a sentence, and the index just after it (the stops and closers
/// that follow with it); null while the text does not say yet.
({int to, bool ends})? _sentenceEnd(String text, int at) {
  var i = at + 1;
  // The whole run of stops is passed: none of its stops is looked at again.
  var wide = _wideStops.contains(text[at]);
  while (i < text.length && (_stops.contains(text[i]) || _wideStops.contains(text[i]))) {
    wide = wide || _wideStops.contains(text[i]);
    i++;
  }
  while (i < text.length && _closers.contains(text[i])) {
    i++;
  }
  // Dots without end are no sentence (and are not waited for).
  if (i - at >= _lookahead) return (to: i, ends: false);
  if (i >= text.length) return null;
  if (wide) return (to: i, ends: true);
  if (!_isBlank(text[i])) return (to: i, ends: false);
  // The next word: in lower case, the sentence goes on (`"Really?" he asked`, `approx. five`).
  var j = i;
  while (j < text.length &&
      j - i < _lookahead &&
      (_isBlank(text[j]) || _openers.contains(text[j]))) {
    if (text[j] == '\n') return (to: i, ends: true);
    j++;
  }
  if (j - i >= _lookahead) return (to: i, ends: true);
  if (j >= text.length) return null;
  final next = _characterAt(text, j);
  if (_lower.hasMatch(next)) return (to: i, ends: false);
  if (text[at] == '.' && text[at + 1] != '.' && _isAbbreviation(text, at, next)) {
    return (to: i, ends: false);
  }
  return (to: i, ends: true);
}

/// Cuts a stream into sentences (`createSentenceSegmenter`).
class SentenceSegmenter {
  /// A sentence longer than [maxChars] is cut after a comma or a word.
  SentenceSegmenter({int maxChars = 300}) : _max = math.max(20, maxChars);
  final int _max;
  var _text = '';

  /// Looked at so far.
  var _at = 0;
  var _lineStart = true;
  String? _open;

  /// Where the words of the piece being built begin; -1 while it is blanks only.
  var _begin = -1;

  /// Blanks that wait for words, and in a code block its lines already read; and the chunks of a
  /// line of it not ended yet. Kept apart, so that a long run of them is not looked at (or copied)
  /// again with every chunk.
  var _kept = <String>[];
  var _parked = <String>[];

  /// Take the next piece of the stream; the sentences it completed.
  List<String> push(String chunk) {
    // Inside a code block only the end of a line can matter.
    if (_open != null && !chunk.contains('\n')) {
      _parked.add(chunk);
      return [];
    }
    _text = _text + _parked.join() + chunk;
    _parked = [];
    return _scan(false);
  }

  /// The stream has ended: what is left. The segmenter then starts anew.
  List<String> flush() {
    _text += _parked.join();
    _parked = [];
    final out = _scan(true);
    if (_begin >= 0) out.add(_kept.join() + _text);
    _kept = [];
    _text = '';
    _at = 0;
    _lineStart = true;
    _open = null;
    _begin = -1;
    return out;
  }

  List<String> _scan(bool ended) {
    final text = _text;
    final out = <String>[];
    // Where the piece being built starts.
    var from = 0;
    void cut(int to) {
      // Blanks alone wait for the words after them.
      if (_begin < 0) return;
      out.add(_kept.join() + text.substring(from, to));
      _kept = [];
      from = to;
      _begin = -1;
    }

    while (_at < text.length) {
      final fence = _open;
      if (fence != null || _lineStart) {
        final end = text.indexOf('\n', _at);
        final line = end < 0 ? text.substring(_at) : text.substring(_at, end);
        if (fence != null) {
          // Inside a code block: line by line, to the line that closes it.
          if (end < 0 && !ended) break;
          final close = _fence.firstMatch(line)?[1];
          _at = end < 0 ? text.length : end + 1;
          if (close != null && close[0] == fence[0] && close.length >= fence.length) {
            _open = null;
            _lineStart = true;
            cut(_at);
          }
          continue;
        }
        final open = _fence.firstMatch(line)?[1];
        // Not known yet whether the line opens a block.
        if (open == null && end < 0 && !ended && line.length < 16 && _maybeFence.hasMatch(line)) {
          break;
        }
        _lineStart = false;
        if (open != null) {
          // The marker is read whole (it may still grow).
          if (end < 0 && !ended && line.length < 16) {
            _lineStart = true;
            break;
          }
          cut(_at);
          _open = open;
          _begin = _at;
          _at = end < 0 ? text.length : end + 1;
          continue;
        }
      }
      final c = text[_at];
      if (_begin < 0 && !_isBlank(c)) _begin = _at;
      if (c == '\n') {
        _at++;
        _lineStart = true;
        cut(_at);
        continue;
      }
      if (_stops.contains(c) || _wideStops.contains(c)) {
        final end = _sentenceEnd(text, _at);
        if (end == null) {
          if (!ended) break;
          _at = text.length;
          continue;
        }
        _at = end.to;
        if (end.ends) {
          cut(_at);
          continue;
        }
      } else {
        _at++;
      }
      if (_begin >= 0 && _at - _begin >= _max) {
        final piece = text.substring(_begin, _at);
        final clause = _clauses.map(piece.lastIndexOf).reduce(math.max);
        final last = clause >= _max / 3
            ? clause
            : math.max(piece.indexOf(_lastWord), piece.indexOf(_lastWide));
        // Never inside a surrogate pair.
        final tail = piece.codeUnitAt(piece.length - 1);
        final whole = tail >= 0xd800 && tail < 0xdc00 ? _at - 1 : _at;
        final to = last > 0 ? _begin + last + 1 : whole;
        cut(to);
        final rest = text.substring(to, _at).indexOf(_notBlank);
        if (rest >= 0) _begin = to + rest;
      }
    }
    if (_open != null || _begin < 0) {
      if (_at > from) _kept.add(text.substring(from, _at));
      from = _at;
      if (_open != null) _begin = _at;
    }
    _text = text.substring(from);
    _at -= from;
    if (_begin >= 0) _begin -= from;
    return out;
  }
}
