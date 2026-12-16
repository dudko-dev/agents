// Reading aloud end to end off the web: the real files of the four voice models (and misaki's
// data), ONNX Runtime's real native library through `ort_ffi.dart`, the output held to the APP's
// adapters on the same files (`test/fixtures/tts_runs.json`, onnxruntime-node): the same length,
// RMS within 5 % and the samples at 64 fixed points within 1e-4 (another build of the runtime
// rounds differently) - but Kitten's, which draws noise inside its own graph (its samples differ
// from run to run, in the app too): its length and RMS only. Phonon draws its noise from a seeded random
// both sides share, Supertonic from transformers.js' own (Python's MT19937, seeded with 17). Skipped unless DUDKO_ORT_LIBRARY names the library and DUDKO_TTS_ROOT a
// folder holding the models as the app keeps them (`huggingface.co/<repo>/resolve/<commit>/...`):
// nothing is downloaded here.

import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortController;
import 'package:dudko_agent_demo/search/device/catalog.dart';
import 'package:dudko_agent_demo/search/device/ort_ffi.dart';
import 'package:dudko_agent_demo/search/device/store_native.dart';
import 'package:dudko_agent_demo/speech/stt_engine_native.dart';
import 'package:dudko_agent_demo/tts/sayers.dart';
import 'package:dudko_agent_demo/tts/tts_catalog.dart';
import 'package:dudko_agent_demo/tts/tts_engine.dart';
import 'package:dudko_agent_demo/tts/tts_engine_native.dart';
import 'package:flutter_test/flutter_test.dart';

/// mulberry32, as `tool/gen_tts.mjs` seeds the app's Phonon.
double Function() seeded(int seed) {
  var s = seed;
  int imul(int a, int b) => (a * b).toSigned(32);
  return () {
    s = (s + 0x6d2b79f5).toSigned(32);
    var t = imul(s ^ (s.toUnsigned(32) >> 15), 1 | s);
    t = (t + imul(t ^ (t.toUnsigned(32) >> 7), 61 | t)).toSigned(32) ^ t;
    return (t ^ (t.toUnsigned(32) >> 14)).toUnsigned(32) / 4294967296;
  };
}

/// The uniform source of transformers.js' `Random` (Python's MT19937 `random.random()`), seeded
/// with [seed] as `random.seed(seed)` is - the noise `tool/gen_tts.mjs` gave the app's Supertonic.
double Function() pythonRandom(int seed) {
  final mt = Uint32List(624);
  // a * b mod 2^32 without leaving 64 bits.
  int mul(int a, int b) => (((((a >> 16) * b) & 0xffff) << 16) + (a & 0xffff) * b) & 0xffffffff;
  final key = <int>[];
  for (var v = seed.abs(); v > 0; v = v ~/ 4294967296) {
    key.add(v & 0xffffffff);
  }
  if (key.isEmpty) key.add(0);
  mt[0] = 19650218;
  for (var k = 1; k < 624; k++) {
    mt[k] = (mul(1812433253, mt[k - 1] ^ (mt[k - 1] >> 30)) + k) & 0xffffffff;
  }
  var i = 1, j = 0;
  for (var k = math.max(624, key.length); k > 0; k--, i++, j++) {
    if (i >= 624) {
      mt[0] = mt[623];
      i = 1;
    }
    if (j >= key.length) j = 0;
    mt[i] = ((mt[i] ^ mul(mt[i - 1] ^ (mt[i - 1] >> 30), 1664525)) + key[j] + j) & 0xffffffff;
  }
  for (var k = 623; k > 0; k--, i++) {
    if (i >= 624) {
      mt[0] = mt[623];
      i = 1;
    }
    mt[i] = ((mt[i] ^ mul(mt[i - 1] ^ (mt[i - 1] >> 30), 1566083941)) - i) & 0xffffffff;
  }
  mt[0] = 0x80000000;
  var idx = 624;
  int next() {
    if (idx >= 624) {
      for (var k = 0; k < 624; k++) {
        final y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >> 1) ^ ((y & 1) != 0 ? 0x9908b0df : 0);
      }
      idx = 0;
    }
    var y = mt[idx++];
    y ^= y >> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >> 18;
    return y & 0xffffffff;
  }

  return () => ((next() >> 5) * 67108864 + (next() >> 6)) / 9007199254740992;
}

