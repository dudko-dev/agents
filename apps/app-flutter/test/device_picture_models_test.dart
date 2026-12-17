// The app's FOUR models of pictures on this device (`picture_catalog.dart`): where each runs (the
// catalogue per platform, never one dropped from the picker), each consent naming its licence with
// a link and what it forbids, the guarded download for each (its pinned files only, its consent's
// exact size, the size and SHA-256 of every file, Stop), SANA-Sprint's stages off the web over fake
// sessions (each stage's runtime let go before the next), the web build's graphics-chip path over a
// fake worker, the spec the worker is handed, Gemma's tokenizer held to transformers.js
// (`tool/gen_pictures.mjs`), and the picker at 320 px. Each `guard:` test was seen to fail with its
// guard broken.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/i18n.dart';
import 'package:dudko_agent_app/app/images.dart' show deviceImageProvider;
import 'package:dudko_agent_app/ondevice/parts.dart';
import 'package:dudko_agent_app/pictures/gemma_tokenizer.dart';
import 'package:dudko_agent_app/pictures/lcm.dart';
import 'package:dudko_agent_app/pictures/picture_catalog.dart';
import 'package:dudko_agent_app/pictures/picture_worker_spec.dart';
import 'package:dudko_agent_app/pictures/pictures.dart';
import 'package:dudko_agent_app/pictures/pictures_ui.dart';
import 'package:dudko_agent_app/pictures/sana.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/download.dart';
import 'package:dudko_agent_app/settings/controls.dart' show SelectBox;
import 'package:dudko_agent_app/speech/asr.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'demo_app_test.dart' show harness, pumpApp, settle, openSettings, tap;

const _web = PicturePlatform(web: true);
const _webGpu = PicturePlatform(web: true, webgpu: true);
const _webF16 = PicturePlatform(web: true, webgpu: true, f16: true);
const _desktop = PicturePlatform(web: false, desktop: true);
const _phone = PicturePlatform(web: false);

/// Files kept in memory by address; [fill] makes a model whole.
class _Store implements ModelFileStore {
  final files = <String, int>{};
  final kept = <String, Uint8List>{};
  void fill(DeviceImageModel m) {
    for (final f in m.files) {
      files[fileUrl(m, f)] = f.bytes;
    }
  }

  @override
  Future<int?> sizeOf(String url) async => files[url];
  @override
  Future<ModelFileSink> create(String url) async => _Sink(this, url);
  @override
  Future<List<String>> keys() async => files.keys.toList();
  @override
  Future<void> delete(String url) async => files.remove(url);
}

class _Sink implements ModelFileSink {
  _Sink(this.store, this.url);
  final _Store store;
  final String url;
  var _n = 0;
  @override
  Future<void> add(Uint8List bytes) async => _n += bytes.length;
  @override
  Future<void> commit() async => store.files[url] = _n;
  @override
  Future<void> discard() async => _n = 0;
}

/// Hugging Face as a script: every pinned address answers [body] (its bytes, lazily).
class _Hub {
  final asked = <Uri>[];
  Stream<List<int>> Function(Uri url) body = (_) => const Stream.empty();
  Future<FetchAnswer> call(Uri url, AbortSignal signal) async {
    asked.add(url);
    return FetchAnswer(status: 200, url: url, body: body(url));
  }
}

Stream<List<int>> _zeros(int n) async* {
  const chunk = 1 << 20;
  for (var done = 0; done < n; done += chunk) {
    yield Uint8List(done + chunk > n ? n - done : chunk);
  }
}

Future<FetchAnswer> _noFetch(Uri url, AbortSignal signal) =>
    throw StateError('nothing is fetched here');

/// SANA-Sprint's stages as fake sessions: the shapes the loop expects, what it asked, what closed.
class _SanaStage extends PartsRuntime {
  _SanaStage(this.part, this.log);
  final String part;
  final List<String> log;
  Completer<void>? hold;

  @override
  Future<Map<String, Uint8List>> start() async {
    log.add('start $part');
    return {if (part == 'encoder') sanaTokenizerPath: utf8.encode('{}')};
  }

