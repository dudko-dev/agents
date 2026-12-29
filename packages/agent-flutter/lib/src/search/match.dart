// Plain substring search over what a person reads (saved chats, workspace files): all on the
// device, nothing sent anywhere, no meaning guessed. Case, accents and compatibility forms (full
// width, ligatures, ß) are folded on both sides; a query of several words needs every one of them.
// Every place found is given back in the ORIGINAL text's UTF-16 offsets, on whole characters:
// folding changes lengths.

import 'dart:ui' show TextRange;

import 'package:flutter/widgets.dart' show CharacterRange;

import 'fold.g.dart';

/// Characters that draw nothing (soft hyphen, zero width, direction marks, variation
/// selectors): a text is matched without them.
bool _format(int c) =>
    c == 0xad ||
    (c >= 0x200b && c <= 0x200f) ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2060 && c <= 0x2069) ||
    (c >= 0xfe00 && c <= 0xfe0f) ||
    c == 0xfeff;

/// Accents and points: combining marks of the scripts this folds.
bool _mark(int c) =>
    (c >= 0x300 && c <= 0x36f) ||
    (c >= 0x483 && c <= 0x489) ||
    (c >= 0x591 && c <= 0x5c7 && c != 0x5be && c != 0x5c0 && c != 0x5c3 && c != 0x5c6) ||
    (c >= 0x610 && c <= 0x61a) ||
    (c >= 0x64b && c <= 0x65f) ||
    c == 0x670;

/// A mark a person leaves out when typing, after the folded letter [base] (the rules of
/// `tool/gen_search_fold.mjs`, for a text that writes a letter and its mark apart): an accent on a
/// Latin or Greek letter, a stress mark on a Cyrillic vowel and ё's dots, Arabic and Hebrew points.
bool _omitted(int c, int base) {
  if (c >= 0x300 && c <= 0x36f) {
    final latinOrGreek =
        (base >= 0x61 && base <= 0x7a) ||
        (base >= 0xdf && base <= 0x24f) ||
        (base >= 0x370 && base <= 0x3ff) ||
        (base >= 0x1e00 && base <= 0x1fff);
    if (latinOrGreek) return true;
    if (c == 0x308) return base == 0x435;
    return (c == 0x300 || c == 0x301) && 'аеиоуыэюяіє'.codeUnits.contains(base);
  }
  return (c >= 0x64b && c <= 0x65f) || c == 0x670 || (c >= 0x591 && c <= 0x5c7);
}

/// The folded code units of [source]; with [starts] and [ends], where each of them came from.
List<int> _fold(String source, [List<int>? starts, List<int>? ends]) {
  final out = <int>[];
  final length = source.length;
  var base = 0;
  var i = 0;
  while (i < length) {
    var cp = source.codeUnitAt(i);
    var n = 1;
    if (cp >= 0xd800 && cp < 0xdc00 && i + 1 < length) {
      final low = source.codeUnitAt(i + 1);
      if (low >= 0xdc00 && low < 0xe000) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        n = 2;
      }
    }
    if (cp < 0x80) {
      base = cp >= 0x41 && cp <= 0x5a ? cp + 32 : cp;
      out.add(base);
      starts?.add(i);
      ends?.add(i + n);
    } else if (_format(cp)) {
      // Nothing to match.
    } else if (_mark(cp)) {
      final last = out.isEmpty ? 0 : out.last;
      // й, ў and ї written as a letter and a mark are those letters.
      if (cp == 0x306 && (last == 0x438 || last == 0x443)) {
        out.last = last == 0x438 ? 0x439 : 0x45e;
        ends?.last = i + n;
      } else if (cp == 0x308 && last == 0x456) {
        out.last = 0x457;
        ends?.last = i + n;
      } else if (!_omitted(cp, base)) {
        out.add(cp);
        starts?.add(i);
        ends?.add(i + n);
      }
    } else {
      final folded = foldTable[cp] ?? String.fromCharCode(cp).toLowerCase();
      for (var k = 0; k < folded.length; k++) {
        out.add(folded.codeUnitAt(k));
        starts?.add(i);
        ends?.add(i + n);
      }
      if (folded.isNotEmpty) base = folded.codeUnitAt(0);
    }
    i += n;
  }
  return out;
}

/// [text] as it is matched.
String foldForSearch(String text) => String.fromCharCodes(_fold(text));

final _space = RegExp(r'\s+');

/// The most words of a query that are looked for, the longest a word is looked for, and the most
/// places marked for one word in one text.
const _maxWords = 16;
const _maxWord = 200;
const _maxPlaces = 500;

/// The words of [query] as they are looked for: folded, split at white space, each once. None:
/// there is nothing to search.
List<String> searchWords(String query) {
  final head = query.length > _maxWords * _maxWord
      ? query.substring(0, _maxWords * _maxWord)
      : query;
  return {
    for (final w in foldForSearch(head).split(_space))
      if (w.isNotEmpty) w.length > _maxWord ? w.substring(0, _maxWord) : w,
  }.take(_maxWords).toList();
}

