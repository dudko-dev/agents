// misaki's words and their parts of speech: a port to Dart of misaki-js 0.2.0's `tokenizer.js`
// (spaCy en_core_web_sm's tokenizer algorithm - spaCy 3.8, MIT, © Explosion - over its rules,
// `spacy-tokenizer.json`) and `tagger.js` (an averaged perceptron trained to reproduce spaCy's
// tags, `tagger.json`; Apache-2.0), line for line. Python's regular expressions in the rules are
// translated as misaki-js translates them ([pyRegex]) and run in Unicode mode, as there.

import 'dart:typed_data';

/// A token and the whitespace after it (a spaCy Doc's `text_with_ws`).
class WordToken {
  WordToken(this.text, [this.whitespace = '']);
  final String text;
  String whitespace;
}

/// A Python regular expression's source as misaki-js rewrites it for a JavaScript RegExp in
/// Unicode mode (`\w` and `\d` as Unicode classes, `\U` escapes, `(?u)` dropped, a `[` inside a
/// class escaped, and escapes Unicode mode refuses made plain).
String pyRegex(String src) {
  final out = StringBuffer();
  var inClass = false;
  for (var i = 0; i < src.length; i++) {
    final c = src[i];
    if (c == r'\') {
      final n = i + 1 < src.length ? src[i + 1] : '';
      i++;
      if (n == 'U') {
        final hex = src.substring(i + 1, i + 9).replaceFirst(RegExp('^0+'), '');
        out.write('\\u{${hex.isEmpty ? '0' : hex}}');
        i += 8;
      } else if (n == 'w') {
        out.write(inClass ? r'\p{L}\p{N}_' : r'[\p{L}\p{N}_]');
      } else if (n == 'W') {
        out.write(inClass ? r'\P{L}' : r'[^\p{L}\p{N}_]');
      } else if (n == 'd') {
        out.write(r'\p{Nd}');
      } else if (n == 'D') {
        out.write(r'\P{Nd}');
      } else if (RegExp('[A-Za-z0-9]').hasMatch(n)) {
        out.write('\\$n');
      } else if (r'^$\.*+?()[]{}|/'.contains(n) || (inClass && n == '-')) {
        out.write('\\$n');
      } else {
        out.write(n);
      }
      continue;
    }
    if (!inClass && c == '(' && src.startsWith('(?u)', i)) {
      i += 3;
      continue;
    }
    if (c == '[' && !inClass) {
      inClass = true;
    } else if (c == ']' && inClass) {
      inClass = false;
    } else if (c == '[' && inClass) {
      out.write(r'\[');
      continue;
    }
    out.write(c);
  }
  return out.toString();
}

final _space = RegExp(r'\s', unicode: true);

/// spaCy's tokenizer over its rules (`spacy-tokenizer.json`: prefix, suffix, infix and URL
/// expressions, special cases, special cases with affixes).
class SpacyTokenizer {
  SpacyTokenizer(Map<String, Object?> rules)
    : _prefix = RegExp(pyRegex(rules['prefix']! as String), unicode: true),
      _suffix = RegExp(pyRegex(rules['suffix']! as String), unicode: true),
      _infix = RegExp(pyRegex(rules['infix']! as String), unicode: true),
      _url = rules['url'] is String && (rules['url']! as String).isNotEmpty
          ? RegExp(pyRegex(rules['url']! as String), unicode: true)
          : null,
      _specials = {
        for (final MapEntry(:key, :value) in (rules['specials']! as Map).entries)
          key as String: [for (final o in value as List) o as String],
      } {
    for (final key in (rules['affixed']! as List).cast<String>()) {
      final seq = _span(key, false);
      if (seq.length < 2 && seq.isNotEmpty && seq[0] == key) continue;
      if (seq.isEmpty) continue;
      (_affixed[seq[0]] ??= []).add((key: key, seq: seq));
    }
  }

  final RegExp _prefix, _suffix, _infix;
  final RegExp? _url;
  final Map<String, List<String>> _specials;
  final _affixed = <String, List<({String key, List<String> seq})>>{};

  int _findPrefix(String s) {
    final m = _prefix.firstMatch(s);
    return m != null && m.start == 0 ? m[0]!.length : 0;
  }

