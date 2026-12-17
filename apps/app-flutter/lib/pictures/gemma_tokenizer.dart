// SANA-Sprint's text encoder reads Gemma 2's tokens: its `tokenizer.json` (the original
// repository's, pinned with the model) as transformers.js reads it in the web app
// (`PreTrainedTokenizer`, `encode(text, {add_special_tokens: false})`), ported:
//
// - the added tokens first (`\n`, runs of `\n` and of `▁`, `<bos>`...): a piece of the text that
//   is one of them, longest first, is that token - never normalized or merged;
// - the rest normalized as Gemma's normalizer says (every space → `▁`, nothing prepended), split
//   on spaces by its pre-tokenizer (none are left: the whole piece is one word);
// - BPE over the word's characters by the merges' ranks (the lowest first, leftmost of equals);
// - a piece not in the vocabulary as its UTF-8 bytes (`<0xNN>`, byte fallback), else `<unk>`.
//
// Held to transformers.js by `test/fixtures/sana_tokens.json` (`tool/gen_pictures.mjs --model`).

import 'dart:convert';
import 'dart:typed_data';

class GemmaTokenizer {
  GemmaTokenizer._(this._vocab, this._ranks, this._added, this._unk);

  /// From a `tokenizer.json` of Gemma's shape (a BPE model with byte fallback).
  factory GemmaTokenizer.fromJson(Map<String, Object?> json) {
    final model = json['model'] as Map<String, Object?>;
    if (model['type'] != 'BPE' || model['byte_fallback'] != true) {
      throw const FormatException('not a byte-fallback BPE tokenizer');
    }
    final normalizer = json['normalizer'] as Map<String, Object?>?;
    if (normalizer?['type'] != 'Replace' || normalizer?['content'] != '\u2581') {
      throw const FormatException('not Gemma\'s normalizer');
    }
    final vocab = <String, int>{
      for (final MapEntry(:key, :value) in (model['vocab'] as Map).entries)
        key as String: (value as num).toInt(),
    };
    final ranks = <String, int>{};
    var rank = 0;
    for (final m in model['merges'] as List) {
      final (a, b) = m is List
          ? (m[0] as String, m[1] as String)
          : switch ((m as String).split(' ')) {
              [final a, final b] => (a, b),
              _ => throw const FormatException('not a merge'),
            };
      ranks.putIfAbsent('$a\u0000$b', () => rank);
      rank++;
    }
    final added = <String, int>{
      for (final t in json['added_tokens'] as List? ?? const [])
        (t as Map)['content'] as String: (t['id'] as num).toInt(),
    };
    final unk = vocab[model['unk_token'] as String? ?? '<unk>'] ?? 3;
    return GemmaTokenizer._(vocab, ranks, added, unk);
  }

  factory GemmaTokenizer.fromBytes(Uint8List bytes) =>
      GemmaTokenizer.fromJson(jsonDecode(utf8.decode(bytes)) as Map<String, Object?>);

  final Map<String, int> _vocab;
  final Map<String, int> _ranks;
  final Map<String, int> _added;
  final int _unk;
  late final List<String> _addedLongestFirst = _added.keys.toList()
    ..sort((a, b) => b.length.compareTo(a.length));

  /// The ids of [text], no `<bos>` (the pipeline adds it).
  List<int> encode(String text) {
    final out = <int>[];
    final plain = StringBuffer();
    void flush() {
      if (plain.isEmpty) return;
      _word(plain.toString().replaceAll(' ', '\u2581'), out);
      plain.clear();
    }

    var i = 0;
    outer:
    while (i < text.length) {
      for (final t in _addedLongestFirst) {
        if (t.isNotEmpty && text.startsWith(t, i)) {
          flush();
          out.add(_added[t]!);
          i += t.length;
          continue outer;
        }
      }
      plain.writeCharCode(text.codeUnitAt(i));
      i++;
    }
    flush();
    return out;
  }

  int? _rank(String a, String b) => _ranks['$a\u0000$b'];

  void _word(String word, List<int> out) {
    final symbols = [for (final r in word.runes) String.fromCharCode(r)];
    // The rank of each pair (i, i + 1); null where there is no merge.
    final ranks = <int?>[
      for (var i = 0; i + 1 < symbols.length; i++) _rank(symbols[i], symbols[i + 1]),
    ];
    while (true) {
      var best = -1;
      int? bestRank;
      for (var i = 0; i < ranks.length; i++) {
        final r = ranks[i];
        if (r != null && (bestRank == null || r < bestRank)) {
          bestRank = r;
          best = i;
        }
      }
      if (best < 0) break;
      symbols[best] = symbols[best] + symbols[best + 1];
      symbols.removeAt(best + 1);
      ranks.removeAt(best);
      if (best < ranks.length) ranks[best] = _rank(symbols[best], symbols[best + 1]);
      if (best > 0) ranks[best - 1] = _rank(symbols[best - 1], symbols[best]);
    }
    for (final s in symbols) {
      final id = _vocab[s];
      if (id != null) {
        out.add(id);
        continue;
      }
      final bytes = utf8.encode(s);
      final ids = [
        for (final b in bytes) _vocab['<0x${b.toRadixString(16).toUpperCase().padLeft(2, '0')}>'],
      ];
      if (ids.every((id) => id != null)) {
        out.addAll(ids.cast<int>());
      } else {
        out.add(_unk);
      }
    }
  }
}
