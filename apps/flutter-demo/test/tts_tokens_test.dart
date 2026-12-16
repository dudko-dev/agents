// The ids the voice models read, held to the APP's (`test/fixtures/tts_tokens.json`,
// `tts_phonon_text.json`; `tool/gen_tts.mjs`): Kokoro's tokenizer as transformers.js runs it,
// Kitten's `kittenTokens`, and Phonon's tokenizer - its normalizer (each rule's regular expression
// rewritten as the tokenizers library rewrites it for JavaScript, and the text after them), and,
// with its tokenizer.json in DUDKO_TTS_ROOT, its ids with the app's byte fallback.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_demo/search/device/catalog.dart';
import 'package:dudko_agent_demo/tts/phonon_tokenizer.dart';
import 'package:dudko_agent_demo/tts/sayers.dart';
import 'package:dudko_agent_demo/tts/supertonic.dart';
import 'package:dudko_agent_demo/tts/tts_catalog.dart';
import 'package:dudko_agent_demo/tts/tts_engine.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final tokens = jsonDecode(File('test/fixtures/tts_tokens.json').readAsStringSync()) as Map;
  final text = jsonDecode(File('test/fixtures/tts_phonon_text.json').readAsStringSync()) as Map;

  test('Kokoro: the app\'s ids, `\$` at both ends, at most 512', () {
    final k = KokoroTokens.fromBytes(utf8.encode(jsonEncode(tokens['kokoroTokenizer'])));
    final cases = (tokens['kokoro'] as List).cast<List<dynamic>>();
    expect(cases.last[1], hasLength(512));
    for (final c in cases) {
      expect(k.encode(c[0] as String), c[1], reason: c[0] as String);
    }
  });

  test('Kitten: the app\'s ids', () {
    final vocab = {
      for (final e in (tokens['kittenVocab'] as Map).entries) e.key as String: e.value as int,
    };
    for (final c in (tokens['kitten'] as List).cast<List<dynamic>>()) {
      expect(kittenTokens(c[0] as String, vocab), c[1], reason: c[0] as String);
    }
    // `g` read as `ɡ`, `ʉ` dropped, a symbol it does not have left out.
    expect(kittenTokens('gʉ☃', vocab), [0, vocab['ɡ']!, 10, 0]);
    // `(` and `)` as a comma where a vocabulary lacks them.
    expect(kittenTokens('(a)', {',': 3, 'a': 7}), [0, 3, 7, 3, 10, 0]);
  });

  test('Phonon: each rule rewritten as the library rewrites it for JavaScript', () {
    for (final p in (text['patterns'] as List).cast<List<dynamic>>()) {
      expect(onigurumaToJs(p[0] as String), p[1], reason: p[0] as String);
    }
  });

  test('Phonon: the text after its normalizer is the app\'s', () {
    final t = PhononTokenizer.fromJson({
      'normalizer': text['normalizer'],
      'pre_tokenizer': {'type': 'Metaspace', 'replacement': '▁'},
      'model': {
        'type': 'Unigram',
        'unk_id': 0,
        'vocab': [
          ['<unk>', 0],
        ],
      },
    });
    for (final c in (text['cases'] as List).cast<List<dynamic>>()) {
      expect(t.normalized(c[0] as String), c[1], reason: c[0] as String);
    }
  });

  final root = Platform.environment['DUDKO_TTS_ROOT'];
  test('Phonon: the app\'s ids, its byte fallback and word starts', () {
    final f = ownFile(phonon31m, 'tokenizer.json');
    final bytes = File(
      '$root/${fileUrl(phonon31m, f).replaceFirst('https://', '')}',
    ).readAsBytesSync();
    expect(sha256.convert(bytes).toString(), f.sha256);
    final t = PhononTokenizer.fromBytes(bytes);
    for (final c in (tokens['phonon'] as List).cast<List<dynamic>>()) {
      expect(t.encode(c[0] as String), c[1], reason: c[0] as String);
    }
    final ids = t.encode('Hello world.');
    expect([for (final id in ids) t.wordStart(id)], [true, true, false]);
  }, skip: root == null ? 'needs DUDKO_TTS_ROOT (the downloaded files)' : null);

  test('Supertonic: the app\'s text in its tag, and its tokenizer\'s ids (NFKD, the rules, a code '
      'unit each, the first 1000)', () {
    final t = SupertonicTokenizer.fromBytes(
      utf8.encode(jsonEncode(tokens['supertonicTokenizer'])),
      utf8.encode(jsonEncode(tokens['supertonicTokenizerConfig'])),
    );
    final cases = (tokens['supertonic'] as List).cast<List<dynamic>>();
    expect(cases.last[3], hasLength(1000));
    for (final c in cases) {
      final wrapped = supertonicText(
        c[1] as String,
        supertonicTag(supertonic3.languages, c[0] as String),
      );
      expect(wrapped, c[2], reason: c[1] as String);
      expect(t.encode(wrapped), c[3], reason: wrapped);
    }
  });

  test('Supertonic: a tokenizer that is not its kind is refused', () {
    final good = tokens['supertonicTokenizer'] as Map<String, dynamic>;
    final config = utf8.encode(jsonEncode(tokens['supertonicTokenizerConfig']));
    Uint8List of(Map<String, dynamic> j) => utf8.encode(jsonEncode(j));
    expect(
      () => SupertonicTokenizer.fromBytes(
        of({
          ...good,
          'pre_tokenizer': {'type': 'Whitespace'},
        }),
        config,
      ),
      throwsFormatException,
    );
    expect(
      () => SupertonicTokenizer.fromBytes(
        of({
          ...good,
          'model': {'type': 'BPE'},
        }),
        config,
      ),
      throwsFormatException,
    );
    expect(() => SupertonicTokenizer.fromBytes(of(good), utf8.encode('{}')), throwsFormatException);
  });
}
