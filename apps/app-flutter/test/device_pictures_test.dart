// Pictures ON THIS DEVICE: the app's own LCM pipeline ported, held to the APP's outputs
// (`tool/gen_device_extras.mjs`: `lcm.ts`'s scheduler, guidance, steps, normal numbers and
// `toRgb` on a seeded generator; its `clipTokenizer` on texts with the real vocabulary's pieces and
// merges they can reach; Node's NFC), the PNG it writes, the painter's order of parts over fake
// sessions - and the guards: the catalogue pinned, the licence's restrictions, nothing downloaded
// before the consent, a model that is not here never starting the runtime, Stop and the bound
// ending the runtime at once, the failures in the app's words. Each `guard:` test was seen to fail
// with its guard broken.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:archive/archive.dart' show ZLibDecoder, getCrc32;
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/ondevice/parts.dart';
import 'package:dudko_agent_app/pictures/lcm.dart';
import 'package:dudko_agent_app/pictures/picture_catalog.dart';
import 'package:dudko_agent_app/pictures/pictures.dart';
import 'package:dudko_agent_app/pictures/png.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/download.dart';
import 'package:dudko_agent_app/search/device/nfd.g.dart';
import 'package:dudko_agent_app/search/device/nfkc.dart';
import 'package:dudko_agent_app/speech/asr.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, Object?> _fixture(String name) =>
    jsonDecode(File('test/fixtures/$name').readAsStringSync()) as Map<String, Object?>;

List<double> _doubles(Object? list) => [for (final x in list as List) (x as num).toDouble()];

/// The fixtures' seeded uniform generator (mulberry32), as `gen_device_extras.mjs` has it.
double Function() mulberry32(int seed) {
  var a = seed;
  int imul(int x, int y) => (x * y).toSigned(32);
  return () {
    a = (a + 0x6d2b79f5).toSigned(32);
    var t = a;
    t = imul(t ^ (t.toUnsigned(32) >> 15), t | 1);
    t ^= (t + imul(t ^ (t.toUnsigned(32) >> 7), t | 61)).toSigned(32);
    return (t ^ (t.toUnsigned(32) >> 14)).toUnsigned(32) / 4294967296;
  };
}

void _close(List<double> got, List<double> want, double tolerance, [String? what]) {
  expect(got.length, want.length, reason: what);
  for (var i = 0; i < want.length; i++) {
    expect(got[i], closeTo(want[i], tolerance), reason: '$what[$i]');
  }
}

class _Store implements ModelFileStore {
  final files = <String, int>{};
  @override
  Future<int?> sizeOf(String url) async => files[url];
  @override
  Future<ModelFileSink> create(String url) => throw StateError('no download here');
  @override
  Future<List<String>> keys() async => files.keys.toList();
  @override
  Future<void> delete(String url) async => files.remove(url);
}

/// Fake sessions: the shapes the painter expects, recording what it asked.
class _Runtime extends PartsRuntime {
  final asked = <String>[];
  var closed = 0;
  Completer<void>? hold;
  Object? failWith;

  @override
  Future<Map<String, Uint8List>> start() async => {
    lcmVocabPath: utf8.encode(jsonEncode({'a</w>': 320, 'fox</w>': 3240})),
    lcmMergesPath: utf8.encode('#version: 0.2\n'),
  };

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) async {
    asked.add(part);
    if (failWith != null) throw failWith!;
    if (part == 'unet') await hold?.future;
    switch (part) {
      case 'text':
        final ids = (feeds['input_ids']! as FeedTensor).tensor;
        expect(ids.type, 'int32');
        expect(ids.shape, [1, 77]);
        return {
          'last_hidden_state': SttTensor('float32', [1, 77, 2], Float32List(154)),
        };
      case 'unet':
        expect((feeds['timestep']! as FeedTensor).tensor.type, 'int64');
        expect((feeds['timestep_cond']! as FeedTensor).tensor.shape, [1, 256]);
        expect((feeds['sample']! as FeedTensor).tensor.shape, [1, 4, 64, 64]);
        return {
          'out_sample': SttTensor('float32', [1, 4, 64, 64], Float32List(4 * 64 * 64)),
        };
      default:
        return {
          'sample': SttTensor('float32', [1, 3, 8, 8], Float32List(3 * 64)),
        };
    }
  }

  @override
  Future<void> clear() async {}

  @override
  void close() => closed++;
}

