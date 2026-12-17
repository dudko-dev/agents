// Which execution provider each model's part is opened on first, off the web
// (`lib/ondevice/accelerator.dart`), and the fall back to the CPU - over fakes. Each `guard:` is
// mutation-checked: the int8 models (the Decisions role's threshold among them) stay on the CPU,
// e5's float16 weights only on CoreML (iOS, macOS), no provider the app's binaries do not carry or
// on the Neural Engine is ever asked for, and a provider that fails never fails the feature.
library;

import 'dart:io';

import 'package:dudko_agent_app/decisions/decision_catalog.dart';
import 'package:dudko_agent_app/decisions/nli.dart' show deviceDecisionThresholdFp16;
import 'package:dudko_agent_app/ondevice/accelerator.dart';
import 'package:dudko_agent_app/pictures/lcm.dart' show Lcm;
import 'package:dudko_agent_app/pictures/picture_catalog.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/ort_ffi.dart' show OrtProvider;
import 'package:flutter_test/flutter_test.dart';

const _systems = ['android', 'ios', 'macos', 'linux', 'windows', 'fuchsia'];

void main() {
  group('the plan', () {
    test('guard: LCM\'s VAE decoder on CoreML on iOS and macOS, CPU and GPU only', () {
      for (final os in ['ios', 'macos']) {
        final p = acceleratorFor(os: os, model: lcmDreamshaper.id, part: 'vae')!;
        expect(p.name, 'CoreML');
        expect(p.options, {'ModelFormat': 'MLProgram', 'MLComputeUnits': 'CPUAndGPU'});
        expect(p.dimensions, lcmVaeDimensions);
      }
    });

    test('guard: LCM\'s VAE decoder on XNNPACK on Android, never NNAPI', () {
      final p = acceleratorFor(os: 'android', model: lcmDreamshaper.id, part: 'vae')!;
      expect(p.name, 'XNNPACK');
      expect(p.options, isEmpty);
      expect(p.dimensions, lcmVaeDimensions);
    });

    test('guard: Linux and Windows stay on the CPU (no DirectML, no CUDA)', () {
      for (final os in ['linux', 'windows', 'fuchsia']) {
        expect(
          acceleratorFor(os: os, model: lcmDreamshaper.id, part: 'vae'),
          isNull,
          reason: os,
        );
      }
    });

    test('guard: the Decisions role\'s 8-bit weights stay on the CPU everywhere (their 0.7)', () {
      for (final os in _systems) {
        expect(mdebertaXnli.parts.values, everyElement(endsWith('_quantized.onnx')));
        for (final part in mdebertaXnli.parts.keys) {
          expect(
            acceleratorFor(os: os, model: mdebertaXnli.id, part: part, weights: 'q8'),
            isNull,
            reason: '$os $part',
          );
          expect(acceleratorFor(os: os, model: mdebertaXnli.id, part: part), isNull);
        }
      }
    });

    test('guard: the Decisions role\'s float16 weights on CoreML on iOS and macOS only', () {
      for (final os in _systems) {
        // What the parts runtime opens each part on: by the model's own weights.
        for (final m in deviceDecisionModels) {
          expect(acceleratorsOf(m, os), {
            'model': acceleratorFor(os: os, model: m.id, part: 'model', weights: m.weights),
          });
        }
        expect(
          acceleratorsOf(mdebertaXnliFp16, os)['model']?.name,
          os == 'ios' || os == 'macos' ? 'CoreML' : null,
          reason: os,
        );
        expect(acceleratorsOf(mdebertaXnli, os)['model'], isNull, reason: os);
        expect(
          acceleratorsOf(lcmDreamshaper, os)['vae']?.name,
          acceleratorFor(os: os, model: lcmDreamshaper.id, part: 'vae')?.name,
        );
        final m = deviceDecisionModelFor(os);
        final p = acceleratorFor(os: os, model: m.id, part: 'model', weights: m.weights);
        if (os == 'ios' || os == 'macos') {
          expect((m.weights, m.threshold), ('fp16', deviceDecisionThresholdFp16));
          expect(p!.name, 'CoreML');
          expect(p.options, {'ModelFormat': 'MLProgram', 'MLComputeUnits': 'CPUAndGPU'});
          expect(p.dimensions, isEmpty);
        } else {
          expect(m.weights, 'q8', reason: os);
          expect(p, isNull, reason: os);
          expect(
            acceleratorFor(os: os, model: m.id, part: 'model', weights: 'fp16'),
            isNull,
            reason: os,
          );
        }
      }
    });

    test('guard: e5\'s float16 weights on CoreML on iOS and macOS, CPU and GPU only', () {
      for (final os in ['ios', 'macos']) {
        final m = deviceEmbeddingModelFor(os);
        expect(m.weights, 'fp16');
        final p = acceleratorFor(os: os, model: m.id, part: 'model', weights: m.weights)!;
        expect(p.name, 'CoreML');
        expect(p.options, {'ModelFormat': 'MLProgram', 'MLComputeUnits': 'CPUAndGPU'});
        // The batch and the text's length vary: no dimension fixed.
        expect(p.dimensions, isEmpty);
      }
    });

    test('guard: e5\'s 8-bit weights stay on the CPU everywhere, the float16 ones off Apple', () {
      for (final os in _systems) {
        expect(
          acceleratorFor(os: os, model: e5Small.id, part: 'model', weights: e5Small.weights),
          isNull,
          reason: os,
        );
        expect(
          acceleratorFor(os: os, model: e5Small.id, part: 'model'),
          isNull,
          reason: os,
        );
        final here = deviceEmbeddingModelFor(os);
        final p = acceleratorFor(os: os, model: here.id, part: 'model', weights: here.weights);
        if (os != 'ios' && os != 'macos') expect(p, isNull, reason: os);
      }
      for (final os in ['android', 'linux', 'windows', 'fuchsia']) {
        expect(
          acceleratorFor(os: os, model: e5SmallFp16.id, part: 'model', weights: 'fp16'),
          isNull,
          reason: os,
        );
      }
    });

    test('guard: LCM\'s int8 UNet and its text encoder, and SANA-Sprint, stay on the CPU', () {
      for (final os in _systems) {
        for (final part in ['text', 'unet']) {
          expect(acceleratorFor(os: os, model: lcmDreamshaper.id, part: part), isNull);
        }
        for (final part in [...sanaSprint.parts.keys, 'vae']) {
          expect(acceleratorFor(os: os, model: sanaSprint.id, part: part), isNull);
        }
      }
    });

    test('guard: no provider outside what the official binaries carry, none in float16', () {
      for (final os in _systems) {
        for (final (model, part, weights) in [
          for (final m in deviceImageModels)
            for (final part in [...m.parts.keys, 'vae']) (m.id, part, 'q8'),
          for (final m in deviceEmbeddingModels) (m.id, 'model', m.weights),
          for (final m in deviceDecisionModels) (m.id, 'model', m.weights),
        ]) {
          final p = acceleratorFor(os: os, model: model, part: part, weights: weights);
          if (p == null) continue;
          expect(['CoreML', 'XNNPACK'], contains(p.name));
          expect(p.options['MLComputeUnits'], isNot(anyOf('ALL', 'CPUAndNeuralEngine')));
          expect(p.options.containsKey('AllowLowPrecisionAccumulationOnGPU'), isFalse);
        }
      }
    });

    test('the VAE\'s fixed dimensions are the shape the painter runs', () {
      expect(lcmVaeDimensions, {
        'batch_size': 1,
        'num_channels_latent': Lcm.channels,
        'height_latent': Lcm.latent,
        'width_latent': Lcm.latent,
      });
      expect(Lcm.latent * 8, lcmDreamshaper.size);
    });
  });

  test('guard: no new binary - Windows keeps the CPU archive, no DirectML anywhere', () {
    final windows = File('windows/onnxruntime.cmake').readAsStringSync();
    expect(windows, contains('onnxruntime-win-\${ORT_ARCH}-\${ORT_VERSION}'));
    for (final path in [
      'windows/onnxruntime.cmake',
      'windows/CMakeLists.txt',
      'linux/onnxruntime.cmake',
      'tool/ort_apple.sh',
      'android/app/build.gradle.kts',
    ]) {
      final text = File(path).readAsStringSync().toLowerCase();
      expect(text, isNot(contains('directml')), reason: path);
      expect(text, isNot(contains('onnxruntime-gpu')), reason: path);
      expect(text, isNot(contains('cuda')), reason: path);
    }
  });

  group('the fall back to the CPU', () {
    const accel = OrtProvider('CoreML');

    test('guard: a provider that fails to open falls back to the CPU, never fails', () {
      final asked = <OrtProvider?>[];
      final heard = <Object>[];
      final got = openWithFallback(accel, (p) {
        asked.add(p);
        if (p != null) throw StateError('CoreML is not supported in this build');
        return 'cpu session';
      }, onFallback: (p, e) => heard.add(e));
      expect(got.session, 'cpu session');
      expect(got.provider, isNull);
      expect(asked, [accel, null]);
      expect(heard, hasLength(1));
    });

    test('a provider that opens is used, the CPU never asked', () {
      final asked = <OrtProvider?>[];
      final got = openWithFallback(accel, (p) {
        asked.add(p);
        return 'session on ${p?.name}';
      });
      expect(got.session, 'session on CoreML');
      expect(got.provider, accel);
      expect(asked, [accel]);
    });

    test('no provider: the CPU once, and what it throws is the caller\'s', () {
      final asked = <OrtProvider?>[];
      expect(
        () => openWithFallback<String>(null, (p) {
          asked.add(p);
          throw StateError('no model');
        }),
        _throwsState,
      );
      expect(asked, [null]);
      expect(() => openWithFallback<String>(accel, (p) => throw StateError('$p')), _throwsState);
    });

    test('guard: a run that fails on the provider is made again on the CPU, once', () async {
      final accelerated = {'vae'};
      var runs = 0, reopened = 0;
      final got = await runWithFallback(accelerated, 'vae', () async {
        runs++;
        if (reopened == 0) throw StateError('CoreML failed');
        return 'on the CPU';
      }, reopenOnCpu: () => reopened++);
      expect(got, 'on the CPU');
      expect((runs, reopened), (2, 1));
      expect(accelerated, isEmpty);
      // From then on the part is the CPU's: its failure is the caller's.
      await expectLater(
        runWithFallback(
          accelerated,
          'vae',
          () async => throw StateError('the CPU failed'),
          reopenOnCpu: () => reopened++,
        ),
        throwsStateError,
      );
      expect(reopened, 1);
    });

    test('a part on the CPU that fails is not run again', () async {
      var runs = 0;
      await expectLater(
        runWithFallback({'vae'}, 'unet', () async {
          runs++;
          throw StateError('failed');
        }, reopenOnCpu: () => fail('reopened')),
        throwsStateError,
      );
      expect(runs, 1);
    });
  });
}

final _throwsState = throwsA(isA<StateError>());