  int _findSuffix(String s) => _suffix.firstMatch(s)?[0]!.length ?? 0;

  String _splitAffixes(
    String string,
    List<String> prefixes,
    List<String> suffixes,
    bool withSpecials,
  ) {
    var lastSize = -1;
    while (string.isNotEmpty && string.length != lastSize) {
      if (withSpecials && _specials.containsKey(string)) break;
      lastSize = string.length;
      final preLen = _findPrefix(string);
      String? prefix, minusPre;
      if (preLen > 0) {
        prefix = string.substring(0, preLen);
        minusPre = string.substring(preLen);
        if (minusPre.isNotEmpty && withSpecials && _specials.containsKey(minusPre)) {
          string = minusPre;
          prefixes.add(prefix);
          break;
        }
      }
      final sufLen = _findSuffix(string.substring(preLen));
      String? suffix, minusSuf;
      if (sufLen > 0) {
        suffix = string.substring(string.length - sufLen);
        minusSuf = string.substring(0, string.length - sufLen);
        if (minusSuf.isNotEmpty && withSpecials && _specials.containsKey(minusSuf)) {
          string = minusSuf;
          suffixes.add(suffix);
          break;
        }
      }
      if (preLen > 0 && sufLen > 0 && preLen + sufLen <= string.length) {
        string = string.substring(preLen, string.length - sufLen);
        prefixes.add(prefix!);
        suffixes.add(suffix!);
      } else if (preLen > 0) {
        string = minusPre!;
        prefixes.add(prefix!);
      } else if (sufLen > 0) {
        string = minusSuf!;
        suffixes.add(suffix!);
      }
      if (string.isNotEmpty && withSpecials && _specials.containsKey(string)) break;
    }
    return string;
  }

  void _attach(
    List<String> out,
    String string,
    List<String> prefixes,
    List<String> suffixes,
    bool withSpecials,
  ) {
    out.addAll(prefixes);
    if (string.isNotEmpty) {
      if (withSpecials && _specials.containsKey(string)) {
        out.addAll(_specials[string]!);
      } else if (_url != null && _url.hasMatch(string)) {
        out.add(string);
      } else {
        final matches = _infix.allMatches(string).toList();
        if (matches.isEmpty) {
          out.add(string);
        } else {
          var start = 0;
          for (final m in matches) {
            final s = m.start;
            final e = m.end;
            if (s == 0) continue;
            if (s != start) out.add(string.substring(start, s));
            if (s != e) out.add(string.substring(s, e));
            start = e;
          }
          if (start < string.length) out.add(string.substring(start));
        }
      }
    }
    out.addAll(suffixes.reversed);
  }

  List<String> _span(String span, [bool withSpecials = true]) {
    if (withSpecials && _specials.containsKey(span)) return [..._specials[span]!];
    final out = <String>[];
    final prefixes = <String>[];
    final suffixes = <String>[];
    final rest = _splitAffixes(span, prefixes, suffixes, withSpecials);
    _attach(out, rest, prefixes, suffixes, withSpecials);
    return out;
  }

  List<WordToken> _applySpecials(List<WordToken> tokens) {
    if (_affixed.isEmpty) return tokens;
    final matches = <({int start, int end, String key})>[];
    for (var i = 0; i < tokens.length; i++) {
      for (final a in _affixed[tokens[i].text] ?? const <({String key, List<String> seq})>[]) {
        if (i + a.seq.length > tokens.length) continue;
        var all = true;
        for (var k = 0; k < a.seq.length; k++) {
          if (tokens[i + k].text != a.seq[k]) {
            all = false;
            break;
          }
        }
        if (all) matches.add((start: i, end: i + a.seq.length, key: a.key));
      }
    }
    if (matches.isEmpty) return tokens;
    // Like spaCy's _filter_special_spans: longer and later first, no overlaps.
    stableSort(matches, (a, b) {
      final d = (a.end - a.start) - (b.end - b.start);
      return d != 0 ? d : a.start - b.start;
    });
    final seen = <int>{};
    final keep = <({int start, int end, String key})>[];
    for (var k = matches.length - 1; k >= 0; k--) {
      final m = matches[k];
      if (seen.contains(m.start) || seen.contains(m.end - 1)) continue;
      keep.add(m);
      for (var s = m.start; s < m.end; s++) {
        seen.add(s);
      }
    }
    stableSort(keep, (a, b) => a.start - b.start);
    final out = <WordToken>[];
    var i = 0;
    for (final m in keep) {
      while (i < m.start) {
        out.add(tokens[i++]);
      }
      final orths = _specials[m.key]!;
      final ws = tokens[m.end - 1].whitespace;
      for (var k = 0; k < orths.length; k++) {
        out.add(WordToken(orths[k], k == orths.length - 1 ? ws : ''));
      }
      i = m.end;
    }
    while (i < tokens.length) {
      out.add(tokens[i++]);
    }
    return out;
  }

