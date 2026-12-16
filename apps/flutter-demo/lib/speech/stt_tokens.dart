// The tokens of the speech models back to text, as the app's runtime decodes them (transformers.js
// 4.3.2): Whisper's byte-level BPE (GPT-2's byte alphabet, the clean-up of spaces before
// punctuation its tokenizer asks for) and its merging of 30-second windows (`_decode_asr`, without
// timestamps); Moonshine's SentencePiece-style pieces (`▁` for a space, byte fallback, one leading
// space stripped). Read from each model's own `tokenizer.json` (checked against its pinned SHA-256
// before it is read). Held to transformers.js by `test/fixtures/stt_decode.json`.

import 'dart:convert';

/// GPT-2's map from its printable characters back to bytes (`bytes_to_unicode`, inverted).
Map<int, int> _byteDecoder() {
  final bs = <int>[
    for (var b = 0x21; b <= 0x7e; b++) b,
    for (var b = 0xa1; b <= 0xac; b++) b,
    for (var b = 0xae; b <= 0xff; b++) b,
  ];
  final cs = [...bs];
  var n = 0;
  for (var b = 0; b < 256; b++) {
    if (!bs.contains(b)) {
      bs.add(b);
      cs.add(256 + n++);
    }
  }
  return {for (var i = 0; i < bs.length; i++) cs[i]: bs[i]};
}

final _bytes = _byteDecoder();

/// The id → piece table of a `tokenizer.json`: its model's vocabulary and its added tokens, with
/// which of them are special.
({List<String?> pieces, Set<int> special, Set<int> added}) _table(Map<String, Object?> json) {
  final vocab = ((json['model'] as Map)['vocab'] as Map).cast<String, int>();
  final added = [
    for (final t in json['added_tokens'] as List? ?? const [])
      (id: (t as Map)['id'] as int, content: t['content'] as String, special: t['special'] == true),
  ];
  var size = 0;
  for (final id in vocab.values) {
    if (id + 1 > size) size = id + 1;
  }
  for (final t in added) {
    if (t.id + 1 > size) size = t.id + 1;
  }
  final pieces = List<String?>.filled(size, null);
  vocab.forEach((piece, id) => pieces[id] = piece);
  for (final t in added) {
    pieces[t.id] = t.content;
  }
  return (
    pieces: pieces,
    special: {
      for (final t in added)
        if (t.special) t.id,
    },
    added: {for (final t in added) t.id},
  );
}

/// The clean-up of spaces a tokenizer may ask for (`clean_up_tokenization`).
String cleanUpTokenization(String text) => text
    .replaceAll(' .', '.')
    .replaceAll(' ?', '?')
    .replaceAll(' !', '!')
    .replaceAll(' ,', ',')
    .replaceAll(" ' ", "'")
    .replaceAll(" n't", "n't")
    .replaceAll(" 'm", "'m")
    .replaceAll(" 's", "'s")
    .replaceAll(" 've", "'ve")
    .replaceAll(" 're", "'re");

class WhisperTokens {
  WhisperTokens._(this._pieces, this.special, this._added);

  factory WhisperTokens.fromJson(Map<String, Object?> json) {
    final t = _table(json);
    return WhisperTokens._(t.pieces, t.special, t.added);
  }

  final List<String?> _pieces;

  /// The special tokens (`<|startoftranscript|>`, the languages, the tasks, `<|endoftext|>`…).
  final Set<int> special;
  final Set<int> _added;

  /// The first timestamp token (`<|0.00|>`): the one after `<|notimestamps|>`.
  int get timestampBegin => _pieces.indexOf('<|0.00|>');

  /// The id of a piece (a special token's text), or null.
  int? idOf(String piece) {
    final i = _pieces.indexOf(piece);
    return i < 0 ? null : i;
  }

  /// [ids] to text (`decode`): the byte-level pieces through GPT-2's byte alphabet to UTF-8, an added
  /// token as its own text, then the clean-up of spaces before punctuation.
  String decode(List<int> ids) {
    final out = StringBuffer();
    final run = <int>[];
    void flush() {
      if (run.isEmpty) return;
      out.write(utf8.decode(run, allowMalformed: true));
      run.clear();
    }

    for (final id in ids) {
      final piece = id >= 0 && id < _pieces.length ? _pieces[id] : null;
      if (piece == null) continue;
      if (_added.contains(id)) {
        flush();
        out.write(piece);
        continue;
      }
      for (final c in piece.runes) {
        final b = _bytes[c];
        if (b != null) run.add(b);
      }
    }
    flush();
    return cleanUpTokenization(out.toString());
  }

