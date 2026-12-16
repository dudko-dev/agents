// Phonon's tokenizer, as the APP runs it: its `tokenizer.json` read by transformers.js 4.3.2
// (`@huggingface/tokenizers` 0.2.0) with the app's one change - the byte fallback the library does
// not apply (`phonon.ts`'s `withByteFallback`): a piece missing from the vocabulary becomes its
// `<0xXX>` byte pieces when all of them are there. The library's steps, one for one:
//
// 1. the normalizer: the file's Sequence of Replace (a string, or a regular expression rewritten
//    as the library rewrites Oniguruma's for JavaScript - [onigurumaToJs]), Strip and Prepend
//    steps, in order;
// 2. Metaspace: spaces become `▁`, one `▁` in front unless there is one (the library does not
//    split there);
// 3. Unigram: the best path through the vocabulary's pieces (Viterbi; a character no piece starts
//    with is `<unk>` at the lowest score less 10), the byte fallback, consecutive unknown pieces
//    fused; no special tokens added.
//
// Held to the app's own ids by `test/fixtures/tts_phonon_tokens.json` (`tool/gen_tts.mjs`).

import 'dart:convert';

import '../search/device/nfkc.dart' show nfkd;

/// A regular expression of a `tokenizer.json` (Oniguruma's syntax) as the library rewrites it for
/// a JavaScript RegExp in Unicode mode - what the pinned file needs: `\s` / `\S` as the White_Space
/// property, `^` / `$` outside a class as a line's start / end.
String onigurumaToJs(String re) {
  final out = StringBuffer();
  var inClass = false;
  for (var i = 0; i < re.length; i++) {
    final c = re[i];
    if (c == r'\' && i + 1 < re.length) {
      final n = re[i + 1];
      i++;
      if (n == 's') {
        out.write(r'\p{White_Space}');
      } else if (n == 'S') {
        out.write(r'\P{White_Space}');
      } else {
        out
          ..write(c)
          ..write(n);
      }
      continue;
    }
    if (inClass) {
      if (c == ']') inClass = false;
      out.write(c);
      continue;
    }
    if (c == '[') {
      inClass = true;
      out.write(c);
      // A `]` or `^]` right after the opening is a literal, not the end.
      if (i + 1 < re.length && re[i + 1] == '^') {
        out.write('^');
        i++;
      }
      if (i + 1 < re.length && re[i + 1] == ']') {
        out.write(']');
        i++;
      }
      continue;
    }
    if (c == '^') {
      out.write(r'(?:(?<![\s\S])|(?<=\n))');
    } else if (c == r'$') {
      out.write(r'(?:(?=\n)|(?![\s\S]))');
    } else {
      out.write(c);
    }
  }
  return out.toString();
}

/// One step of a normalizer.
sealed class NormalizerStep {
  String apply(String text);
}

class _Replace extends NormalizerStep {
  _Replace(this.pattern, this.content);
  final Pattern pattern;
  final String content;
  @override
  String apply(String text) => text.replaceAll(pattern, content);
}

class _Strip extends NormalizerStep {
  _Strip(this.left, this.right);
  final bool left, right;
  @override
  String apply(String text) => left && right
      ? text.trim()
      : right
      ? (left ? text.trimLeft() : text).trimRight()
      : (left ? text.trimLeft() : text);
}

class _Nfkd extends NormalizerStep {
  @override
  String apply(String text) => nfkd(text);
}

class _Prepend extends NormalizerStep {
  _Prepend(this.prefix);
  final String prefix;
  @override
  String apply(String text) => '$prefix$text';
}

/// A `tokenizer.json`'s normalizer as the library applies it: Sequence, Replace (a string, or a
/// regular expression rewritten by [onigurumaToJs]), NFKD, Strip and Prepend, in order. Anything
/// else refused.
List<NormalizerStep> normalizerSteps(Object? normalizer) {
  final steps = <NormalizerStep>[];
  void add(Object? n) {
    if (n == null) return;
    if (n is! Map) throw const FormatException('a broken normalizer');
    switch (n['type']) {
      case 'Sequence':
        for (final s in n['normalizers'] as List) {
          add(s);
        }
      case 'Replace':
        final p = n['pattern'] as Map;
        final content = n['content'] as String? ?? '';
        if (p['Regex'] is String) {
          steps.add(_Replace(RegExp(onigurumaToJs(p['Regex'] as String), unicode: true), content));
        } else if (p['String'] is String) {
          steps.add(_Replace(p['String'] as String, content));
        } else {
          throw const FormatException('a broken pattern');
        }
      case 'Strip':
        steps.add(_Strip(n['strip_left'] == true, n['strip_right'] == true));
      case 'NFKD':
        steps.add(_Nfkd());
      case 'Prepend':
        steps.add(_Prepend(n['prepend'] as String));
      default:
        throw FormatException('a normalizer not handled: ${n['type']}');
    }
  }

  add(normalizer);
  return steps;
}

/// The text after [steps].
String applySteps(List<NormalizerStep> steps, String text) {
  var t = text;
  for (final s in steps) {
    t = s.apply(t);
  }
  return t;
}

class PhononTokenizer {
  PhononTokenizer._(this._steps, this._ids, this._scores, this._unk, this._unkScore, this._maxLen);

