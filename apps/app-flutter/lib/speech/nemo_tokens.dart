// The text of NVIDIA's speech models' token ids, as the app makes it:
//
// - Parakeet TDT, Canary, Nemotron: their `vocab.txt` (the app's `nemo.ts` `nemoVocab` /
//   `nemoText`): SentencePiece's `▁` a space, special tokens (`<…>`) left out.
// - Parakeet CTC: its `tokenizer.json` as transformers.js 4.3.2 decodes it (`@huggingface/
//   tokenizers`' `decode` with `skip_special_tokens`): each id's piece (an unknown one is `<unk>`),
//   the special tokens left out, its Metaspace decoder (`▁` a space; the first piece's leading
//   space dropped), no clean-up. As the app's pipeline does it, the frames' ids are decoded as they
//   are: nothing merged.
//
// Held to the app's code by `test/fixtures/stt_nemo.json` (`tool/gen_stt_nemo.mjs`).

/// The vocabulary as `vocab.txt` lists it - `<token> <id>` a line (onnx-asr's), or one token a
/// line, its id its line (sherpa-onnx's): the token of each id (the app's `nemoVocab`).
List<String> nemoVocab(String text) {
  final lines = text.split('\n').where((l) => l.isNotEmpty).toList();
  final pair = RegExp(r'^\S+ \d+$');
  if (!lines.every(pair.hasMatch)) return lines;
  final out = <String>[];
  for (final line in lines) {
    final at = line.lastIndexOf(' ');
    if (at <= 0) continue;
    final id = int.tryParse(line.substring(at + 1));
    if (id == null || id < 0 || id >= 1000000) continue;
    while (out.length <= id) {
      out.add('');
    }
    out[id] = line.substring(0, at);
  }
  return out;
}

final _special = RegExp(r'^<.*>$');
final _spaces = RegExp(r'\s+');

/// The text of token ids (the app's `nemoText`).
String nemoText(List<String> vocab, List<int> ids) => ids
    .map((id) => id >= 0 && id < vocab.length ? vocab[id] : '')
    .where((t) => !_special.hasMatch(t))
    .join()
    .replaceAll('▁', ' ')
    .replaceAll(_spaces, ' ')
    .trim();

/// Parakeet CTC's tokenizer, as much of its `tokenizer.json` as decoding reads.
class ParakeetTokens {
  ParakeetTokens.fromJson(Map<String, Object?> json) {
    final model = json['model'] as Map<String, Object?>;
    final vocab = model['vocab'];
    if (vocab is Map) {
      for (final MapEntry(:key, :value) in vocab.entries) {
        _pieces[value as int] = key as String;
      }
    } else if (vocab is List) {
      // A Unigram's list of [piece, score]: its id is its place.
      for (var i = 0; i < vocab.length; i++) {
        _pieces[i] = (vocab[i] as List).first as String;
      }
    }
    for (final t in (json['added_tokens'] as List? ?? const []).cast<Map<String, Object?>>()) {
      final id = t['id'] as int;
      final content = t['content'] as String;
      _pieces[id] = content;
      if (t['special'] == true) _specials.add(content);
    }
    _unk = model['unk_token'] as String?;
    final decoder = json['decoder'] as Map<String, Object?>?;
    _replacement = decoder?['type'] == 'Metaspace'
        ? decoder!['replacement'] as String? ?? '▁'
        : null;
  }

  final _pieces = <int, String>{};
  final _specials = <String>{};
  String? _unk;
  String? _replacement;

  /// The text of [ids], special tokens left out.
  String decode(List<int> ids) {
    final tokens = [
      for (final id in ids)
        if ((_pieces[id] ?? _unk) case final t? when !_specials.contains(t)) t,
    ];
    final r = _replacement;
    if (r == null) return tokens.join(' ');
    final out = StringBuffer();
    for (var i = 0; i < tokens.length; i++) {
      var piece = tokens[i].replaceAll(r, ' ');
      if (i == 0 && piece.startsWith(' ')) piece = piece.substring(1);
      out.write(piece);
    }
    return out.toString();
  }
}