  /// The windows of one recording, each its generated tokens (prompt and end included) and its
  /// stride `[length, left, right]` in seconds, to one text - transformers.js's `_decode_asr`
  /// without timestamps: the special tokens dropped, each window's words aligned with the next's
  /// over their overlap ([longestCommonSequence]), the halves of the overlap joined.
  String decodeWindows(List<({List<int> tokens, List<double> stride})> windows) {
    final begin = timestampBegin;
    final end = begin + 1500;
    var previous = <List<int>>[];
    final texts = <String>[];
    for (final w in windows) {
      final current = <int>[];
      for (final token in w.tokens) {
        if (special.contains(token)) continue;
        // A timestamp (not asked for, but a model may still write one): not a word.
        if (begin >= 0 && token >= begin && token <= end) continue;
        current.add(token);
      }
      if (current.isNotEmpty) {
        previous.add(current);
      } else if (previous.every((p) => p.isEmpty)) {
        previous = [];
      }
    }
    if (previous.isNotEmpty) texts.add(decode(longestCommonSequence(previous)));
    return texts.join();
  }
}

/// transformers.js's `findLongestCommonSequence`: each next sequence slid along the previous one,
/// the offset with the most equal tokens (more than one, ties to the longer overlap) taken, and
/// the overlap split in the middle.
List<int> longestCommonSequence(List<List<int>> sequences) {
  var left = sequences.first;
  final total = <int>[];
  for (var i = 1; i < sequences.length; i++) {
    final right = sequences[i];
    var best = 0.0;
    var at = [left.length, left.length, 0, 0];
    for (var j = 1; j < left.length + right.length; j++) {
      final leftStart = left.length - j > 0 ? left.length - j : 0;
      final leftStop = left.length + right.length - j < left.length
          ? left.length + right.length - j
          : left.length;
      final rightStart = j - left.length > 0 ? j - left.length : 0;
      final rightStop = right.length < j ? right.length : j;
      var matches = 0;
      for (var k = 0; k < leftStop - leftStart; k++) {
        if (left[leftStart + k] == right[rightStart + k]) matches++;
      }
      final matching = matches / j + j / 1e4;
      if (matches > 1 && matching > best) {
        best = matching;
        at = [leftStart, leftStop, rightStart, rightStop];
      }
    }
    final leftMid = (at[1] + at[0]) ~/ 2;
    final rightMid = (at[3] + at[2]) ~/ 2;
    total.addAll(left.sublist(0, leftMid));
    left = right.sublist(rightMid);
  }
  total.addAll(left);
  return total;
}

final _byteToken = RegExp(r'^<0x([0-9A-Fa-f]{2})>$');

class MoonshineTokens {
  MoonshineTokens._(this._pieces, this.special);

  factory MoonshineTokens.fromJson(Map<String, Object?> json) {
    final t = _table(json);
    return MoonshineTokens._(t.pieces, t.special);
  }

  final List<String?> _pieces;
  final Set<int> special;

  /// [ids] to text without the special tokens (`decode(ids, {skip_special_tokens: true})`): `▁`
  /// to a space, a run of byte tokens (`<0xE2>`) to UTF-8, the pieces joined, one leading space
  /// stripped.
  String decode(List<int> ids) {
    final out = StringBuffer();
    final run = <int>[];
    void flush() {
      if (run.isEmpty) return;
      out.write(utf8.decode(run, allowMalformed: true));
      run.clear();
    }

    for (final id in ids) {
      if (special.contains(id)) continue;
      final piece = id >= 0 && id < _pieces.length ? _pieces[id] : null;
      if (piece == null) continue;
      final text = piece.replaceAll('▁', ' ');
      final byte = _byteToken.firstMatch(text);
      if (byte != null) {
        run.add(int.parse(byte[1]!, radix: 16));
      } else {
        flush();
        out.write(text);
      }
    }
    flush();
    final s = out.toString();
    return s.startsWith(' ') ? s.substring(1) : s;
  }
}
