// English phonemes for Kokoro and Kitten TTS: a port of misaki-js 0.2.0 (Apache-2.0; itself a port
// of misaki, Kokoro's own G2P) - no eSpeak NG, no GPL code. Text → [normalize] (times, ratios,
// numbers spelled out) → [SpacyTokenizer] (spaCy's English rules, MIT) → [Tagger] (part-of-speech
// tags) → [MisakiG2p] + [Lexicon] (misaki's lexicons) → [Bart] for words no lexicon has. Held to
// misaki-js's own output by `test/fixtures/tts_g2p.json` (`tool/gen_tts.mjs`).

import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart';

import 'bart.dart';
import 'g2p.dart';
import 'lexicon.dart';
import 'text.dart';
import 'tokens.dart';

/// The shared part of both accents: the tokenizer's rules and the tagger (assets of the app).
class EnglishShared {
  EnglishShared._(this.tokenize, this.tag);

  /// From the two files as gzip bytes (`assets/g2p/*.json.gz`).
  factory EnglishShared.fromGzip(Uint8List rules, Uint8List tagger) => EnglishShared._(
    SpacyTokenizer(_json(GZipDecoder().decodeBytes(rules))),
    Tagger(_json(GZipDecoder().decodeBytes(tagger))),
  );

  final SpacyTokenizer tokenize;
  final Tagger tag;
}

Map<String, Object?> _json(List<int> bytes) =>
    jsonDecode(utf8.decode(bytes)) as Map<String, Object?>;

/// One accent's G2P: text → phonemes.
class EnglishG2p {
  EnglishG2p._(this._shared, this._g2p);

  /// [shared] with the accent's files as downloaded: its two lexicons and BART's config and
  /// weights.
  factory EnglishG2p.load(
    EnglishShared shared, {
    required bool british,
    required Uint8List gold,
    required Uint8List silver,
    required Uint8List bartConfig,
    required Uint8List bartWeights,
  }) {
    final bart = Bart.fromFiles(bartConfig, bartWeights);
    return EnglishG2p._(
      shared,
      MisakiG2p(
        lexicon: Lexicon(gold: _json(gold), silver: _json(silver), british: british),
        fallback: bart.call,
      ),
    );
  }

  final EnglishShared _shared;
  final MisakiG2p _g2p;

  String call(String text) {
    final tokens = _shared.tokenize(normalize(text));
    final tags = _shared.tag([for (final t in tokens) t.text]);
    return _g2p([
      for (var i = 0; i < tokens.length; i++)
        (text: tokens[i].text, tag: tags[i], whitespace: tokens[i].whitespace),
    ]);
  }
}