void main() {
  final lib = Platform.environment['DUDKO_ORT_LIBRARY'];
  final root = Platform.environment['DUDKO_TTS_ROOT'];
  final skip = lib == null || root == null
      ? 'needs DUDKO_ORT_LIBRARY and DUDKO_TTS_ROOT (a real model and runtime)'
      : null;
  final runs =
      (jsonDecode(File('test/fixtures/tts_runs.json').readAsStringSync()) as Map)['runs'] as Map;

  test('MT19937 is Python\'s (and transformers.js\')', () {
    final r = pythonRandom(17);
    // Python: random.seed(17); [random.random() for _ in range(3)]
    expect([r(), r(), r()], [0.5219839097124932, 0.8066907771186791, 0.9604947743238768]);
  });

  test('mulberry32 is the app\'s', () {
    final r = seeded(17);
    // The first draws of the JavaScript function for seed 17.
    expect([r(), r(), r()], [0.6771502960473299, 0.19265692122280598, 0.5313839064911008]);
  });

  /// [said] held to the app's [want]; [noisy]: the model draws noise inside its own graph (Kitten's
  /// `RandomNormalLike`), so its samples differ from run to run - only its length and loudness.
  void like(SaidAudio said, Map<String, dynamic> want, String what, {bool noisy = false}) {
    expect(said.rate, want['rate'] ?? 24000);
    expect(said.audio.length, want['length'], reason: '$what: length');
    var s = 0.0;
    for (final x in said.audio) {
      s += x * x;
    }
    final rms = math.sqrt(s / math.max(said.audio.length, 1));
    expect(rms, closeTo(want['rms'] as num, (want['rms'] as num) * 0.05), reason: '$what: rms');
    final points = (want['points'] as List).cast<int>();
    final samples = (want['samples'] as List).cast<num>();
    final diffs = [
      for (var i = 0; i < points.length; i++) (said.audio[points[i]] - samples[i]).abs(),
    ]..sort();
    final median = diffs[diffs.length ~/ 2];
    // ignore: avoid_print
    print(
      '$what: ${said.audio.length} samples, rms $rms, differences: median $median, worst ${diffs.last}',
    );
    if (noisy) return;
    expect(diffs.last, lessThan(1e-4), reason: '$what: samples');
  }

  Future<Uint8List> bytes(DeviceTtsModel m, DeviceModelFile f) async {
    final b = await File(FileModelStore(Directory(root!)).pathOf(fileUrl(m, f))).readAsBytes();
    expect(sha256.convert(b).toString(), f.sha256, reason: f.path);
    return b;
  }

  Future<G2pAssets> assets() async => (
    rules: File('assets/g2p/spacy-tokenizer.json.gz').readAsBytesSync(),
    tagger: File('assets/g2p/tagger.json.gz').readAsBytesSync(),
  );

  for (final (model, voices) in [
    (supertonic3, ['F1', 'M2']),
    (kokoro82m, ['af_heart', 'bf_emma']),
    (kittenTts2Mini, ['eleanor', 'otis']),
    (phonon31m, ['Zoey', 'Elodie_Rose']),
  ]) {
    test(
      '${model.label}: the app\'s audio',
      () async {
        final ort = OrtLibrary.open(lib!);
        final env = ort.createEnv();
        final store = FileModelStore(Directory(root!));
        final sessions = NativeSttSessions(ort, {
          for (final MapEntry(:key, :value) in ttsParts(model).entries)
            key: ort.createSession(env, store.pathOf(fileUrl(model, value)), threads: 1),
        });
        for (final voice in voices) {
          final want = (runs['${model.arch.name}/$voice'] as List).cast<Map<String, dynamic>>();
          for (final w in want) {
            // A sayer per text for Phonon: its random seeded as the app's run was.
            final sayer = await sayerOf(
              model,
              sessions,
              bytes: (f) => bytes(model, f),
              assets: assets,
              random: model.arch == TtsArch.supertonic
                  ? pythonRandom(w['seed'] as int)
                  : seeded((w['seed'] as int?) ?? 1),
            );
            final watch = Stopwatch()..start();
            final said = await sayer.say(
              w['text'] as String,
              voice,
              language: w['language'] as String?,
            );
            // ignore: avoid_print
            print('${model.id} $voice: ${watch.elapsedMilliseconds} ms');
            like(
              said,
              {...w, if (model.arch == TtsArch.supertonic) 'rate': 44100},
              '${model.id} $voice "${w['text']}"',
              noisy: model.arch == TtsArch.kitten,
            );
          }
        }
        await sessions.clear();
      },
      skip: skip,
      timeout: const Timeout(Duration(minutes: 10)),
    );
  }

  test(
    'the engine\'s isolate: every file checked, the audio, and a stop',
    () async {
      final engine = nativeTtsEngine(kittenTts2Mini, FileModelStore(Directory(root!)), assets);
      try {
        final w = (runs['kitten/eleanor'] as List).cast<Map<String, dynamic>>().first;
        final said = await engine.say(
          w['text'] as String,
          'eleanor',
          signal: AbortController().signal,
        );
        like(said, w, 'engine kitten eleanor', noisy: true);
        final stop = AbortController();
        final run = engine.say(
          'A longer piece of text to read aloud.',
          'otis',
          signal: stop.signal,
        );
        stop.abort();
        await expectLater(run, throwsA(anything));
        // The next piece starts the runtime again.
        final again = await engine.say(
          w['text'] as String,
          'eleanor',
          signal: AbortController().signal,
        );
        expect(again.audio.length, w['length']);
      } finally {
        engine.close();
      }
    },
    skip: skip,
    timeout: const Timeout(Duration(minutes: 5)),
  );
}
