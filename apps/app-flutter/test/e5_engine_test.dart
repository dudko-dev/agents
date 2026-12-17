// The on-device embedding model end to end off the web: the real files, ONNX Runtime's real native
// library through `ort_ffi.dart` in the engine's isolate, the vectors held to the APP's pipeline's
// (`test/fixtures/e5_vectors.json`, transformers.js on the same files). Skipped unless
// DUDKO_ORT_LIBRARY names the library (Microsoft's, from the pinned NuGet package) and
// DUDKO_E5_ROOT a folder holding the files as the app keeps them
// (`huggingface.co/Xenova/multilingual-e5-small/resolve/<commit>/...`): nothing is downloaded
// here. Its float16 weights too when that folder holds them (`onnx/model_fp16.onnx`).

import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/engine.dart';
import 'package:dudko_agent_app/search/device/engine_native.dart';
import 'package:dudko_agent_app/search/device/store_native.dart';
import 'package:flutter_test/flutter_test.dart';

double _cosine(List<double> a, List<num> b) {
  var dot = 0.0, na = 0.0, nb = 0.0;
  for (var i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / math.sqrt(na * nb);
}

void main() {
  final lib = Platform.environment['DUDKO_ORT_LIBRARY'];
  final root = Platform.environment['DUDKO_E5_ROOT'];
  final skip = lib == null || root == null
      ? 'needs DUDKO_ORT_LIBRARY and DUDKO_E5_ROOT (a real model and runtime)'
      : null;
  // The fixtures were made on x64 (Node's onnxruntime): x64 matches them to 0.9999. Another
  // processor's kernels round the 8-bit model a little differently (onnxruntime-web: 0.997-0.999),
  // so a run on one names its own floor (CI's macOS job, on Apple silicon).
  final floor = double.parse(Platform.environment['DUDKO_E5_MIN_COSINE'] ?? '0.9999');

  test(
    'the vectors of the app\'s pipeline, a batch of different lengths',
    () async {
      final f =
          jsonDecode(File('test/fixtures/e5_vectors.json').readAsStringSync())
              as Map<String, Object?>;
      final texts = (f['texts'] as List).cast<String>();
      final want = (f['vectors'] as List).cast<List<Object?>>();
      final engine = nativeEngine(e5Small, FileModelStore(Directory(root!)));
      try {
        final got = await engine.embed(texts);
        expect(got.length, texts.length);
        var lowest = 1.0;
        for (var i = 0; i < texts.length; i++) {
          expect(got[i].length, 384);
          final c = _cosine(got[i], want[i].cast<num>());
          lowest = math.min(lowest, c);
          expect(c, greaterThan(floor));
        }
        // Each alone, as the app's pipeline makes it alone (the 8-bit model quantizes its
        // activations per batch, padding included: a batch changes a vector a little).
        final singles = (f['singles'] as List).cast<List<Object?>>();
        for (var i = 0; i < texts.length; i++) {
          final one = await engine.embed([texts[i]]);
          final c = _cosine(one.first, singles[i].cast<num>());
          lowest = math.min(lowest, c);
          expect(c, greaterThan(floor));
          expect(_cosine(one.first, want[i].cast<num>()), greaterThan(0.99));
        }
        // ignore: avoid_print
        print('e5 on this runtime: the lowest cosine to the fixtures is $lowest');
      } finally {
        engine.close();
      }
    },
    skip: skip,
    timeout: const Timeout(Duration(minutes: 3)),
  );

  // The float16 weights (iOS / macOS: on CoreML, `acceleratorFor`; elsewhere on the CPU), held to
  // the app's pipeline on the same weights (`e5_vectors_fp16.json`) and to its 8-bit vectors.
  final fp16Here =
      root != null &&
      File(
        FileModelStore(Directory(root)).pathOf(modelFileUrl(e5SmallFp16, e5Fp16OnnxPath)),
      ).existsSync();
  test(
    'the float16 weights on this machine\'s plan: the app\'s vectors',
    () async {
      final f16 =
          jsonDecode(File('test/fixtures/e5_vectors_fp16.json').readAsStringSync())
              as Map<String, Object?>;
      final q8 =
          jsonDecode(File('test/fixtures/e5_vectors.json').readAsStringSync())
              as Map<String, Object?>;
      final texts = (f16['texts'] as List).cast<String>();
      final want = (f16['vectors'] as List).cast<List<Object?>>();
      final want8 = (q8['vectors'] as List).cast<List<Object?>>();
      final engine = nativeEngine(e5SmallFp16, FileModelStore(Directory(root!)));
      try {
        final watch = Stopwatch()..start();
        final got = await engine.embed(texts);
        final ms = watch.elapsedMilliseconds;
        var lowest = 1.0, lowest8 = 1.0;
        for (var i = 0; i < texts.length; i++) {
          expect(got[i].length, 384);
          lowest = math.min(lowest, _cosine(got[i], want[i].cast<num>()));
          lowest8 = math.min(lowest8, _cosine(got[i], want8[i].cast<num>()));
        }
        // ignore: avoid_print
        print(
          'e5 fp16 on ${Platform.operatingSystem}: $ms ms, the lowest cosine to the app\'s fp16 '
          '$lowest, to its 8-bit $lowest8',
        );
        expect(lowest, greaterThan(floor));
        expect(lowest8, greaterThan(0.99));
      } finally {
        engine.close();
      }
    },
    skip: skip ?? (fp16Here ? null : 'needs the float16 weights in DUDKO_E5_ROOT'),
    timeout: const Timeout(Duration(minutes: 3)),
  );

  for (final broken in [e5TokenizerPath, e5OnnxPath]) {
    test(
      'a file that is not its pinned self ($broken): missing, and deleted',
      () async {
        final copy = await Directory.systemTemp.createTemp('e5-broken');
        try {
          final store = FileModelStore(copy);
          for (final file in e5Small.files) {
            final from = FileModelStore(Directory(root!)).pathOf(modelFileUrl(e5Small, file.path));
            final to = store.pathOf(modelFileUrl(e5Small, file.path));
            await Directory(File(to).parent.path).create(recursive: true);
            if (file.path == broken) {
              final bytes = await File(from).readAsBytes();
              bytes[100] ^= 1;
              await File(to).writeAsBytes(bytes);
            } else {
              await Link(to).create(from);
            }
          }
          final engine = nativeEngine(e5Small, store);
          await expectLater(
            engine.embed(['query: x']),
            throwsA(isA<E5EngineError>().having((e) => e.kind, 'kind', 'missing')),
          );
          engine.close();
          // The broken file is gone; the others stay.
          final tok = File(store.pathOf(modelFileUrl(e5Small, broken)));
          for (var i = 0; i < 50 && tok.existsSync(); i++) {
            await Future<void>.delayed(const Duration(milliseconds: 100));
          }
          expect(tok.existsSync(), isFalse);
          expect(Link(store.pathOf(modelFileUrl(e5Small, 'config.json'))).existsSync(), isTrue);
        } finally {
          await copy.delete(recursive: true);
        }
      },
      skip: skip,
      timeout: const Timeout(Duration(minutes: 3)),
    );
  }
}