  /// Text → tokens with the whitespace after each.
  List<WordToken> call(String text) {
    final tokens = <WordToken>[];
    void push(String span) {
      for (final t in _span(span)) {
        tokens.add(WordToken(t));
      }
    }

    if (text.isEmpty) return tokens;
    var start = 0;
    var inWs = _space.hasMatch(String.fromCharCode(text.runes.first));
    var pos = 0; // UTF-16 offset
    for (final rune in text.runes) {
      final uc = String.fromCharCode(rune);
      final ws = _space.hasMatch(uc);
      if (ws != inWs) {
        if (start < pos) push(text.substring(start, pos));
        if (uc == ' ') {
          if (tokens.isNotEmpty) tokens.last.whitespace = ' ';
          start = pos + 1;
        } else {
          start = pos;
        }
        inWs = !inWs;
      }
      pos += uc.length;
    }
    if (start < pos) {
      push(text.substring(start));
      if (text.endsWith(' ') && !inWs) tokens.last.whitespace = ' ';
    }
    return _applySpecials(tokens);
  }
}

/// Sort [list] in place keeping equal items in their order (JavaScript's sort is stable; Dart's
/// is not).
void stableSort<T>(List<T> list, int Function(T a, T b) compare) {
  final indexed = [for (var i = 0; i < list.length; i++) (i, list[i])];
  indexed.sort((a, b) {
    final c = compare(a.$2, b.$2);
    return c != 0 ? c : a.$1 - b.$1;
  });
  for (var i = 0; i < list.length; i++) {
    list[i] = indexed[i].$2;
  }
}

// ── the tagger ──

const _start = ['-START-', '-START2-'];
const _end = ['-END-', '-END2-'];

bool _isUpperChar(String c) => c != c.toLowerCase() && c == c.toUpperCase();
bool _isLowerChar(String c) => c != c.toUpperCase() && c == c.toLowerCase();
final _nd = RegExp(r'\p{Nd}', unicode: true);
final _year = RegExp(r'^\p{Nd}{4}$', unicode: true);
final _digits = RegExp(r'^[\p{Nd}.,]+$', unicode: true);
final _alnum = RegExp(r'[\p{L}\p{N}]', unicode: true);
final _currency = RegExp(r'^(?:[A-Z]{1,2})?[$£€¥₽₹₩]$', unicode: true);
final _address = RegExp(
  r'^(?:https?:\/\/|www\.)\S+$|^[^\s@]+@[^\s@]+\.[^\s@]+$',
  unicode: true,
  caseSensitive: false,
);

List<String> _chars(String s) => [for (final r in s.runes) String.fromCharCode(r)];

String _shape(String w) {
  final out = <String>[];
  for (final c in _chars(w)) {
    final s = _isUpperChar(c)
        ? 'X'
        : _isLowerChar(c)
        ? 'x'
        : _nd.hasMatch(c)
        ? 'd'
        : c;
    final n = out.length;
    if (n >= 3 && out[n - 1] == s && out[n - 2] == s && out[n - 3] == s) continue;
    out.add(s);
  }
  return out.join();
}

String _norm(String w) {
  if (_year.hasMatch(w)) return '!YEAR';
  if (_digits.hasMatch(w) && _nd.hasMatch(w)) return '!DIGITS';
  return w.toLowerCase();
}

String _tail(String s, int n) {
  final c = _chars(s);
  return c.sublist(c.length > n ? c.length - n : 0).join();
}