  @override
  Future<Map<String, SttTensor>> run(
    String name,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) async {
    expect(name, part);
    log.add('run $name');
    await hold?.future;
    switch (name) {
      case 'encoder':
        final shape = (feeds['embeds']! as FeedTensor).tensor.shape;
        expect(shape[2], Sana.embedWidth);
        return {'hidden': SttTensor('float32', shape, Float32List(shape[1] * Sana.embedWidth))};
      case 'transformer':
        expect((feeds['latents']! as FeedTensor).tensor.shape, [1, 32, 32, 32]);
        expect((feeds['timestep']! as FeedTensor).tensor.type, 'float32');
        expect((feeds['guidance']! as FeedTensor).tensor.floats, [closeTo(0.45, 1e-6)]);
        return {
          'velocity': SttTensor('float32', [1, 32, 32, 32], Float32List(32 * 32 * 32)),
        };
      default:
        return {
          'image': SttTensor('float32', [1, 3, 1024, 1024], Float32List(3 * 1024 * 1024)),
        };
    }
  }

  @override
  Future<void> clear() async {}

  @override
  void close() => log.add('close $part');
}

Future<SanaRow> _zeroRow(int id) async =>
    (q: Uint8List(Sana.rowBytes), scales: Uint8List(Sana.scaleBytes));

/// The web build's worker, faked: what it was asked, a picture back (or a failure).
class _Gpu implements GpuPictures {
  final asked = <String>[];
  Object? failWith;
  @override
  Future<LcmPicture> paint(
    DeviceImageModel model,
    String prompt, {
    required AbortSignal signal,
    void Function(int done, int total)? onStep,
  }) async {
    asked.add('${model.id}: $prompt');
    if (failWith != null) throw failWith!;
    onStep?.call(1, 1);
    return LcmPicture(Uint8List(model.size * model.size * 3), model.size, model.size);
  }
}

SelectBox<String> _select(WidgetTester tester, String key) =>
    tester.widget<SelectBox<String>>(find.byKey(ValueKey(key)));

Future<void> _pick(WidgetTester tester, String key, String value) async {
  await tester.ensureVisible(find.byKey(ValueKey(key)));
  _select(tester, key).onChanged!(value);
  await settle(tester);
}

