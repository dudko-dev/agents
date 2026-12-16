// The phonemes of Kokoro and Kitten (`lib/tts/g2p/`) held to misaki-js 0.2.0's own, step by step,
// in both accents (`test/fixtures/tts_g2p.json`, `tool/gen_tts.mjs`): its normalizer, its tokens,
// its tags and its phonemes. The lexicons and the fallback are misaki-js' copies (the app's
// node_modules: DUDKO_MISAKI_DATA, else `../app/node_modules/misaki-js/data`) - the same files the
// demo downloads, which the second group checks when DUDKO_TTS_ROOT names a store holding them.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_demo/search/device/catalog.dart';
import 'package:dudko_agent_demo/tts/g2p/bart.dart';
import 'package:dudko_agent_demo/tts/g2p/english.dart';
import 'package:dudko_agent_demo/tts/g2p/g2p.dart';
import 'package:dudko_agent_demo/tts/g2p/lexicon.dart';
import 'package:dudko_agent_demo/tts/g2p/text.dart';
import 'package:dudko_agent_demo/tts/tts_catalog.dart';
import 'package:flutter_test/flutter_test.dart';

/// misaki-js' BART weights (its manifest and flat float32 file) as the tensors [Bart] reads.
Bart bartOf(String dir, String accent) {
  final manifest =
      jsonDecode(File('$dir/bart-$accent.json').readAsStringSync()) as Map<String, Object?>;
  final bytes = File('$dir/bart-$accent.bin').readAsBytesSync();
  final data = Float32List.view(Uint8List.fromList(bytes).buffer);
  final tensors = <String, Float32List>{};
  for (final MapEntry(:key, :value) in (manifest['tensors']! as Map).entries) {
    final t = value as Map;
    final n = (t['shape'] as List).fold<int>(1, (a, b) => a * (b as int));
    final at = t['offset'] as int;
    tensors[key as String] = Float32List.fromList(data.sublist(at, at + n));
  }
  return Bart(manifest['config']! as Map<String, Object?>, tensors);
}

void main() {
  final dir = Platform.environment['DUDKO_MISAKI_DATA'] ?? '../app/node_modules/misaki-js/data';
  final skip = File('$dir/us_gold.json').existsSync()
      ? null
      : 'needs misaki-js\' data (pnpm install, or DUDKO_MISAKI_DATA)';
  final fixture = jsonDecode(File('test/fixtures/tts_g2p.json').readAsStringSync()) as Map;
  final cases = (fixture['cases'] as List).cast<Map<String, dynamic>>();
  final shared = EnglishShared.fromGzip(
    File('assets/g2p/spacy-tokenizer.json.gz').readAsBytesSync(),
    File('assets/g2p/tagger.json.gz').readAsBytesSync(),
  );

  test('the assets are misaki-js\' rules and tagger (gen_tts.mjs --check holds their SHA-256)', () {
    expect(cases, isNotEmpty);
    expect(shared.tokenize('Hello, world!').map((t) => t.text), ['Hello', ',', 'world', '!']);
  });

  test('the normalizer, the tokens and the tags are misaki-js\'', () {
    for (final c in cases) {
      final text = c['text'] as String;
      final normalized = normalize(text);
      expect(normalized, c['normalized'], reason: text);
      final tokens = shared.tokenize(normalized);
      expect(
        [
          for (final t in tokens) [t.text, t.whitespace],
        ],
        c['tokens'],
        reason: text,
      );
      expect(shared.tag([for (final t in tokens) t.text]), c['tags'], reason: text);
    }
  });

  for (final accent in ['us', 'gb']) {
    test('$accent: the phonemes are misaki-js\'', () {
      Map<String, Object?> json(String name) =>
          jsonDecode(File('$dir/$name').readAsStringSync()) as Map<String, Object?>;
      final g2p = MisakiG2p(
        lexicon: Lexicon(
          gold: json('${accent}_gold.json'),
          silver: json('${accent}_silver.json'),
          british: accent == 'gb',
        ),
        fallback: bartOf(dir, accent).call,
      );
      for (final c in cases) {
        final tokens = (c['tokens'] as List).cast<List<dynamic>>();
        final tags = (c['tags'] as List).cast<String>();
        final got = g2p([
          for (var i = 0; i < tokens.length; i++)
            (text: tokens[i][0] as String, tag: tags[i], whitespace: tokens[i][1] as String),
        ]);
        expect(got, c[accent], reason: c['text'] as String);
      }
    }, skip: skip);
  }

  final root = Platform.environment['DUDKO_TTS_ROOT'];
  group('the files the demo downloads', () {
    Uint8List file(DeviceModelFile f) {
      final b = File(
        '$root/${fileUrl(kokoro82m, f).replaceFirst('https://', '')}',
      ).readAsBytesSync();
      expect(sha256.convert(b).toString(), f.sha256, reason: f.path);
      return b;
    }

    for (final accent in ['us', 'gb']) {
      test(
        '$accent: the same phonemes from the pinned lexicons and the fallback\'s safetensors',
        () {
          final files = g2pFilesOf(kokoro82m, accent)!;
          // misaki-js' copies are the pinned files byte for byte (the lexicons) and tensor for
          // tensor (the fallback).
          expect(File('$dir/${accent}_gold.json').readAsBytesSync(), file(files[0]));
          final mine = readSafetensors(file(files[3]));
          final theirs = bartOf(dir, accent);
          expect(
            theirs.call('florbination'),
            Bart.fromFiles(file(files[2]), file(files[3]))('florbination'),
          );
          expect(mine.keys, contains('model.shared.weight'));
          final g2p = EnglishG2p.load(
            shared,
            british: accent == 'gb',
            gold: file(files[0]),
            silver: file(files[1]),
            bartConfig: file(files[2]),
            bartWeights: file(files[3]),
          );
          for (final c in cases) {
            expect(g2p(c['text'] as String), c[accent], reason: c['text'] as String);
          }
        },
      );
    }
  }, skip: root == null || skip != null ? 'needs DUDKO_TTS_ROOT (the downloaded files)' : null);
}
