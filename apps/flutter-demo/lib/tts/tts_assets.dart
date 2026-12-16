// The part of Kokoro's and Kitten's phonemes no Hugging Face repository has - misaki-js'
// tokenizer rules (spaCy's, MIT) and tagger (Apache-2.0), gzipped (`assets/g2p/`, written and
// checked by `tool/gen_tts.mjs`) - read from the app's assets the first time a voice reads (on the
// web the browser fetches them then, from the demo's own origin).

import 'package:flutter/services.dart' show rootBundle;

import 'tts_engine.dart';

Future<G2pAssets>? _assets;

Future<G2pAssets> loadG2pAssets() => _assets ??= () async {
  final rules = await rootBundle.load('assets/g2p/spacy-tokenizer.json.gz');
  final tagger = await rootBundle.load('assets/g2p/tagger.json.gz');
  return (rules: rules.buffer.asUint8List(), tagger: tagger.buffer.asUint8List());
}();
