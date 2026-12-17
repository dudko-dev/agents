// The execution providers FOR REAL, on Microsoft's library of this machine (DUDKO_ORT_LIBRARY):
// a tiny convolution (`test/fixtures/ort_tiny.onnx`, Conv 3 × 3 + Sigmoid with free dimensions)
// opened on CoreML and XNNPACK through `openWithFallback` - on macOS CoreML opens (CI's macOS job
// runs it on the app's own dylib), on Linux neither is in the library and both fall back to the CPU
// - and the outputs held to the CPU's. With DUDKO_LCM_VAE (LCM's `vae_decoder/model.onnx`, checked
// by its pinned SHA-256) the decoder runs on this machine's plan (`acceleratorFor`, CoreML forced
// where the plan has none: the fall back) and on the CPU, on one latent: the picture within a level
// of 255 on average - stricter than the app's own picture fixture (`lcm_run.json`: under 4). With
// DUDKO_E5_ROOT holding e5's float16 weights (checked by their pinned SHA-256), they run on this
// machine's plan (CoreML on macOS, which must take them; the CPU on Linux) and on the CPU: the
// same vectors. With DUDKO_NLI_FP16 (mDeBERTa's float16 graph) the same for the Decisions role's
// classifier: the same logits.
@TestOn('linux || mac-os')
library;