String _head(String s, int n) {
  final c = _chars(s);
  return c.sublist(0, c.length < n ? c.length : n).join();
}

/// The features of word [i] ([words] padded with the start and end words; [p1], [p2]: the two
/// tags before it).
List<String> tagFeatures(List<String> words, int i, String p1, String p2) {
  final j = i + 2;
  final w = words[j];
  final n = _norm(w);
  final sh = _shape(w);
  final pw1 = _norm(words[j - 1]);
  final pw2 = _norm(words[j - 2]);
  final nw1 = _norm(words[j + 1]);
  return [
    'b',
    'w $n',
    's3 ${_tail(n, 3)}',
    's2 ${_tail(n, 2)}',
    's1 ${_tail(n, 1)}', //
    'r1 ${_head(n, 1)}',
    'r2 ${_head(n, 2)}',
    'sh $sh',
    'shf $sh ${i == 0 ? 'F' : 'M'}',
    'wc $w',
    't1 $p1', 't2 $p2', 't12 $p1 $p2', 't1w $p1 $n',
    'w1 $pw1', 'w1s ${_tail(pw1, 3)}', 'w2 $pw2',
    'n1 $nw1',
    'n1s ${_tail(nw1, 3)}',
    'n1sh ${_shape(words[j + 1])}',
    'n2 ${_norm(words[j + 2])}',
    'wn1 $n $nw1', 'w1w $pw1 $n',
  ];
}

/// Part-of-speech tags (Penn Treebank, as spaCy's) from `tagger.json`.
class Tagger {
  Tagger(Map<String, Object?> model)
    : _tagdict = {
        for (final MapEntry(:key, :value) in (model['tagdict']! as Map).entries)
          key as String: value as String,
      },
      _tags = [for (final t in model['tags']! as List) t as String]..sort() {
    final index = {for (var i = 0; i < _tags.length; i++) _tags[i]: i};
    for (final MapEntry(:key, :value) in (model['weights']! as Map).entries) {
      final ws = value as Map;
      final idx = Uint8List(ws.length);
      final w = Float32List(ws.length);
      var k = 0;
      for (final MapEntry(key: t, value: v) in ws.entries) {
        idx[k] = index[t]!;
        w[k] = (v as num).toDouble();
        k++;
      }
      _weights[key as String] = (idx: idx, w: w);
    }
    for (final t in const ['.', ',', ':', '``', "''", '-LRB-', '-RRB-', 'HYPH', 'NFP', r'$', '#']) {
      final i = index[t];
      if (i != null) _punct.add(i);
    }
  }

  final Map<String, String> _tagdict;
  final List<String> _tags;
  final _weights = <String, ({Uint8List idx, Float32List w})>{};
  final _punct = <int>{};

  String _predict(List<String> feats, bool alnum) {
    final scores = Float64List(_tags.length);
    for (final f in feats) {
      final ws = _weights[f];
      if (ws == null) continue;
      for (var k = 0; k < ws.idx.length; k++) {
        scores[ws.idx[k]] += ws.w[k];
      }
    }
    var best = -1;
    for (var k = 0; k < _tags.length; k++) {
      // A word with letters or digits never gets a punctuation tag.
      if (alnum && _punct.contains(k)) continue;
      // Ties go to the later tag, as in training.
      if (best < 0 || scores[k] >= scores[best]) best = k;
    }
    return _tags[best];
  }

  // What the training books lack: currency symbols and addresses, tagged as spaCy does.
  static String? _rule(String w) {
    if (_currency.hasMatch(w)) return r'$';
    if (_address.hasMatch(w)) return 'ADD';
    return null;
  }

  /// A sentence's words → their tags.
  List<String> call(List<String> words) {
    final padded = [..._start, ...words, ..._end];
    var p1 = _start[0];
    var p2 = _start[1];
    final out = <String>[];
    for (var i = 0; i < words.length; i++) {
      final w = words[i];
      final t =
          _rule(w) ?? _tagdict[w] ?? _predict(tagFeatures(padded, i, p1, p2), _alnum.hasMatch(w));
      p2 = p1;
      p1 = t;
      out.add(t);
    }
    return out;
  }
}
