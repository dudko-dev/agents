// Speech to text end to end off the web: the real files of Whisper base and Moonshine base, ONNX
// Runtime's real native library through `ort_ffi.dart` in the engine's isolate, a real recording
// (JFK's "ask not", public domain), the text held to the APP's pipeline's
// (`test/fixtures/stt_runs.json`, transformers.js on the same files): once, and three times over
// (Whisper's overlapping 30-second windows); NVIDIA's four held the same way to the app's
// `nemo.ts` and transformers.js pipeline (`test/fixtures/stt_nemo_runs.json`,
// `tool/gen_stt_nemo.mjs`), each skipped when its folder is not in DUDKO_STT_ROOT. Skipped unless DUDKO_ORT_LIBRARY names the library,
// DUDKO_STT_ROOT a folder holding the models as the app keeps them
// (`huggingface.co/<repo>/resolve/<commit>/...`) and DUDKO_STT_AUDIO the recording (16 kHz mono
// 16-bit WAV, checked against the fixture's SHA-256): nothing is downloaded here.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortController;
import 'package:dudko_agent_demo/search/device/catalog.dart';
import 'package:dudko_agent_demo/search/device/store_native.dart';
import 'package:dudko_agent_demo/speech/stt_catalog.dart';
import 'package:dudko_agent_demo/speech/stt_engine.dart';
import 'package:dudko_agent_demo/speech/stt_engine_native.dart';
import 'package:dudko_agent_demo/speech/wav.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final lib = Platform.environment['DUDKO_ORT_LIBRARY'];
  final root = Platform.environment['DUDKO_STT_ROOT'];
  final audio = Platform.environment['DUDKO_STT_AUDIO'];
  final skip = lib == null || root == null || audio == null
      ? 'needs DUDKO_ORT_LIBRARY, DUDKO_STT_ROOT and DUDKO_STT_AUDIO (a real model and runtime)'
      : null;
  final runs = jsonDecode(File('test/fixtures/stt_runs.json').readAsStringSync()) as Map;
  final nemoRuns = jsonDecode(File('test/fixtures/stt_nemo_runs.json').readAsStringSync()) as Map;
  // A model whose files are not under the root is skipped (they are big: one may be absent).
  String? skipOf(DeviceSpeechModel m) =>
      skip ??
      (File(
            FileModelStore(Directory(root!)).pathOf(modelFileUrl(m, m.files.first.path)),
          ).existsSync()
          ? null
          : '${m.id} is not in DUDKO_STT_ROOT');

  late Float32List once;
  late Float32List thrice;
  setUpAll(() {
    if (skip != null) return;
    final bytes = File(audio!).readAsBytesSync();
    expect(sha256.convert(bytes).toString(), (runs['audio'] as Map)['sha256']);
    once = decodeWav(bytes);
    thrice = Float32List(once.length * 3);
    for (var k = 0; k < 3; k++) {
      thrice.setRange(k * once.length, (k + 1) * once.length, once);
    }
  });

  for (final model in [whisperBase, moonshineBase, parakeetCtc, parakeetTdt, canary, nemotron]) {
    test(
      '${model.label}: the app\'s text, once and three times over',
      () async {
        final want = (runs[model.id] ?? nemoRuns[model.id]) as Map;
        final engine = nativeSttEngine(model, FileModelStore(Directory(root!)));
        try {
          final signal = AbortController().signal;
          final language = sttLanguage(model, 'en');
          final watch = Stopwatch()..start();
          final a = await engine.transcribe(once, language: language, signal: signal);
          final first = watch.elapsedMilliseconds;
          final b = await engine.transcribe(thrice, language: language, signal: signal);
          // ignore: avoid_print
          print(
            '${model.id}: "$a" ($first ms with loading), three times ${watch.elapsedMilliseconds - first} ms',
          );
          expect(a, want['once']);
          expect(b, want['thrice']);
        } finally {
          engine.close();
        }
      },
      skip: skipOf(model),
      timeout: const Timeout(Duration(minutes: 10)),
    );
  }

  test(
    'a graph\'s weights apart that are not their pinned self: missing, and deleted',
    () async {
      final tmp = Directory.systemTemp.createTempSync('stt-broken-');
      try {
        final store = FileModelStore(tmp);
        const broken = 'decoder.onnx.data';
        for (final f in nemotron.files) {
          final from = FileModelStore(Directory(root!)).pathOf(modelFileUrl(nemotron, f.path));
          final to = store.pathOf(modelFileUrl(nemotron, f.path));
          Directory(File(to).parent.path).createSync(recursive: true);
          if (f.path == broken) {
            File(to).writeAsBytesSync(File(from).readAsBytesSync()..[100] ^= 1);
          } else {
            Link(to).createSync(from);
          }
        }
        final engine = nativeSttEngine(nemotron, store);
        await expectLater(
          engine.transcribe(once, signal: AbortController().signal),
          throwsA(isA<SttEngineError>().having((e) => e.kind, 'kind', 'missing')),
        );
        // Deleted once every file was hashed again (hundreds of MB: seconds).
        final file = File(store.pathOf(modelFileUrl(nemotron, broken)));
        for (var i = 0; i < 600 && file.existsSync(); i++) {
          await Future<void>.delayed(const Duration(milliseconds: 100));
        }
        expect(file.existsSync(), isFalse);
      } finally {
        tmp.deleteSync(recursive: true);
      }
    },
    skip: skipOf(nemotron),
    timeout: const Timeout(Duration(minutes: 3)),
  );

  test(
    'a stop ends the run at once, and the next one starts the runtime again',
    () async {
      final engine = nativeSttEngine(whisperBase, FileModelStore(Directory(root!)));
      try {
        final stop = AbortController();
        final run = engine.transcribe(thrice, language: 'en', signal: stop.signal);
        await Future<void>.delayed(const Duration(milliseconds: 1500));
        stop.abort();
        await expectLater(run, throwsA(anything));
        final again = await engine.transcribe(
          once,
          language: 'en',
          signal: AbortController().signal,
        );
        expect(again, (runs['whisper-base'] as Map)['once']);
      } finally {
        engine.close();
      }
    },
    skip: skipOf(whisperBase),
    timeout: const Timeout(Duration(minutes: 5)),
  );

  test('a file that is not its pinned self: missing, and deleted', () async {
    final tmp = Directory.systemTemp.createTempSync('stt-broken-');
    try {
      final store = FileModelStore(tmp);
      for (final f in moonshineBase.files) {
        final from = FileModelStore(Directory(root!)).pathOf(modelFileUrl(moonshineBase, f.path));
        final to = store.pathOf(modelFileUrl(moonshineBase, f.path));
        Directory(File(to).parent.path).createSync(recursive: true);
        if (f.path == 'tokenizer.json') {
          File(to).writeAsStringSync('{}');
        } else {
          Link(to).createSync(from);
        }
      }
      final engine = nativeSttEngine(moonshineBase, store);
      await expectLater(
        engine.transcribe(once, signal: AbortController().signal),
        throwsA(isA<SttEngineError>().having((e) => e.kind, 'kind', 'missing')),
      );
      // The broken file is deleted (shortly after): the model reads as not here.
      final broken = File(store.pathOf(modelFileUrl(moonshineBase, 'tokenizer.json')));
      for (var i = 0; i < 50 && broken.existsSync(); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 20));
      }
      expect(broken.existsSync(), isFalse);
    } finally {
      tmp.deleteSync(recursive: true);
    }
  }, skip: skipOf(moonshineBase));
}