  /// From `tokenizer.json` as decoded: its normalizer, its Unigram vocabulary (`[piece, score]`,
  /// the id its index) and `unk_id`. Anything else refused.
  factory PhononTokenizer.fromJson(Map<String, Object?> json) {
    final model = json['model'];
    if (model is! Map || model['type'] != 'Unigram' || model['unk_id'] is! int) {
      throw const FormatException('not a Unigram tokenizer');
    }
    final pre = json['pre_tokenizer'];
    if (pre is! Map || pre['type'] != 'Metaspace' || (pre['replacement'] ?? '▁') != '▁') {
      throw const FormatException('not its pre-tokenizer');
    }
    final steps = normalizerSteps(json['normalizer']);
    final vocab = model['vocab'];
    if (vocab is! List || vocab.isEmpty) throw const FormatException('no vocabulary');
    final ids = <String, int>{};
    final scores = <double>[];
    for (var i = 0; i < vocab.length; i++) {
      final row = vocab[i];
      if (row is! List || row.length != 2 || row[0] is! String || row[1] is! num) {
        throw const FormatException('a broken vocabulary row');
      }
      ids[row[0] as String] = i;
      scores.add((row[1] as num).toDouble());
    }
    final unk = model['unk_id'] as int;
    final minScore = scores.reduce((a, b) => a < b ? a : b);
    final maxLen = ids.keys.fold(0, (n, p) {
      final l = p.runes.length;
      return l > n ? l : n;
    });
    return PhononTokenizer._(steps, ids, scores, unk, minScore - 10, maxLen);
  }

  /// From the file's bytes.
  factory PhononTokenizer.fromBytes(List<int> bytes) =>
      PhononTokenizer.fromJson(jsonDecode(utf8.decode(bytes)) as Map<String, Object?>);

  final List<NormalizerStep> _steps;
  final Map<String, int> _ids;
  final List<double> _scores;
  final int _unk;
  final double _unkScore;
  final int _maxLen;

  /// The vocabulary's piece of [id] starts a word (`▁`).
  bool wordStart(int id) {
    // The ids map pieces → ids; the reverse is built once.
    _pieces ??= {for (final e in _ids.entries) e.value: e.key};
    return _pieces![id]?.startsWith('▁') ?? false;
  }

  Map<int, String>? _pieces;

  /// The text after the normalizer.
  String normalized(String text) {
    var t = text;
    for (final s in _steps) {
      t = s.apply(t);
    }
    return t;
  }

  /// [text]'s ids, no special tokens.
  List<int> encode(String text) {
    // Metaspace: spaces as `▁`, one in front.
    var t = normalized(text).replaceAll(' ', '▁');
    if (!t.startsWith('▁')) t = '▁$t';
    final pieces = _fuseUnknown(_byteFallback(_unigram(t)));
    return [for (final p in pieces) _ids[p] ?? _unk];
  }

  List<String> _byteFallback(List<String> pieces) => [
    for (final piece in pieces)
      if (_ids.containsKey(piece))
        piece
      else
        ...() {
          final bytes = [
            for (final b in utf8.encode(piece))
              '<0x${b.toRadixString(16).toUpperCase().padLeft(2, '0')}>',
          ];
          return bytes.every(_ids.containsKey) ? bytes : [piece];
        }(),
  ];

  /// The best path through the pieces (the library's `TokenLattice` Viterbi, ties to the first).
  List<String> _unigram(String segment) {
    final chars = segment.runes.toList();
    final n = chars.length;
    final begin = <int>[0, n];
    final length = <int>[0, 0];
    final score = <double>[0, 0];
    final beginsAt = List.generate(n + 1, (_) => <int>[]);
    final endsAt = List.generate(n + 1, (_) => <int>[]);
    beginsAt[n].add(1);
    endsAt[0].add(0);
    void insert(int pos, int len, double s) {
      final id = begin.length;
      begin.add(pos);
      length.add(len);
      score.add(s);
      beginsAt[pos].add(id);
      endsAt[pos + len].add(id);
    }

    for (var pos = 0; pos < n; pos++) {
      var single = false;
      final most = n - pos < _maxLen ? n - pos : _maxLen;
      for (var len = 1; len <= most; len++) {
        final id = _ids[String.fromCharCodes(chars, pos, pos + len)];
        if (id == null) continue;
        insert(pos, len, id == _unk ? _unkScore : _scores[id]);
        if (len == 1) single = true;
      }
      if (!single) insert(pos, 1, _unkScore);
    }

    final prev = List<int>.filled(begin.length, -1);
    final best = List<double>.filled(begin.length, 0);
    for (var pos = 0; pos <= n; pos++) {
      for (final r in beginsAt[pos]) {
        var bestScore = 0.0;
        var bestNode = -1;
        for (final l in endsAt[pos]) {
          final s = best[l] + score[r];
          if (bestNode == -1 || s > bestScore) {
            bestNode = l;
            bestScore = s;
          }
        }
        if (bestNode == -1) return const [];
        prev[r] = bestNode;
        best[r] = bestScore;
      }
    }
    final path = <String>[];
    for (var node = prev[1]; node > 0; node = prev[node]) {
      path.add(String.fromCharCodes(chars, begin[node], begin[node] + length[node]));
    }
    return path.reversed.toList();
  }

  /// Consecutive unknown pieces as one (the library's `fuse_unk`).
  List<String> _fuseUnknown(List<String> pieces) {
    bool unknown(String p) => (_ids[p] ?? _unk) == _unk;
    final out = <String>[];
    var i = 0;
    while (i < pieces.length) {
      out.add(pieces[i]);
      if (!unknown(pieces[i])) {
        i++;
        continue;
      }
      while (++i < pieces.length && unknown(pieces[i])) {
        if (_ids[out.last] != _unk) out[out.length - 1] += pieces[i];
      }
    }
    return out;
  }
}