Future<FetchAnswer> _noFetch(Uri url, AbortSignal signal) =>
    throw StateError('nothing is fetched here');

Future<DevicePicturesController> _device(
  _Runtime runtime, {
  bool here = true,
  Duration bound = deviceImageBound,
}) async {
  final store = _Store();
  if (here) {
    for (final f in lcmDreamshaper.files) {
      store.files[fileUrl(lcmDreamshaper, f)] = f.bytes;
    }
  }
  final device = DevicePicturesController(
    store: () async => store,
    fetch: _noFetch,
    runtimeOf: (m, s) => runtime,
    bound: bound,
    random: mulberry32(1),
  );
  await device.refresh();
  return device;
}

void main() {
  group('the scheduler and the maths, as lcm.ts', () {
    final f = _fixture('lcm_math.json');
    test('the numbers', () {
      final n = f['numbers'] as Map<String, Object?>;
      expect(n['size'], Lcm.size);
      expect(n['latent'], Lcm.latent);
      expect(n['channels'], Lcm.channels);
      expect(n['steps'], Lcm.steps);
      expect(n['originalSteps'], Lcm.originalSteps);
      expect(n['trainSteps'], Lcm.trainSteps);
      expect(n['betaStart'], Lcm.betaStart);
      expect(n['betaEnd'], Lcm.betaEnd);
      expect(n['guidance'], Lcm.guidance);
      expect(n['embedding'], Lcm.embedding);
      expect(n['timestepScaling'], Lcm.timestepScaling);
      expect(n['sigmaData'], Lcm.sigmaData);
      expect(n['vaeScale'], Lcm.vaeScale);
      expect(n['tokens'], Lcm.tokens);
      expect(n['bos'], Lcm.bos);
      expect(n['eos'], Lcm.eos);
    });
    test('the timesteps', () {
      expect(lcmTimesteps(), f['timesteps']);
      expect(lcmTimesteps(2), f['timesteps2']);
      expect(lcmTimesteps(8), f['timesteps8']);
    });
    test('ᾱ, the guidance embedding, the scalings', () {
      final alphas = alphasCumprod();
      for (final row in (f['alphas'] as List).cast<List<Object?>>()) {
        expect(alphas[row[0] as int], closeTo((row[1] as num).toDouble(), 1e-15));
      }
      _close(guidanceEmbedding(), _doubles(f['guidance']), 1e-6, 'guidance');
      _close(guidanceEmbedding(3), _doubles(f['guidance3']), 1e-6, 'guidance3');
      for (final row in (f['scalings'] as List).cast<List<Object?>>()) {
        final want = row[1] as Map<String, Object?>;
        final got = lcmScalings(row[0] as int);
        expect(got.skip, closeTo((want['skip'] as num).toDouble(), 1e-15));
        expect(got.out, closeTo((want['out'] as num).toDouble(), 1e-15));
      }
    });
    test('the seeded generator and its normal numbers', () {
      final u = mulberry32(3);
      expect([for (var i = 0; i < 5; i++) u()], f['uniform']);
      final g = gaussian(mulberry32(7));
      _close([for (var i = 0; i < 9; i++) g()], _doubles(f['normals']), 1e-12, 'normals');
    });
    test('each step: denoised, and noised again to the next', () {
      final step = f['step'] as Map<String, Object?>;
      final sample = Float32List.fromList(_doubles(step['sample']));
      final eps = Float32List.fromList(_doubles(step['eps']));
      final alphas = alphasCumprod();
      var i = 0;
      for (final s in (step['steps'] as List).cast<Map<String, Object?>>()) {
        final r = lcmStep(
          sample,
          eps,
          s['t'] as int,
          s['next'] as int?,
          alphas,
          gaussian(mulberry32(100 + i++)),
        );
        _close(r.denoised, _doubles(s['denoised']), 1e-5, 'denoised');
        _close(r.sample, _doubles(s['sample']), 1e-5, 'sample');
        if (s['next'] == null) expect(identical(r.sample, r.denoised), isTrue);
      }
    });
    test('toRgb: half up, clamped, NaN 0; channels first', () {
      final rgb = f['rgb'] as Map<String, Object?>;
      final data = Float32List.fromList([
        for (final x in rgb['data'] as List) x == 'NaN' ? double.nan : (x as num).toDouble(),
      ]);
      final p = toRgb(data, (rgb['dims'] as List).cast<int>());
      expect(p.rgb, rgb['out']);
      expect((p.width, p.height), (2, 2));
      expect(() => toRgb(data, const [1, 4, 2, 2]), throwsFormatException);
    });
  });

  group('CLIP\'s tokenizer, as the app\'s clipTokenizer', () {
    test('NFC as Node normalises it', () {
      final f = _fixture('nfc_cases.json');
      expect(f['unicode'], nfdUnicodeVersion);
      for (final c in (f['cases'] as List).cast<List<Object?>>()) {
        expect(nfc(c[0] as String), c[1], reason: c[0] as String);
      }
      expect(nfc('plain'), 'plain');
    });
    test('every text as the app tokenizes it (77 ids, cut, padded)', () {
      final f = _fixture('lcm_clip.json');
      expect(f['revision'], lcmDreamshaper.revision);
      final tokenizer = ClipTokenizer(
        (f['vocab'] as Map).cast<String, int>(),
        '#version: 0.2\n${f['merges']}\n',
      );
      for (final c in (f['cases'] as List).cast<List<Object?>>()) {
        expect(
          tokenizer.encode(c[0] as String),
          (c[1] as List).cast<int>(),
          reason: c[0] as String,
        );
      }
    });
  });

  group('the PNG', () {
    test('a valid file: signature, IHDR, the rows filtered None and deflated, CRCs', () {
      final rgb = Uint8List.fromList([for (var i = 0; i < 2 * 3 * 3; i++) i * 7 % 256]);
      final png = encodePng(rgb, 3, 2);
      expect(png.sublist(0, 8), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      final b = ByteData.sublistView(png);
      var at = 8;
      final chunks = <String, Uint8List>{};
      while (at < png.length) {
        final length = b.getUint32(at);
        final type = String.fromCharCodes(png.sublist(at + 4, at + 8));
        final data = png.sublist(at + 8, at + 8 + length);
        expect(b.getUint32(at + 8 + length), getCrc32(png.sublist(at + 4, at + 8 + length)));
        chunks[type] = data;
        at += 12 + length;
      }
      expect(chunks.keys, ['IHDR', 'IDAT', 'IEND']);
      final h = ByteData.sublistView(chunks['IHDR']!);
      expect((h.getUint32(0), h.getUint32(4), h.getUint8(8), h.getUint8(9)), (3, 2, 8, 2));
      final rows = const ZLibDecoder().decodeBytes(chunks['IDAT']!);
      expect(rows, [0, ...rgb.sublist(0, 9), 0, ...rgb.sublist(9)]);
      expect(() => encodePng(rgb, 2, 2), throwsArgumentError);
    });
  });

  group('the painter over its sessions', () {
    test('the text once, four UNet steps, the decoder; a PNG of the decoder\'s size', () async {
      final runtime = _Runtime();
      final device = await _device(runtime);
      final seen = <(int, int)?>[];
      device.progress.addListener(() => seen.add(device.progress.value));
      final png = await device.imageModel().generate(
        const ImageRequest(prompt: 'a fox'),
        AbortController().signal,
      );
      expect(runtime.asked, ['text', 'unet', 'unet', 'unet', 'unet', 'vae']);
      expect(png.sublist(1, 4), 'PNG'.codeUnits);
      expect(seen, [(0, 0), (0, 5), (1, 5), (2, 5), (3, 5), (4, 5), (5, 5), null]);
      // The memory given back once the picture is made.
      expect(runtime.closed, 1);
      expect(device.imageModel().provider, 'device');
      expect(device.imageModel().modelId, 'lcm-dreamshaper-v7');
      expect(device.imageModel().supportsFileInputs, isFalse);
      device.dispose();
    });

    test('guard: not on this device - said at once, the runtime never started', () async {
      final runtime = _Runtime();
      final device = await _device(runtime, here: false);
      await expectLater(
        device.imageModel().generate(const ImageRequest(prompt: 'a fox'), AbortController().signal),
        throwsA(
          isA<DevicePictureError>().having(
            (e) => e.toString(),
            'text',
            'picture failed: the model of pictures is not on this device (it can be downloaded in '
                'Settings) [device image missing]',
          ),
        ),
      );
      expect(runtime.asked, isEmpty);
      device.dispose();
    });

    test('guard: an empty description is refused before anything runs', () async {
      final runtime = _Runtime();
      final device = await _device(runtime);
      await expectLater(
        device.imageModel().generate(const ImageRequest(prompt: '  '), AbortController().signal),
        throwsArgumentError,
      );
      expect(runtime.asked, isEmpty);
      device.dispose();
    });

    test('guard: Stop ends the runtime at once and is a stop, not a failure', () async {
      final runtime = _Runtime()..hold = Completer<void>();
      final device = await _device(runtime);
      final stop = AbortController();
      final made = device.imageModel().generate(const ImageRequest(prompt: 'a fox'), stop.signal);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      stop.abort();
      expect(runtime.closed, 1);
      runtime.hold!.completeError(const PartsError('failed'));
      await expectLater(made, throwsA(isA<AbortError>()));
      device.dispose();
    });

    test('guard: past the bound the runtime is ended, in the app\'s words', () async {
      final runtime = _Runtime()..hold = Completer<void>();
      final device = await _device(runtime, bound: const Duration(milliseconds: 30));
      final made = device.imageModel().generate(
        const ImageRequest(prompt: 'a fox'),
        AbortController().signal,
      );
      await Future<void>.delayed(const Duration(milliseconds: 60));
      expect(runtime.closed, 1);
      runtime.hold!.completeError(const PartsError('failed'));
      await expectLater(
        made,
        throwsA(
          isA<DevicePictureError>()
              .having((e) => e.why, 'why', 'timeout')
              .having(
                (e) => e.toString(),
                'text',
                contains('took too long and was stopped [device image timeout]'),
              ),
        ),
      );
      expect(deviceImageTimeoutMs, deviceImageBound.inMilliseconds + 60000);
      device.dispose();
    });

    test('a runtime that fails: the app\'s words; a missing file reads the state again', () async {
      final runtime = _Runtime()..failWith = const PartsError('failed');
      final device = await _device(runtime);
      await expectLater(
        device.imageModel().generate(const ImageRequest(prompt: 'a fox'), AbortController().signal),
        throwsA(isA<DevicePictureError>().having((e) => e.why, 'why', 'failed')),
      );
      expect(runtime.closed, 1);
      device.dispose();
    });
  });

  group('guard: the catalogue', () {
    test('pinned: a 40-digit commit, huggingface.co, sizes and SHA-256 of every file', () {
      final m = lcmDreamshaper;
      expect(m.revision, matches(RegExp(r'^[0-9a-f]{40}$')));
      for (final f in m.files) {
        expect(f.sha256, matches(RegExp(r'^[0-9a-f]{64}$')), reason: f.path);
        expect(f.bytes, greaterThan(0), reason: f.path);
        expect(f.repo, isNull);
        expect(isModelFileUrl(m, fileUrl(m, f)), isTrue);
        expect(
          fileUrl(m, f),
          startsWith('https://huggingface.co/${m.repo}/resolve/${m.revision}/'),
        );
      }
      expect(m.bytes, 1059962 + 524619 + 492588002 + 3054356 + 860934400 + 198093688);
    });
    test('every part, its weights and every file the loop reads is a pinned file', () {
      final paths = {for (final f in lcmDreamshaper.files) f.path};
      expect(
        paths,
        containsAll({
          ...lcmDreamshaper.parts.values,
          ...lcmDreamshaper.externalData.keys,
          ...lcmDreamshaper.externalData.values,
          ...lcmDreamshaper.texts,
        }),
      );
      expect(lcmDreamshaper.parts.keys, ['text', 'unet', 'vae']);
    });
    test('its licence: OpenRAIL-M, its own text at the pinned commit', () {
      expect(lcmDreamshaper.license, 'OpenRAIL-M');
      expect(
        lcmDreamshaper.licenseTextUrl,
        'https://huggingface.co/${lcmDreamshaper.repo}/blob/${lcmDreamshaper.revision}/LICENSE',
      );
    });
    test('nothing is downloaded without the consent, and only with ITS size', () async {
      var asked = 0;
      final device = DevicePicturesController(
        store: () async => _Store(),
        fetch: (url, signal) {
          asked++;
          throw StateError('no');
        },
        runtimeOf: (m, s) => _Runtime(),
      );
      await device.download(const DownloadConsent('mdeberta-v3-xnli', 338997033));
      await device.download(DownloadConsent(lcmDreamshaper.id, lcmDreamshaper.bytes + 1));
      expect(asked, 0);
      expect(device.status.phase, 'failed');
      device.dispose();
    });
  });
}