void main() {
  group('where each model runs', () {
    test('the catalogue per platform: every model listed, each with where it runs', () {
      String? fit(DeviceImageModel m, PicturePlatform p) => pictureFit(m, p);
      final table = {
        for (final m in deviceImageModels)
          m.id: [
            for (final p in [_web, _webGpu, _webF16, _desktop, _phone]) fit(m, p),
          ],
      };
      expect(table, {
        'janus-pro-1b': ['noWebgpu', null, null, 'webOnly', 'webOnly'],
        'lcm-dreamshaper-v7': [null, null, null, null, null],
        'flux2-klein-4b': ['noWebgpu', 'noF16', null, 'webOnly', 'webOnly'],
        'sana-sprint-0.6b': ['noWebgpu', 'noF16', null, null, 'desktopOnly'],
      });
      expect(
        [for (final m in deviceImageModels) m.id],
        ['janus-pro-1b', 'lcm-dreamshaper-v7', 'flux2-klein-4b', 'sana-sprint-0.6b'],
      );
      expect([for (final m in picturesHere(_phone)) m.id], ['lcm-dreamshaper-v7']);
      expect(
        [for (final m in picturesHere(_desktop)) m.id],
        ['lcm-dreamshaper-v7', 'sana-sprint-0.6b'],
      );
      expect(picturesHere(_webF16).length, 4);
    });

    test('a controller for each model that runs here, why for the others', () {
      final device = DevicePictures.of(
        platform: _desktop,
        store: () async => _Store(),
        fetch: _noFetch,
        runtimeOf: (_, _) => throw StateError('no runtime'),
      );
      addTearDown(device.dispose);
      expect(device.controllers.keys, ['lcm-dreamshaper-v7', 'sana-sprint-0.6b']);
      expect(device.whyNot(janusPro), 'webOnly');
      expect(device.whyNot(flux2Klein), 'webOnly');
      expect(device.whyNot(sanaSprint), isNull);
      expect(device.of('sana-sprint-0.6b').model, sanaSprint);
      // A model that does not run here (a setting from the web build): LCM-Dreamshaper's.
      expect(device.of('janus-pro-1b').model, lcmDreamshaper);
      final rows = pictureRows(
        device,
        choiceOf: (c) =>
            pictureChoice(c, web: false, runtimeNote: 'R.', keptWhere: 'K', onOpenLink: (_) {}),
      );
      expect([for (final r in rows) r.id], [for (final m in deviceImageModels) m.id]);
      expect([for (final r in rows) r.choice != null], [false, true, false, true]);
      expect(rows[0].whyNote, tr('fl.img.webOnly', {'model': janusPro.label}));
      expect(rows[3].choice!.alsoUnder, sanaSprint.alsoUnder);
    });
  });

  group('guard: the catalogue', () {
    for (final m in deviceImageModels) {
      test('${m.label}: pinned - a 40-digit commit, huggingface.co, sizes and SHA-256', () {
        expect(m.revision, matches(RegExp(r'^[0-9a-f]{40}$')));
        expect(m.files, isNotEmpty);
        for (final f in m.files) {
          expect(f.sha256, matches(RegExp(r'^[0-9a-f]{64}$')), reason: f.path);
          expect(f.bytes, greaterThan(0), reason: f.path);
          expect(isModelFileUrl(m, fileUrl(m, f)), isTrue, reason: f.path);
          expect(fileUrl(m, f), startsWith('https://huggingface.co/'));
        }
        final paths = {for (final f in m.files) f.path};
        expect(paths, containsAll(m.parts.values));
        expect(paths, containsAll(m.texts));
        for (final shards in m.partData.values) {
          expect(paths, containsAll(shards));
        }
        // A part's shards are under 2 GiB each (what an ArrayBuffer holds on the web).
        for (final f in m.files) {
          expect(f.bytes, lessThan(2 * 1024 * 1024 * 1024), reason: f.path);
        }
      });
    }

    test('the licences as the app names them, and what each forbids', () {
      expect(janusPro.license, 'DeepSeek Model License');
      expect(janusPro.restrictions, UseRestrictions.deepseek);
      expect(lcmDreamshaper.restrictions, UseRestrictions.rail);
      expect(flux2Klein.license, 'Apache-2.0');
      expect(flux2Klein.restrictions, isNull);
      expect(sanaSprint.license, 'Apache-2.0');
      expect(sanaSprint.restrictions, UseRestrictions.gemma);
      expect(sanaSprint.alsoUnder?.url, 'https://ai.google.dev/gemma/terms');
      for (final m in deviceImageModels) {
        expect(Uri.parse(m.licenseTextUrl).scheme, 'https', reason: m.id);
      }
    });

    test('SANA-Sprint\'s tokenizer from the original repository, at its own commit', () {
      final f = sanaSprint.file(sanaTokenizerPath);
      expect(f.repo, 'Efficient-Large-Model/Sana_Sprint_0.6B_1024px_diffusers');
      expect(f.revision, matches(RegExp(r'^[0-9a-f]{40}$')));
      expect(
        fileUrl(sanaSprint, f),
        'https://huggingface.co/${f.repo}/resolve/${f.revision}/$sanaTokenizerPath',
      );
      // Its table: a row of 4-bit values and a 16-bit scale per block, for every token.
      expect(sanaSprint.file(sanaTablePath).bytes, Sana.vocab * Sana.rowBytes);
      expect(sanaSprint.file(sanaScalesPath).bytes, Sana.vocab * Sana.scaleBytes);
    });
  });

  group('guard: the download of each model', () {
    for (final m in deviceImageModels) {
      test('${m.label}: nothing without ITS consent at ITS size', () async {
        final hub = _Hub();
        final c = DevicePicturesController(
          model: m,
          store: () async => _Store(),
          fetch: hub.call,
          runtimeOf: (_, _) => throw StateError('no runtime'),
        );
        addTearDown(c.dispose);
        await c.download(DownloadConsent(m.id, m.bytes + 1));
        await c.download(DownloadConsent(m.id, m.bytes - 1));
        await c.download(
          DownloadConsent(lcmDreamshaper.id == m.id ? janusPro.id : lcmDreamshaper.id, m.bytes),
        );
        expect(hub.asked, isEmpty);
        expect(c.status.phase, 'failed');
        expect(c.status.refused, 'consent');
      });
    }

    test('SANA-Sprint: a file short of its size is refused, nothing kept', () async {
      final hub = _Hub()..body = (_) => Stream.value(Uint8List(10));
      final store = _Store();
      final c = DevicePicturesController(
        model: sanaSprint,
        store: () async => store,
        fetch: hub.call,
        runtimeOf: (_, _) => throw StateError('no runtime'),
      );
      addTearDown(c.dispose);
      await c.download(DownloadConsent(sanaSprint.id, sanaSprint.bytes));
      expect(hub.asked.first.toString(), fileUrl(sanaSprint, sanaSprint.files.first));
      expect(c.status.refused, 'size');
      expect(store.files, isEmpty);
    });

    test('SANA-Sprint: the right size with other bytes is refused by its SHA-256', () async {
      final hub = _Hub()..body = (_) => _zeros(sanaSprint.files.first.bytes);
      final store = _Store();
      final c = DevicePicturesController(
        model: sanaSprint,
        store: () async => store,
        fetch: hub.call,
        runtimeOf: (_, _) => throw StateError('no runtime'),
      );
      addTearDown(c.dispose);
      await c.download(DownloadConsent(sanaSprint.id, sanaSprint.bytes));
      expect(c.status.refused, 'hash');
      expect(store.files, isEmpty);
      expect(hub.asked, hasLength(1));
    });

    test('FLUX.2 klein: Stop ends the download, nothing half-kept', () async {
      final gate = StreamController<List<int>>();
      final hub = _Hub()..body = (_) => gate.stream;
      final store = _Store();
      final c = DevicePicturesController(
        model: flux2Klein,
        store: () async => store,
        fetch: hub.call,
        runtimeOf: (_, _) => throw StateError('no runtime'),
      );
      addTearDown(c.dispose);
      final going = c.download(DownloadConsent(flux2Klein.id, flux2Klein.bytes));
      gate.add(Uint8List(100));
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(c.status.phase, 'downloading');
      c.stop();
      unawaited(gate.close());
      await going;
      expect(c.status.phase, 'stopped');
      expect(store.files, isEmpty);
    });
  });

  group('the consent of each model', () {
    test('its own words, its licence and what it forbids - on the web and off it', () {
      String what(DeviceImageModel m, {required bool web}) =>
          pictureConsentWhat(m, web: web)('1 GB', keptWhere: 'KEPT', runtime: 'RUNTIME.');
      expect(what(janusPro, web: true), allOf(contains('384 × 384'), contains('huggingface.co')));
      expect(what(flux2Klein, web: true), contains('512 × 512'));
      expect(what(sanaSprint, web: true), contains('1024 × 1024'));
      expect(what(janusPro, web: true), contains(pictureGpuRuntimeSize));
      // Off the web SANA-Sprint runs on the processor: the app's runtime, where it is kept.
      expect(
        what(sanaSprint, web: false),
        allOf(contains('1024 × 1024'), contains('KEPT'), contains('RUNTIME.')),
      );
      expect(what(lcmDreamshaper, web: true), allOf(contains('512 × 512'), contains('KEPT')));
      expect(
        pictureUseRestrictions(janusPro),
        tr('od.imageLicence', {'license': janusPro.license}),
      );
      expect(pictureUseRestrictions(sanaSprint), contains('Gemma'));
      expect(pictureUseRestrictions(flux2Klein), isNull);
      expect(
        pictureDetail(sanaSprint, web: true),
        contains(formatModelSize(sanaSprint.gpuMemory!)),
      );
      expect(pictureDetail(sanaSprint, web: false), contains(formatModelSize(sanaSprint.memory!)));
      expect(pictureDetail(lcmDreamshaper, web: false), isNull);
    });

    test('why a model is not here, short and whole', () {
      expect(pictureWhyNot(janusPro, 'webOnly').note, contains('Janus-Pro-1B'));
      expect(pictureWhyNot(flux2Klein, 'noF16').note, contains('shader-f16'));
      expect(pictureWhyNot(sanaSprint, 'noWebgpu').note, contains('WebGPU'));
      expect(pictureWhyNot(sanaSprint, 'desktopOnly').note, contains('macOS, Linux, Windows'));
      for (final why in ['webOnly', 'desktopOnly', 'noWebgpu', 'noF16', 'absent']) {
        expect(pictureWhyNot(janusPro, why).short, isNotEmpty);
      }
    });
  });

  group('SANA-Sprint off the web, in stages', () {
    Future<(DevicePicturesController, List<String>, _Store)> sana({Completer<void>? hold}) async {
      final store = _Store()..fill(sanaSprint);
      final log = <String>[];
      final c = DevicePicturesController(
        model: sanaSprint,
        store: () async => store,
        fetch: _noFetch,
        runtimeOf: (m, s) {
          expect(m, isA<StageModel>());
          final part = (m as StageModel).part;
          return _SanaStage(part, log)..hold = part == 'transformer' ? hold : null;
        },
        rowsOf: (m, s) => _zeroRow,
        tokenize: (json, texts) async => [
          for (final t in texts) [for (var i = 0; i < (t.length ~/ 40); i++) 1000 + i],
        ],
      );
      await c.refresh();
      return (c, log, store);
    }

    test('encoder, transformer, decoder - each let go before the next; a 1024 px PNG', () async {
      final (c, log, _) = await sana();
      addTearDown(c.dispose);
      final steps = <(int, int)?>[];
      c.progress.addListener(() => steps.add(c.progress.value));
      final png = await c.paint('a red fox', AbortController().signal);
      expect(png.sublist(1, 4), utf8.encode('PNG'));
      final ihdr = ByteData.sublistView(png, 16, 24);
      expect([ihdr.getUint32(0), ihdr.getUint32(4)], [1024, 1024]);
      expect(log, [
        'start encoder',
        'run encoder',
        'close encoder',
        'start transformer',
        'run transformer',
        'run transformer',
        'close transformer',
        'start vae',
        'run vae',
        'close vae',
      ]);
      // The chat's line: loading while the encoder starts, then each stage's share.
      expect(steps, [(0, 0), (0, 4), (1, 4), (2, 4), (3, 4), (4, 4), null]);
    });

    test('the chat line\'s Stop ends this picture only, said as stopped', () async {
      final hold = Completer<void>();
      final (c, log, _) = await sana(hold: hold);
      addTearDown(c.dispose);
      final going = c.paint('a red fox', AbortController().signal);
      while (!log.contains('run transformer')) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      c.stopPicture();
      expect(log.last, 'close transformer');
      hold.complete();
      await expectLater(
        going,
        throwsA(isA<DevicePictureError>().having((e) => e.why, 'why', 'stopped')),
      );
      expect(c.progress.value, isNull);
    });

    test('guard: Stop ends the stage running at once, and is a stop', () async {
      final hold = Completer<void>();
      final (c, log, _) = await sana(hold: hold);
      addTearDown(c.dispose);
      final stop = AbortController();
      final going = c.paint('a red fox', stop.signal);
      while (!log.contains('run transformer')) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      stop.abort();
      expect(log.last, 'close transformer');
      hold.complete();
      await expectLater(going, throwsA(isA<AbortError>()));
      expect(log, isNot(contains('start vae')));
    });

    test('guard: on a phone it is never offered, and never started', () async {
      final device = DevicePictures.of(
        platform: _phone,
        store: () async => _Store()..fill(sanaSprint),
        fetch: _noFetch,
        runtimeOf: (_, _) => throw StateError('never started'),
      );
      addTearDown(device.dispose);
      expect(device.controllers.containsKey(sanaSprint.id), isFalse);
      expect(device.whyNot(sanaSprint), 'desktopOnly');
    });

    test('without its tokenizer and table here it does not run', () async {
      final store = _Store()..fill(sanaSprint);
      final c = DevicePicturesController(
        model: sanaSprint,
        store: () async => store,
        fetch: _noFetch,
        runtimeOf: (_, _) => throw StateError('never started'),
      );
      addTearDown(c.dispose);
      await c.refresh();
      await expectLater(
        c.paint('a fox', AbortController().signal),
        throwsA(isA<DevicePictureError>().having((e) => e.why, 'why', 'failed')),
      );
    });

    test('the table\'s rows: (nibble − 8) × the block\'s 16-bit scale', () async {
      final q = Uint8List(Sana.rowBytes)..[0] = 0x9f; // column 0: 15, column 1: 9
      final scales = Uint8List(Sana.scaleBytes);
      ByteData.sublistView(scales).setUint16(0, 0x3800, Endian.little); // 0.5
      final rows = await sanaEmbeddings([5], (id) async => (q: q, scales: scales));
      expect(rows[0], 3.5);
      expect(rows[1], 0.5);
      expect(rows[2], -4.0);
      expect(rows[32], 0);
      await expectLater(sanaEmbeddings([Sana.vocab], _zeroRow), throwsFormatException);
      await expectLater(
        sanaEmbeddings([1], (id) async => (q: Uint8List(3), scales: scales)),
        throwsFormatException,
      );
    });

    test('the ids and the rows the caption keeps, as the app\'s sanaIds', () {
      final r = sanaIds([10, 11, 12], [10, 11, 12, 20, 21]);
      expect(r.ids, [Sana.bos, 10, 11, 12, 20, 21]);
      expect(r.keep, [0, 3, 4, 5]);
      final long = sanaIds([1], List.generate(400, (i) => i));
      expect(long.ids.length, 2 + Sana.maxSequence - 2);
    });
  });

  group('the web build\'s graphics chip', () {
    test('a WebGPU model goes to the worker; LCM-Dreamshaper stays on the processor', () async {
      final gpu = _Gpu();
      final store = _Store()
        ..fill(janusPro)
        ..fill(lcmDreamshaper);
      final janus = DevicePicturesController(
        model: janusPro,
        store: () async => store,
        fetch: _noFetch,
        runtimeOf: (_, _) => throw StateError('not the processor'),
        gpu: gpu,
      );
      addTearDown(janus.dispose);
      await janus.refresh();
      final steps = <(int, int)?>[];
      janus.progress.addListener(() => steps.add(janus.progress.value));
      final png = await janus.paint('a red fox', AbortController().signal);
      // The chat's line: loading, then the worker's own steps.
      expect(steps, [(0, 0), (1, 1), null]);
      final ihdr = ByteData.sublistView(png, 16, 24);
      expect([ihdr.getUint32(0), ihdr.getUint32(4)], [384, 384]);
      expect(gpu.asked, ['janus-pro-1b: a red fox']);
    });

    test('guard: no graphics chip for it - the app\'s words, not a provider instead', () async {
      final gpu = _Gpu()..failWith = const PartsError('no-gpu');
      final store = _Store()..fill(flux2Klein);
      final c = DevicePicturesController(
        model: flux2Klein,
        store: () async => store,
        fetch: _noFetch,
        runtimeOf: (_, _) => throw StateError('not the processor'),
        gpu: gpu,
      );
      addTearDown(c.dispose);
      await c.refresh();
      await expectLater(
        c.paint('a fox', AbortController().signal),
        throwsA(isA<DevicePictureError>().having((e) => e.why, 'why', 'no-gpu')),
      );
    });

    test('the worker is handed only the model\'s pinned files, its parts and stages', () {
      for (final m in [janusPro, flux2Klein, sanaSprint]) {
        final spec = jsonDecode(pictureWorkerSpec(m)) as Map<String, Object?>;
        expect(spec['id'], m.id);
        expect(spec['painter'], m.painter.name);
        final files = spec['files'] as List;
        expect(files.length, m.files.length);
        for (final f in files.cast<Map<String, Object?>>()) {
          expect(isModelFileUrl(m, f['url'] as String), isTrue);
          expect(f['sha256'], matches(RegExp(r'^[0-9a-f]{64}$')));
        }
      }
      expect(pictureStages(janusPro), ['whole']);
      expect(pictureStages(sanaSprint), ['encode', 'denoise', 'decode']);
      expect(pictureWorkerUrl, 'pictures/picture-worker.js');
    });
  });

  group('Gemma\'s tokenizer, as transformers.js', () {
    final fixture =
        jsonDecode(File('test/fixtures/sana_tokens.json').readAsStringSync())
            as Map<String, Object?>;
    final tokenizer = GemmaTokenizer.fromJson(fixture['tokenizer'] as Map<String, Object?>);
    final cases = (fixture['cases'] as List).cast<List<Object?>>();

    test('the pipeline\'s instruction is the app\'s', () {
      expect(cases.first[0], sanaInstruction);
      expect(sanaTexts('  A Fox ').last, '${sanaInstruction}a fox');
    });

    test('every text as the app tokenizes it', () {
      for (final c in cases) {
        expect(
          tokenizer.encode(c[0] as String),
          (c[1] as List).cast<int>(),
          reason: c[0] as String,
        );
      }
    });
  });

  group('the picker', () {
    for (final width in [320.0, 390.0]) {
      testWidgets('every model listed with where it runs; each consent its own ($width px)', (
        tester,
      ) async {
        final h = await harness(tester);
        final store = _Store();
        final hub = _Hub();
        final opened = <Uri>[];
        final device = DevicePictures.of(
          platform: _desktop,
          store: () async => store,
          fetch: hub.call,
          runtimeOf: (_, _) => throw StateError('no picture is made here'),
        );
        addTearDown(device.dispose);
        final app = await pumpApp(
          tester,
          h,
          size: Size(width, 760),
          pictureModel: device,
          openLink: (url) async => opened.add(url),
        );
        await openSettings(tester, 'images');
        await _pick(tester, 'image-provider', 'device');
        // The four, in the app's order: the two that run here, the two that do not with why.
        final options = _select(tester, 'image-device-model').options;
        expect(options.map((o) => o.value), [for (final m in deviceImageModels) m.id]);
        expect(options[0].label, contains(tr('fl.pick.why.webOnly')));
        expect(options[2].label, contains(tr('fl.pick.why.webOnly')));
        expect(options[3].label, contains(sanaSprint.label));
        // One that does not run here: said, and nothing to download.
        await _pick(tester, 'image-device-model', janusPro.id);
        expect(find.byKey(const ValueKey('image-not-here')), findsOneWidget);
        expect(find.text(tr('fl.img.webOnly', {'model': janusPro.label})), findsOneWidget);
        expect(find.byKey(const ValueKey('device-consent')), findsNothing);
        // SANA-Sprint: its consent, its licences linked, Gemma's terms among them.
        await _pick(tester, 'image-device-model', sanaSprint.id);
        expect(find.byKey(const ValueKey('image-not-here')), findsNothing);
        final what = tester.widget<Text>(find.byKey(const ValueKey('device-consent-text'))).data!;
        expect(what, allOf(contains('1024 × 1024'), contains(formatModelSize(sanaSprint.bytes))));
        expect(
          tester.widget<Text>(find.byKey(const ValueKey('device-use-restrictions'))).data,
          pictureUseRestrictions(sanaSprint),
        );
        expect(find.byKey(const ValueKey('device-consent-licence-link')), findsOneWidget);
        await tester.ensureVisible(find.byKey(const ValueKey('device-also-under-link')));
        await tap(tester, find.byKey(const ValueKey('device-also-under-link')));
        expect(opened.map((u) => '$u'), contains('https://ai.google.dev/gemma/terms'));
        expect(hub.asked, isEmpty);
        expect(tester.takeException(), isNull);
        // Whole on the device: the setting becomes it.
        store.fill(sanaSprint);
        await tester.runAsync(device.of(sanaSprint.id).refresh);
        await settle(tester);
        expect(app.settings.deviceImageModel, sanaSprint.id);
        expect(app.settings.imageProvider, deviceImageProvider);
        expect(find.text(pictureNote(sanaSprint)), findsOneWidget);
        expect(tester.takeException(), isNull);
      });
    }
  });
}