import 'dart:ffi';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent_app/decisions/decision_catalog.dart';
import 'package:dudko_agent_app/ondevice/accelerator.dart';
import 'package:dudko_agent_app/pictures/lcm.dart';
import 'package:dudko_agent_app/pictures/picture_catalog.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/ort_ffi.dart';
import 'package:dudko_agent_app/search/device/store_native.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final lib = Platform.environment['DUDKO_ORT_LIBRARY'];
  final vae = Platform.environment['DUDKO_LCM_VAE'];
  final e5Root = Platform.environment['DUDKO_E5_ROOT'];
  // mDeBERTa's float16 graph (`onnx/model_fp16.onnx`, checked by its pinned SHA-256).
  final nli = Platform.environment['DUDKO_NLI_FP16'];
  final e5 = e5Root == null
      ? null
      : FileModelStore(Directory(e5Root)).pathOf(modelFileUrl(e5SmallFp16, e5Fp16OnnxPath));
  final os = Platform.operatingSystem;

  (Float32List, List<int>) run(
    OrtLibrary ort,
    Pointer<Void> session,
    String input,
    String output,
    List<int> shape,
    Float32List data,
  ) {
    final x = ort.tensor('float32', shape, data);
    try {
      final values = ort.runValues(session, {input: x}, [output]);
      try {
        final r = ort.readTensor(values.single);
        return (r.values as Float32List, r.shape);
      } finally {
        ort.releaseValue(values.single);
      }
    } finally {
      ort.releaseValue(x);
    }
  }

  test(
    'CoreML and XNNPACK open where the library carries them, else the CPU, with the same output',
    () {
      final ort = OrtLibrary.open(lib!);
      final env = ort.createEnv();
      const model = 'test/fixtures/ort_tiny.onnx';
      const shape = [1, 4, 5, 6];
      final data = Float32List.fromList([for (var i = 0; i < 120; i++) i / 60 - 1]);
      final cpu = ort.createSession(env, model);
      final (want, wantShape) = run(ort, cpu, 'x', 'y', shape, data);
      expect(wantShape, [1, 3, 5, 6]);
      ort.releaseSession(cpu);
      for (final base in [coreMlProvider, xnnpackProvider]) {
        final provider = OrtProvider(
          base.name,
          options: base.options,
          dimensions: const {'batch': 1, 'channels': 4, 'height': 5, 'width': 6},
        );
        final heard = <Object>[];
        final got = openWithFallback(
          provider,
          (p) => ort.createSession(env, model, provider: p),
          onFallback: (_, e) => heard.add(e),
        );
        // ignore: avoid_print
        print('${base.name} on $os: ${got.provider?.name ?? 'the CPU'} ${heard.join()}');
        if (os == 'linux') expect(got.provider, isNull, reason: base.name);
        if (os == 'macos' && base.name == 'CoreML') expect(got.provider, provider);
        final (out, outShape) = run(ort, got.session, 'x', 'y', shape, data);
        expect(outShape, wantShape);
        for (var i = 0; i < want.length; i++) {
          expect(out[i], closeTo(want[i], 1e-4));
        }
        ort.releaseSession(got.session);
      }
      ort.releaseEnv(env);
    },
    skip: lib == null ? 'needs DUDKO_ORT_LIBRARY (the real runtime)' : null,
  );

  test(
    'LCM\'s VAE decoder on this machine\'s plan draws the CPU\'s picture',
    () {
      final file = lcmDreamshaper.files.firstWhere((f) => f.path == 'vae_decoder/model.onnx');
      expect(sha256.convert(File(vae!).readAsBytesSync()).toString(), file.sha256);
      final ort = OrtLibrary.open(lib!);
      final env = ort.createEnv();
      final random = math.Random(7);
      const n = Lcm.channels * Lcm.latent * Lcm.latent;
      final latent = Float32List(n);
      for (var i = 0; i < n; i += 2) {
        // Box-Muller: a latent the size of the painter's, scaled as it scales one.
        final r = math.sqrt(-2 * math.log(1 - random.nextDouble()));
        final t = 2 * math.pi * random.nextDouble();
        latent[i] = r * math.cos(t) / Lcm.vaeScale * 0.2;
        latent[i + 1] = r * math.sin(t) / Lcm.vaeScale * 0.2;
      }
      const shape = [1, Lcm.channels, Lcm.latent, Lcm.latent];
      final watch = Stopwatch()..start();
      final cpu = ort.createSession(env, vae, threads: 2);
      final (want, wantShape) = run(ort, cpu, 'latent_sample', 'sample', shape, latent);
      ort.releaseSession(cpu);
      final cpuMs = watch.elapsedMilliseconds;
      final plan =
          acceleratorFor(os: os, model: lcmDreamshaper.id, part: 'vae') ??
          const OrtProvider('CoreML', dimensions: lcmVaeDimensions);
      watch.reset();
      final got = openWithFallback(
        plan,
        (p) => ort.createSession(env, vae, threads: 2, provider: p),
      );
      final (out, outShape) = run(ort, got.session, 'latent_sample', 'sample', shape, latent);
      ort.releaseSession(got.session);
      expect(outShape, wantShape);
      var max = 0.0;
      for (var i = 0; i < want.length; i++) {
        max = math.max(max, (out[i] - want[i]).abs());
      }
      final a = toRgb(want, wantShape).rgb, b = toRgb(out, outShape).rgb;
      var diff = 0;
      for (var i = 0; i < a.length; i++) {
        diff += (a[i] - b[i]).abs();
      }
      // ignore: avoid_print
      print(
        'VAE on ${got.provider?.name ?? 'the CPU'} ($os): ${watch.elapsedMilliseconds} ms '
        '(the CPU: $cpuMs ms), largest difference $max, mean ${diff / a.length} of 255',
      );
      if (os == 'macos') expect(got.provider?.name, 'CoreML');
      expect(diff / a.length, lessThan(1));
      ort.releaseEnv(env);
    },
    skip: lib == null || vae == null
        ? 'needs DUDKO_ORT_LIBRARY and DUDKO_LCM_VAE (a real runtime and decoder)'
        : null,
    timeout: const Timeout(Duration(minutes: 10)),
  );

  test(
    'e5\'s float16 weights on this machine\'s plan give the CPU\'s vectors',
    () {
      expect(
        sha256.convert(File(e5!).readAsBytesSync()).toString(),
        e5SmallFp16.file(e5Fp16OnnxPath).sha256,
      );
      final ort = OrtLibrary.open(lib!);
      final env = ort.createEnv();
      // Two rows of different lengths, padded as the engine pads them.
      final batch = padBatch([
        [0, 41, 9945, 2, 4, 15, 6, 2],
        [0, 1000, 2000, 3000, 2],
      ], padId: 1);
      ({Float32List values, List<int> shape}) embed(Pointer<Void> session) => ort.run(
        session,
        inputs: {
          for (final name in ort.inputNames(session))
            name: switch (name) {
              'input_ids' => Int64List.fromList(batch.ids),
              'attention_mask' => Int64List.fromList(batch.mask),
              _ => Int64List(batch.ids.length),
            },
        },
        rows: batch.rows,
        columns: batch.columns,
        output: 'last_hidden_state',
      );
      List<List<double>> pooled(({Float32List values, List<int> shape}) r) => meanPool(
        r.values,
        batch.mask,
        rows: batch.rows,
        columns: batch.columns,
        dims: e5SmallFp16.dimensions,
      );
      final watch = Stopwatch()..start();
      final cpu = ort.createSession(env, e5, threads: 2);
      final want = pooled(embed(cpu));
      ort.releaseSession(cpu);
      final cpuMs = watch.elapsedMilliseconds;
      final plan =
          acceleratorFor(os: os, model: e5SmallFp16.id, part: 'model', weights: 'fp16') ??
          coreMlProvider;
      final heard = <Object>[];
      watch.reset();
      final got = openWithFallback(
        plan,
        (p) => ort.createSession(env, e5, threads: 2, provider: p),
        onFallback: (_, e) => heard.add(e),
      );
      final out = pooled(embed(got.session));
      ort.releaseSession(got.session);
      var lowest = 1.0;
      for (var r = 0; r < want.length; r++) {
        var dot = 0.0;
        for (var d = 0; d < want[r].length; d++) {
          dot += want[r][d] * out[r][d];
        }
        lowest = math.min(lowest, dot);
      }
      // ignore: avoid_print
      print(
        'e5 fp16 on ${got.provider?.name ?? 'the CPU'} ($os): ${watch.elapsedMilliseconds} ms '
        '(the CPU: $cpuMs ms), the lowest cosine $lowest ${heard.join()}',
      );
      if (os == 'macos') expect(got.provider?.name, 'CoreML');
      expect(lowest, greaterThan(0.999));
      ort.releaseEnv(env);
    },
    skip: lib == null || e5 == null || !File(e5).existsSync()
        ? 'needs DUDKO_ORT_LIBRARY and e5\'s float16 weights in DUDKO_E5_ROOT'
        : null,
    timeout: const Timeout(Duration(minutes: 5)),
  );

  test(
    'mDeBERTa\'s float16 weights on this machine\'s plan give the CPU\'s logits',
    () {
      expect(
        sha256.convert(File(nli!).readAsBytesSync()).toString(),
        mdebertaXnliFp16.file(classifierFp16OnnxPath).sha256,
      );
      final ort = OrtLibrary.open(lib!);
      final env = ort.createEnv();
      // Two pairs of different lengths ([CLS] a [SEP] b [SEP]), padded with [PAD] (0).
      final batch = padBatch([
        [1, 6987, 1166, 1063, 3436, 2, 714, 269, 3290, 2],
        [1, 13414, 2, 1302, 272, 7311, 2],
      ], padId: 0);
      Float32List logits(Pointer<Void> session) => ort
          .run(
            session,
            inputs: {
              for (final name in ort.inputNames(session))
                name: switch (name) {
                  'input_ids' => Int64List.fromList(batch.ids),
                  'attention_mask' => Int64List.fromList(batch.mask),
                  _ => Int64List(batch.ids.length),
                },
            },
            rows: batch.rows,
            columns: batch.columns,
            output: 'logits',
          )
          .values;
      final watch = Stopwatch()..start();
      final cpu = ort.createSession(env, nli, threads: 2);
      final want = logits(cpu);
      ort.releaseSession(cpu);
      final cpuMs = watch.elapsedMilliseconds;
      final plan =
          acceleratorFor(os: os, model: mdebertaXnliFp16.id, part: 'model', weights: 'fp16') ??
          coreMlProvider;
      final heard = <Object>[];
      watch.reset();
      final got = openWithFallback(
        plan,
        (p) => ort.createSession(env, nli, threads: 2, provider: p),
        onFallback: (_, e) => heard.add(e),
      );
      final out = logits(got.session);
      ort.releaseSession(got.session);
      var max = 0.0;
      for (var i = 0; i < want.length; i++) {
        max = math.max(max, (out[i] - want[i]).abs());
      }
      // ignore: avoid_print
      print(
        'mDeBERTa fp16 on ${got.provider?.name ?? 'the CPU'} ($os): ${watch.elapsedMilliseconds} '
        'ms (the CPU: $cpuMs ms), logits $out, largest difference $max ${heard.join()}',
      );
      if (os == 'macos') expect(got.provider?.name, 'CoreML');
      expect(out.length, want.length);
      expect(max, lessThan(0.05));
      ort.releaseEnv(env);
    },
    skip: lib == null || nli == null
        ? 'needs DUDKO_ORT_LIBRARY and DUDKO_NLI_FP16 (mDeBERTa\'s float16 graph)'
        : null,
    timeout: const Timeout(Duration(minutes: 10)),
  );
}