/// Which of [words] the folded text has: one flag per word.
List<bool> wordsIn(String folded, List<String> words) => [
  for (final w in words) folded.contains(w),
];

/// Where [words] are in [text]: ranges of the original text, in order, never overlapping, each
/// on whole characters (an accent, an emoji's parts stay together). A word that is not there has
/// none (whether all are there is [wordsIn]'s question).
List<TextRange> matchRanges(String text, List<String> words) {
  final starts = <int>[];
  final ends = <int>[];
  final folded = String.fromCharCodes(_fold(text, starts, ends));
  final found = <TextRange>[];
  for (final w in words) {
    if (w.isEmpty) continue;
    var places = 0;
    for (var at = folded.indexOf(w); at >= 0; at = folded.indexOf(w, at + w.length)) {
      final whole = CharacterRange.at(text, starts[at], ends[at + w.length - 1]);
      found.add(
        TextRange(
          start: whole.stringBeforeLength,
          end: whole.stringBeforeLength + whole.current.length,
        ),
      );
      if (++places == _maxPlaces) break;
    }
  }
  if (found.length < 2) return found;
  found.sort((a, b) => a.start != b.start ? a.start - b.start : a.end - b.end);
  final merged = <TextRange>[found.first];
  for (final r in found.skip(1)) {
    final last = merged.last;
    if (r.start < last.end) {
      if (r.end > last.end) merged.last = TextRange(start: last.start, end: r.end);
    } else {
      merged.add(r);
    }
  }
  return merged;
}

/// The ranges of [text] where [words] are, when every word is there; else null.
List<TextRange>? findAll(String text, List<String> words) {
  if (words.isEmpty) return null;
  final folded = foldForSearch(text);
  if (words.any((w) => !folded.contains(w))) return null;
  return matchRanges(text, words);
}

/// One line of a text around a match, and where in that line the matches are.
class SearchSnippet {
  const SearchSnippet(this.text, [this.ranges = const []]);
  final String text;
  final List<TextRange> ranges;

  @override
  bool operator ==(Object other) =>
      other is SearchSnippet && other.text == text && _sameRanges(other.ranges, ranges);

  @override
  int get hashCode => Object.hash(text, Object.hashAll(ranges));
}

bool _sameRanges(List<TextRange> a, List<TextRange> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}

bool _isSpace(int c) =>
    c == 0x20 || (c >= 0x09 && c <= 0x0d) || c == 0xa0 || c == 0x2028 || c == 0x2029 || c == 0x3000;

/// What a snippet leaves out: controls, and the marks that would reorder the line.
bool _hidden(int c) =>
    c < 0x20 ||
    (c >= 0x7f && c <= 0x9f) ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2066 && c <= 0x2069);

/// The line a result shows of [text]: from about [before] characters ahead of the first of
/// [ranges] to about [length] in all, cut at a space where there is one and never inside a
/// character, '…' where cut; a run of white space (lines, tabs) is one space.
SearchSnippet snippetOf(String text, List<TextRange> ranges, {int before = 24, int length = 96}) {
  final first = ranges.isEmpty ? const TextRange(start: 0, end: 0) : ranges.first;
  var start = first.start - before;
  if (start <= 0) {
    start = 0;
  } else {
    // Forward to after the next space, when that is still ahead of the match.
    for (var i = start; i < first.start; i++) {
      if (_isSpace(text.codeUnitAt(i))) {
        start = i + 1;
        break;
      }
    }
  }
  var end = start + length;
  // The match itself whole (a long word), and a little after it.
  if (end < first.end + 12) end = first.end + 12;
  if (end >= text.length) {
    end = text.length;
  } else {
    for (var i = end; i > first.end; i--) {
      if (_isSpace(text.codeUnitAt(i))) {
        end = i;
        break;
      }
    }
  }
  if (start < end) {
    final window = CharacterRange.at(text, start, end);
    start = window.stringBeforeLength;
    end = start + window.current.length;
  }

  // The window on one line: where each of its offsets lands.
  final out = <int>[];
  final at = List<int>.filled(end - start + 1, 0);
  var space = false;
  for (var i = start; i < end; i++) {
    final c = text.codeUnitAt(i);
    if (_isSpace(c)) {
      space = out.isNotEmpty;
      at[i - start] = out.length;
    } else if (_hidden(c)) {
      at[i - start] = out.length;
    } else {
      if (space) out.add(0x20);
      space = false;
      at[i - start] = out.length;
      out.add(c);
    }
  }
  at[end - start] = out.length;
  final head = start > 0 ? '…' : '';
  final tail = end < text.length ? '…' : '';
  final moved = <TextRange>[];
  for (final r in ranges) {
    if (r.end <= start || r.start >= end) continue;
    final a = at[(r.start < start ? start : r.start) - start];
    final b = at[(r.end > end ? end : r.end) - start];
    if (b > a) moved.add(TextRange(start: a + head.length, end: b + head.length));
  }
  return SearchSnippet('$head${String.fromCharCodes(out)}$tail', moved);
}
