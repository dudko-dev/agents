// multilingual-e5-small's tokenizer (XLM-RoBERTa's SentencePiece Unigram), as the APP runs it: its
// `tokenizer.json` read by transformers.js (`@huggingface/tokenizers`), whose steps this follows
// one for one, so that the same text gives the same ids - held to the app's own output by
// `test/fixtures/e5_tokenizer.json` (`tool/gen_e5.mjs`):
//
// 1. the special tokens (`<s>`, `<pad>`, `</s>`, `<unk>`, `<mask>`) split out of the raw text,
//    longest first;
// 2. each other part normalised as the JS `Precompiled` normaliser does (control characters
//    removed, the spaces and separators it lists made a space, NFKC - around U+FF5E, part by
//    part), then runs of spaces made one;
// 3. Metaspace: spaces become `▁`, and one `▁` in front unless there is one;
// 4. Unigram: the best path through the vocabulary's pieces (Viterbi; a character no piece starts
//    with is `<unk>` at the lowest score less 10), consecutive unknown pieces fused;
// 5. `<s>` … `</s>` around it, cut at 512 ids as the pipeline truncates (the tail goes, `</s>`
//    with it).

import 'nfkc.dart';

/// The model reads this many ids at most.
const e5MaxIds = 512;

const _bos = 0, _eos = 2, _unk = 3;

/// The tokenizer's special tokens, as `tokenizer.json`'s `added_tokens` (none normalised, none
/// stripped).
const e5SpecialTokens = {'<s>': 0, '<pad>': 1, '</s>': 2, '<unk>': 3, '<mask>': 250001};

/// The id that pads a batch (`<pad>`).
const e5PadId = 1;

class E5Tokenizer {
  /// A tokenizer of [pieces] (each piece's id and score; the vocabulary's lowest score is
  /// [minScore], the unknown piece's score is 10 below it).
  E5Tokenizer({required Map<String, ({int id, double score})> pieces, required double minScore})
    : _pieces = pieces,
      _unkScore = minScore - 10,
      _maxLen = pieces.keys.fold(0, (n, p) {
        final l = p.runes.length;
        return l > n ? l : n;
      });

  /// From `tokenizer.json` as decoded: its Unigram vocabulary (`model.vocab`: `[piece, score]`,
  /// the id its index).
  factory E5Tokenizer.fromJson(Map<String, Object?> json) {
    final model = json['model'];
    if (model is! Map || model['type'] != 'Unigram' || model['unk_id'] != _unk) {
      throw const FormatException('not the e5 tokenizer');
    }
    final vocab = model['vocab'];
    if (vocab is! List || vocab.isEmpty) throw const FormatException('no vocabulary');
    final pieces = <String, ({int id, double score})>{};
    var minScore = double.infinity;
    for (var i = 0; i < vocab.length; i++) {
      final row = vocab[i];
      if (row is! List || row.length != 2 || row[0] is! String || row[1] is! num) {
        throw const FormatException('a broken vocabulary row');
      }
      final score = (row[1] as num).toDouble();
      if (score < minScore) minScore = score;
      // A piece listed twice keeps its last id (the JS Map does).
      pieces[row[0] as String] = (id: i, score: score);
    }
    return E5Tokenizer(pieces: pieces, minScore: minScore);
  }

  final Map<String, ({int id, double score})> _pieces;
  final double _unkScore;
  final int _maxLen;

  /// [text]'s ids, `<s>` … `</s>` around them, at most [e5MaxIds].
  List<int> encode(String text) {
    final ids = <int>[_bos];
    for (final section in _splitSpecial(text)) {
      final special = e5SpecialTokens[section];
      if (special != null) {
        ids.add(special);
        continue;
      }
      final normal = _normalize(section);
      if (normal.isEmpty) continue;
      // Metaspace.
      var segment = normal.replaceAll(' ', '▁');
      if (!segment.startsWith('▁')) segment = '▁$segment';
      for (final piece in _fuseUnknown(_unigram(segment))) {
        ids.add(e5SpecialTokens[piece] ?? _pieces[piece]?.id ?? _unk);
      }
    }
    ids.add(_eos);
    return ids.length > e5MaxIds ? ids.sublist(0, e5MaxIds) : ids;
  }

  /// The raw text in parts, each special token its own part (the longest that matches first;
  /// by UTF-16 unit, as the JS splitter walks).
  static List<String> _splitSpecial(String text) {
    final out = <String>[];
    var start = 0;
    var i = 0;
    while (i < text.length) {
      String? match;
      for (final t in e5SpecialTokens.keys) {
        if (text.startsWith(t, i) && (match == null || t.length > match.length)) match = t;
      }
      if (match != null) {
        if (i > start) out.add(text.substring(start, i));
        out.add(match);
        i += match.length;
        start = i;
      } else {
        i++;
      }
    }
    if (start < text.length) out.add(text.substring(start));
    return out;
  }

  static final _removed = RegExp('[\u0001-\u0008\u000B\u000E-\u001F\u007F\u008F\u009F]');
  static final _spaced = RegExp('[\u0009\u000A\u000C\u000D   -‏    ▁　﻿�]');
  static final _spaces = RegExp(' {2,}');

  static String _normalize(String text) {
    var t = text.replaceAll(_removed, '').replaceAll(_spaced, ' ');
    t = t.contains('～') ? t.split('～').map(nfkc).join('～') : nfkc(t);
    return t.replaceAll(_spaces, ' ');
  }

  /// The best path through the pieces (the JS `TokenLattice`'s Viterbi, ties to the first).
  List<String> _unigram(String segment) {
    final chars = segment.runes.toList();
    final n = chars.length;
    // Nodes: begin, length, score. Node 0 is the start (ends at 0), node 1 the end (begins at n).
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
        final p = _pieces[String.fromCharCodes(chars, pos, pos + len)];
        if (p == null) continue;
        insert(pos, len, p.id == _unk ? _unkScore : p.score);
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

  /// Consecutive unknown pieces as one (the JS `fuse_unk`).
  List<String> _fuseUnknown(List<String> pieces) {
    bool unknown(String p) => (_pieces[p]?.id ?? _unk) == _unk;
    final out = <String>[];
    var i = 0;
    while (i < pieces.length) {
      out.add(pieces[i]);
      if (!unknown(pieces[i])) {
        i++;
        continue;
      }
      while (++i < pieces.length && unknown(pieces[i])) {
        // The JS checks the fused piece's id is not `<unk>`'s own: true for any piece not in the
        // vocabulary, so it always fuses - except after the literal piece "<unk>".
        if (_pieces[out.last]?.id != _unk) out[out.length - 1] += pieces[i];
      }
    }
    return out;
  }
}
