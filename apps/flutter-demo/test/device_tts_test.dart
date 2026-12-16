// Reading aloud ON THIS DEVICE (`lib/tts/`): the guards of a voice model's download - files of
// other repositories (misaki's lexicons, the G2P fallback) each at its own pinned commit, a file
// that names only half of that refused, another revision of each cleared, Delete keeping what
// another voice model still reads -, the catalogue (every pin, the licences, nothing excluded),
// the controller (no consent no request; the text's language; the app's words for a failure; a
// broken file read as gone), the settings, the language rule, and Settings → Voice → "Read by" as
// the app draws it: the consent with the size, the licence and its link (and Supertonic's use
// restrictions), nothing fetched before the yes, chosen once whole, its voices, Listen read by
// the model with nothing sent, Delete asked first.

import 'dart:async';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortError, AbortSignal;
import 'package:dudko_agent_demo/search/device/catalog.dart';
import 'package:dudko_agent_demo/search/device/device_ui.dart';
import 'package:dudko_agent_demo/search/device/download.dart';
import 'package:dudko_agent_demo/settings/controls.dart' show SelectBox;
import 'package:dudko_agent_demo/settings/demo_settings.dart';
import 'package:dudko_agent_demo/speech/stt_model.dart' show odSttFailed;
import 'package:dudko_agent_demo/tts/sayers.dart';
import 'package:dudko_agent_demo/tts/tts_catalog.dart';
import 'package:dudko_agent_demo/tts/tts_engine.dart';
import 'package:dudko_agent_demo/tts/tts_model.dart';
import 'package:dudko_agent_demo/tts/tts_ui.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show ReadAloudState, SpeechAudio, SpeechAudioPlayer, SpeechFailure, SpeechPlayback;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart' show harness, pumpApp, tap, settle, openSettings, chatOf, runTo;
import 'device_embedding_test.dart' show MemoryStore;
import 'helpers/scripted_gemini.dart';

const _rev = '0123456789abcdef0123456789abcdef01234567';
const _misakiRev = 'b65a6b4398e053983b9c360f0682b720e362859d';
const _bartRev = 'a5631b285d18d59483c32c0c3379cb9fac924f4b';

Uint8List _bytes(String s) =>
    Uint8List.fromList(List.generate(1500 + s.length, (i) => (i * 7 + s.length) & 0xff));

DeviceModelFile _file(String path, {String? repo, String? revision}) {
  final b = _bytes('${repo ?? ''}$path');
  return DeviceModelFile(
    path,
    b.length,
    sha256.convert(b).toString(),
    repo: repo,
    revision: revision,
  );
}

/// The phoneme data two voice models share (misaki's lexicon from a dataset, the fallback's
/// weights from a model repository).
final _gold = _file('us_gold.json', repo: 'datasets/hexgrad/misaki', revision: _misakiRev);
final _bart = _file('model.safetensors', repo: 'PeterReid/g2p_en_us', revision: _bartRev);

DeviceTtsModel _model(
  String id, {
  List<DeviceModelFile> extra = const [],
  TtsArch arch = TtsArch.kokoro,
  List<String> languages = const ['en'],
  bool useRestrictions = false,
  String license = 'Apache-2.0',
}) => DeviceTtsModel(
  id: id,
  label: 'Voice $id',
  repo: 'test-owner/$id',
  revision: _rev,
  license: license,
  licenseUrl: 'https://huggingface.co/test-owner/$id/blob/main/LICENSE',
  licenseHolder: 'test-owner',
  files: [_file('onnx/model.onnx'), _file('voices/v1.bin'), ...extra],
  arch: arch,
  voices: arch == TtsArch.supertonic ? const ['F1', 'M2'] : const ['af_heart', 'bf_emma'],
  languages: languages,
  useRestrictions: useRestrictions,
);

final _a = _model('kokoro-82m-en', extra: [_gold, _bart]);
final _b = _model('kitten-tts-2-mini-en', extra: [_gold]);
final _st = _model(
  'supertonic-3',
  arch: TtsArch.supertonic,
  languages: const ['en', 'de', 'ko'],
  useRestrictions: true,
  license: 'OpenRAIL-M',
);

/// Hugging Face as a script, for files of any repository: each address answers a redirect to its
/// CDN, the CDN the bytes.
class _Hub {
  _Hub(this.models);
  final List<DeviceModel> models;
  final asked = <Uri>[];

  Future<FetchAnswer> fetch(Uri url, AbortSignal signal) async {
    asked.add(url);
    for (final m in models) {
      for (final f in m.files) {
        if (fileUrl(m, f) == url.toString()) {
          return FetchAnswer(
            status: 302,
            url: url,
            location: 'https://cas-bridge.xethub.hf.co/files/${f.sha256}?sig=x',
            body: const Stream.empty(),
          );
        }
      }
    }
    final sha = url.pathSegments.last;
    for (final m in models) {
      for (final f in m.files) {
        if (f.sha256 == sha) {
          return FetchAnswer(
            status: 200,
            url: url,
            body: Stream.value(_bytes('${f.repo ?? ''}${f.path}')),
          );
        }
      }
    }
    return FetchAnswer(status: 404, url: url, body: const Stream.empty());
  }
}

class _Engine implements TtsEngine {
  final said = <({String text, String voice, String? language})>[];
  var closed = 0;
  Object? fail;
  int rate = 24000;

  @override
  Future<SaidAudio> say(
    String text,
    String voice, {
    String? language,
    required AbortSignal signal,
  }) async {
    said.add((text: text, voice: voice, language: language));
    if (fail case final e?) throw e;
    if (signal.aborted) throw signal.reason ?? AbortError();
    return SaidAudio(Float32List.fromList([0.25, -0.25, 0.5]), rate);
  }

  @override
  void close() => closed += 1;
}

class _Rig {
  _Rig([List<DeviceTtsModel>? models]) {
    final all = models ?? [_a, _b, _st];
    hub = _Hub(all);
    tts = DeviceTts({
      for (final m in all)
        m.id: DeviceTtsController(
          model: m,
          store: () async => store,
          fetch: hub.fetch,
          engineOf: (model, _, _) {
            made.add(model.id);
            return engine;
          },
          assets: () async => (rules: Uint8List(0), tagger: Uint8List(0)),
          others: [
            for (final o in all)
              if (o.id != m.id) o,
          ],
        ),
    });
  }
  late final _Hub hub;
  late final DeviceTts tts;
  final store = MemoryStore();
  final engine = _Engine();
  final made = <String>[];

  DeviceTtsController of(String id) => tts.controllers[id]!;

  Future<void> download(String id) async {
    final c = of(id);
    await c.download(DownloadConsent(c.model.id, c.model.bytes));
    expect(c.status.ready, isTrue, reason: '$id downloaded');
  }
}

/// A player that keeps what it was handed.
class _Player extends SpeechAudioPlayer {
  static final played = <SpeechAudio>[];
  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async {
    played.add(audio);
    onEnded();
  }

  @override
  void pause() {}
  @override
  Future<void> resume() async {}
  @override
  Future<void> stop() async {}
}

/// A reading that is over at once.
class _Done implements SpeechPlayback {
  _Done(void Function() on) {
    on();
  }
  @override
  void pause() {}
  @override
  void resume() {}
  @override
  void stop() {}
  @override
  Future<void> get done => Future.value();
}

SelectBox<String> _select(WidgetTester tester, String key) =>
    tester.widget<SelectBox<String>>(find.byKey(ValueKey(key)));

Future<void> _pick(WidgetTester tester, String key, String value) async {
  await tester.ensureVisible(find.byKey(ValueKey(key)));
  _select(tester, key).onChanged!(value);
  await settle(tester);
}

Future<void> _until(WidgetTester tester, bool Function() done) async {
  await tester.runAsync(() async {
    for (var i = 0; i < 100 && !done(); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
  });
  await settle(tester);
}

void main() {
  group('the download\'s guards for files of other repositories', () {
    test('guard: a file of another repository at its own commit is a model file; the same path '
        'under the model\'s own repository is not', () {
      expect(isModelFileUrl(_a, fileUrl(_a, _gold)), isTrue);
      expect(
        fileUrl(_a, _gold),
        'https://huggingface.co/datasets/hexgrad/misaki/resolve/$_misakiRev/us_gold.json',
      );
      expect(isModelFileUrl(_a, fileUrl(_a, _bart)), isTrue);
      expect(isModelFileUrl(_a, modelFileUrl(_a, 'us_gold.json')), isFalse);
      // Another commit of that repository, or the file under another repository: not its file.
      expect(isModelFileUrl(_a, fileUrl(_a, _gold).replaceFirst(_misakiRev, _rev)), isFalse);
      expect(
        isModelFileUrl(_a, fileUrl(_a, _gold).replaceFirst('hexgrad/misaki', 'hexgrad/other')),
        isFalse,
      );
    });

    test('guard: a file that names its repository without its commit (or the other way round) is '
        'refused, and so is a download of it', () async {
      final onlyRepo = _model(
        'half-a',
        extra: [DeviceModelFile('x.json', 10, 'a' * 64, repo: 'datasets/hexgrad/misaki')],
      );
      final onlyRev = _model(
        'half-b',
        extra: [DeviceModelFile('x.json', 10, 'a' * 64, revision: _misakiRev)],
      );
      expect(isModelFileUrl(onlyRepo, fileUrl(onlyRepo, onlyRepo.files.last)), isFalse);
      expect(isModelFileUrl(onlyRev, fileUrl(onlyRev, onlyRev.files.last)), isFalse);
      final hub = _Hub([onlyRepo]);
      await expectLater(
        downloadDeviceModel(
          onlyRepo,
          consent: DownloadConsent(onlyRepo.id, onlyRepo.bytes),
          fetch: hub.fetch,
          store: MemoryStore(),
          signal: AbortSignal.never(),
        ),
        throwsA(isA<DownloadRefused>().having((e) => e.reason, 'reason', 'address')),
      );
      expect(hub.asked, isEmpty);
    });

    test(
      'guard: a repository that is not of the plain shape, or a commit that is not 40 hex digits, '
      'is refused',
      () {
        for (final (repo, rev) in [
          ('datasets/../evil/x', _misakiRev),
          ('datasets/hexgrad', _misakiRev),
          ('models/hexgrad/misaki', _misakiRev),
          ('hexgrad/misaki/extra', _misakiRev),
          ('datasets/hexgrad/misaki', 'main'),
          ('datasets/hexgrad/misaki', _misakiRev.toUpperCase()),
        ]) {
          final m = _model(
            'odd',
            extra: [DeviceModelFile('x.json', 10, 'a' * 64, repo: repo, revision: rev)],
          );
          expect(isModelFileUrl(m, fileUrl(m, m.files.last)), isFalse, reason: '$repo @ $rev');
        }
      },
    );

    test('guard: the consent holds for this model at its whole size, files of every repository '
        'counted', () async {
      final hub = _Hub([_a]);
      final store = MemoryStore();
      Future<void> run(DownloadConsent? c) => downloadDeviceModel(
        _a,
        consent: c,
        fetch: hub.fetch,
        store: store,
        signal: AbortSignal.never(),
      );
      // The size without the other repositories' files is not the size asked.
      final own = _a.files.where((f) => f.repo == null).fold(0, (n, f) => n + f.bytes);
      for (final c in [null, DownloadConsent(_a.id, own), DownloadConsent(_b.id, _a.bytes)]) {
        await expectLater(run(c), throwsA(isA<DownloadRefused>()));
      }
      expect(hub.asked, isEmpty);
      await run(DownloadConsent(_a.id, _a.bytes));
      expect(store.files.keys, {for (final f in _a.files) fileUrl(_a, f)});
      for (final f in _a.files) {
        expect(sha256.convert(store.files[fileUrl(_a, f)]!).toString(), f.sha256);
      }
    });

    test('guard: another revision of EACH repository its files come from is cleared before the '
        'download; other repositories and the pinned revisions are kept', () async {
      final store = MemoryStore();
      const old = 'ffffffffffffffffffffffffffffffffffffffff';
      final keys = {
        'own old': '$modelHost/${_a.repo}/resolve/$old/onnx/model.onnx',
        'misaki old': '$modelHost/datasets/hexgrad/misaki/resolve/$old/us_gold.json',
        'bart old': '$modelHost/PeterReid/g2p_en_us/resolve/$old/model.safetensors',
        'misaki pinned': fileUrl(_a, _gold),
        'another repo': '$modelHost/someone/else/resolve/$old/x.bin',
        'a dataset of the same owner': '$modelHost/datasets/hexgrad/other/resolve/$old/x.json',
      };
      for (final k in keys.values) {
        store.files[k] = Uint8List(1);
      }
      await clearOtherRevisions(_a, store);
      expect(store.files.keys.toSet(), {
        keys['misaki pinned'],
        keys['another repo'],
        keys['a dataset of the same owner'],
      });
    });

    test('guard: Delete takes the model\'s own files and the shared data no other model reads, and '
        'keeps what another voice model still lists', () async {
      final store = MemoryStore();
      for (final m in [_a, _b]) {
        for (final f in m.files) {
          store.files[fileUrl(m, f)] = Uint8List(1);
        }
      }
      const unrelated = '$modelHost/someone/else/resolve/$_rev/x.bin';
      store.files[unrelated] = Uint8List(1);
      await deleteModel(_a, store, others: [_b, _st]);
      expect(store.files.keys.toSet(), {for (final f in _b.files) fileUrl(_b, f), unrelated});
      // With no other model listing it, the shared lexicon goes too.
      await deleteModel(_b, store);
      expect(store.files.keys.toSet(), {unrelated});
    });

    test('the controller: Delete keeps the phoneme data the other model downloaded reads; the '
        'other model stays whole', () async {
      final rig = _Rig();
      await rig.download('kokoro-82m-en');
      await rig.download('kitten-tts-2-mini-en');
      await rig.of('kokoro-82m-en').delete();
      expect(rig.of('kokoro-82m-en').status.ready, isFalse);
      await rig.of('kitten-tts-2-mini-en').refresh();
      expect(rig.of('kitten-tts-2-mini-en').status.ready, isTrue);
      expect(rig.store.files.containsKey(fileUrl(_b, _gold)), isTrue);
      expect(rig.store.files.containsKey(fileUrl(_a, _bart)), isFalse);
    });
  });

  group('the catalogue', () {
    test('guard: every voice model and every file pinned - a 40-digit commit, an exact size, a '
        'SHA-256 - and each address a model file', () {
      for (final m in deviceTtsModels) {
        expect(RegExp(r'^[0-9a-f]{40}$').hasMatch(m.revision), isTrue, reason: m.id);
        for (final f in m.files) {
          expect(RegExp(r'^[0-9a-f]{64}$').hasMatch(f.sha256), isTrue, reason: '${m.id} ${f.path}');
          expect(f.bytes, greaterThan(0));
          expect(isModelFileUrl(m, fileUrl(m, f)), isTrue, reason: fileUrl(m, f));
        }
        // Every voice it offers is a file it downloads (Kitten's are packs in one file).
        for (final v in m.voices) {
          final path = voiceFilePath(m, v);
          if (m.arch == TtsArch.kitten) continue;
          expect(m.files.where((f) => f.repo == null && f.path == path), hasLength(1), reason: v);
        }
      }
    });

    test(
      'guard: the licences - Apache-2.0 for Kokoro, Kitten and Phonon, OpenRAIL-M (its use '
      'restrictions said) for Supertonic; nothing GPL, no eSpeak, none of the models left out',
      () {
        final byId = {for (final m in deviceTtsModels) m.id: m};
        expect(byId.keys, [
          'supertonic-3',
          'kokoro-82m-en',
          'kitten-tts-2-mini-en',
          'phonon-31m-en',
        ]);
        for (final id in ['kokoro-82m-en', 'kitten-tts-2-mini-en', 'phonon-31m-en']) {
          expect(byId[id]!.license, 'Apache-2.0', reason: id);
          expect(byId[id]!.useRestrictions, isFalse, reason: id);
        }
        final st = byId['supertonic-3']!;
        expect(st.license, 'OpenRAIL-M');
        expect(st.useRestrictions, isTrue);
        expect(st.licenseUrl, endsWith('/LICENSE'));
        for (final m in deviceTtsModels) {
          expect(m.licenseUrl, startsWith('https://huggingface.co/'));
          for (final f in m.files) {
            expect(f.path.toLowerCase(), isNot(contains('espeak')));
            expect(f.repo ?? '', isNot(contains('espeak')));
          }
        }
        for (final out in ['qwen3-tts-0.6b', 'voxcpm2', 'chatterbox-multilingual']) {
          expect(deviceTtsModelOf(out), isNull, reason: out);
        }
        // Kokoro's voices: English only (its Japanese and French ones are CC BY - not offered).
        expect(
          byId['kokoro-82m-en']!.voices.every((v) => v.startsWith('a') || v.startsWith('b')),
          isTrue,
        );
      },
    );
  });

  group('the controller', () {
    test(
      'guard: nothing is fetched without the consent\'s yes, nor for another model or size',
      () async {
        final rig = _Rig();
        final c = rig.of('kokoro-82m-en');
        await c.download(DownloadConsent('kitten-tts-2-mini-en', _a.bytes));
        await c.download(DownloadConsent('kokoro-82m-en', _a.bytes - 1));
        expect(rig.hub.asked, isEmpty);
        expect(c.status.ready, isFalse);
      },
    );

    test('guard: chosen and gone - the reading fails in the app\'s words, the runtime never '
        'started', () async {
      final rig = _Rig();
      final c = rig.of('kokoro-82m-en');
      await c.refresh();
      await expectLater(
        c.read('Hello.', 'F1', signal: AbortController().signal),
        throwsA(isA<SpeechFailure>().having((e) => e.message, 'message', readFailed(odSttFailed))),
      );
      expect(rig.made, isEmpty);
    });

    test('the pieces, the voice, the text\'s language; a WAV of what was said', () async {
      final rig = _Rig();
      await rig.download('supertonic-3');
      final c = rig.of('supertonic-3');
      final wav = await c.read(
        'Guten Tag, wie geht es Ihnen heute?',
        'M2',
        locale: 'de',
        signal: AbortController().signal,
      );
      expect(wav.mediaType, 'audio/wav');
      expect(String.fromCharCodes(wav.bytes.sublist(0, 4)), 'RIFF');
      expect(ByteData.sublistView(wav.bytes).getUint32(24, Endian.little), 24000);
      expect(wav.bytes.length, 44 + 3 * 2);
      expect(rig.engine.said.single.voice, 'M2');
      expect(rig.engine.said.single.language, 'de');
      // A voice it does not have: its first.
      await c.read('Hello there.', 'nope', signal: AbortController().signal);
      expect(rig.engine.said.last.voice, 'F1');
      expect(rig.engine.said.last.language, 'en');
      // Korean: pieces of at most 120 characters.
      rig.engine.said.clear();
      final korean = List.filled(30, '안녕하세요 반갑습니다.').join(' ');
      await c.read(korean, 'F1', locale: 'ko', signal: AbortController().signal);
      expect(rig.engine.said.length, greaterThan(2));
      expect(rig.engine.said.every((s) => s.text.length <= sayMaxCharsCjk), isTrue);
      expect(rig.engine.said.first.language, 'ko');
    });

    test('a failure in the app\'s words; a broken file read as gone; a stop is a stop', () async {
      final rig = _Rig();
      await rig.download('kokoro-82m-en');
      final c = rig.of('kokoro-82m-en');
      rig.engine.fail = StateError('boom');
      await expectLater(
        c.read('Hello.', 'F1', signal: AbortController().signal),
        throwsA(isA<SpeechFailure>().having((e) => e.message, 'message', readFailed(odSttFailed))),
      );
      expect(c.status.ready, isTrue);
      // The runtime found a file that is not its pinned self (and deleted it, as the engine does).
      rig.engine.fail = const TtsEngineError('missing');
      rig.store.files.remove(fileUrl(_a, _a.files.first));
      await expectLater(
        c.read('Hello.', 'F1', signal: AbortController().signal),
        throwsA(isA<SpeechFailure>()),
      );
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(c.status.ready, isFalse);
      rig.engine.fail = null;
      await rig.download('kokoro-82m-en');
      final stop = AbortController()..abort();
      await expectLater(c.read('Hello.', 'F1', signal: stop.signal), throwsA(isA<AbortError>()));
    });

    test('a language the model lacks goes to the device\'s voices, said once', () async {
      var reader = 0, other = 0, said = 0;
      final speak = byModelLanguage(
        _st,
        (text, {lang, required onState}) => _Done(() => reader++),
        (text, {lang, required onState}) => _Done(() => other++),
        'en',
        () => said++,
      );
      void onState(ReadAloudState _) {}
      speak('Guten Tag, wie geht es Ihnen?', lang: 'de', onState: onState);
      speak('Bonjour tout le monde.', lang: 'fr', onState: onState);
      expect((reader, other, said), (1, 1, 1));
      final english = byModelLanguage(
        _a,
        (text, {lang, required onState}) => _Done(() => reader++),
        (text, {lang, required onState}) => _Done(() => other++),
        'en',
        () => said++,
      );
      english('Hello there, friend.', onState: onState);
      english('Привет, как дела?', lang: 'ru', onState: onState);
      expect((reader, other, said), (2, 2, 2));
    });
  });

  test('settings: "On this device" as who reads, a model and a voice of the offered ones only', () {
    final s = DemoSettings({
      'readAloudEngine': 'model',
      'readModel': 'supertonic-3',
      'readModelVoice': 'M2',
    });
    expect((s.readAloudEngine, s.readModel, s.readModelVoice), ('model', 'supertonic-3', 'M2'));
    final bad = DemoSettings({
      'readAloudEngine': 'robot',
      'readModel': 'qwen3-tts-0.6b',
      'readModelVoice': 'nobody',
    });
    expect(
      (bad.readAloudEngine, bad.readModel, bad.readModelVoice),
      ('device', 'kokoro-82m-en', ''),
    );
  });

  testWidgets('Voice: "Read by" on this device - the consent (size, licence and its link, the use '
      'restrictions), nothing fetched before the yes, chosen once whole, its voices, Listen by it '
      'with nothing sent, Delete asked first', (tester) async {
    final h = await harness(tester);
    final rig = _Rig();
    final gemini = ScriptedGemini();
    final opened = <String>[];
    _Player.played.clear();
    final app = await pumpApp(
      tester,
      h,
      modelClient: gemini.client,
      audioPlayer: _Player.new,
      voiceModels: rig.tts,
      openLink: (u) async => opened.add('$u'),
      size: const Size(1280, 900),
    );
    await openSettings(tester, 'voice');
    await _until(
      tester,
      () => rig.tts.controllers.values.every((c) => c.status.phase != 'unknown'),
    );
    expect(_select(tester, 'tts-provider').options.last.value, 'model');
    await _pick(tester, 'tts-provider', 'model');
    expect(app.settings.readAloudEngine, 'device');
    expect(find.byKey(const ValueKey('read-device-lead')), findsOneWidget);
    // Supertonic picked: its consent - size, licence, the restrictions of its use, its link.
    await _pick(tester, 'read-model', 'supertonic-3');
    expect(find.byKey(const ValueKey('read-pending')), findsOneWidget);
    expect(find.text(odConsentAsk(_st.label)), findsOneWidget);
    expect(
      tester.widget<Text>(find.byKey(const ValueKey('device-consent-text'))).data,
      contains(formatModelSize(_st.bytes)),
    );
    expect(find.byKey(const ValueKey('device-consent-licence')), findsOneWidget);
    expect(find.text(odLicenceTaken('OpenRAIL-M')), findsOneWidget);
    expect(find.text(odTtsLicence('OpenRAIL-M')), findsOneWidget);
    await tap(
      tester,
      find.descendant(
        of: find.byKey(const ValueKey('device-consent-licence-link')),
        matching: find.text('test-owner'),
      ),
    );
    expect(opened, [_st.licenseUrl]);
    await tap(tester, find.text('Cancel').last);
    expect(rig.hub.asked, isEmpty);
    // An Apache-2.0 model: its licence and link, no use restrictions.
    await _pick(tester, 'read-model', 'kokoro-82m-en');
    expect(find.text(odLicenceTaken('Apache-2.0')), findsOneWidget);
    expect(find.byKey(const ValueKey('device-use-restrictions')), findsNothing);
    expect(find.text(odEnglishOnly), findsWidgets);
    await tap(tester, find.text('Cancel').last);
    expect(rig.hub.asked, isEmpty);
    expect(app.settings.readAloudEngine, 'device');
    // Yes: downloaded, then chosen; its note and voices.
    await _pick(tester, 'read-model', 'supertonic-3');
    await tap(tester, find.byKey(const ValueKey('device-consent-ok')));
    await _until(tester, () => rig.of('supertonic-3').status.ready);
    await settle(tester);
    expect(rig.hub.asked, isNotEmpty);
    expect((app.settings.readAloudEngine, app.settings.readModel), ('model', 'supertonic-3'));
    expect(find.byKey(const ValueKey('read-model-note')), findsOneWidget);
    await _pick(tester, 'read-model-voice', 'M2');
    expect(app.settings.readModelVoice, 'M2');
    // Listen: read by the model on this device - nothing sent anywhere for it.
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    final asked = rig.hub.asked.length;
    final answer = await runTo(tester, chatOf(tester).controller, 'What is the capital of France?');
    await settle(tester);
    final calls = gemini.calls.length;
    await tap(tester, find.byKey(ValueKey('read-aloud-${answer.id}')));
    await _until(tester, () => _Player.played.isNotEmpty);
    expect(_Player.played.single.mediaType, 'audio/wav');
    expect(rig.engine.said.map((s) => s.voice).toSet(), {'M2'});
    expect(rig.engine.said.map((s) => s.text).join(' '), contains('Paris'));
    expect(gemini.calls.length, calls, reason: 'nothing sent to a provider');
    expect(rig.hub.asked.length, asked, reason: 'nothing downloaded');
    // Delete, asked first in the app's words; chosen and gone: ONE click to download it again.
    await openSettings(tester, 'voice');
    await tap(tester, find.byKey(const ValueKey('read-manage')));
    await tap(tester, find.byKey(const ValueKey('device-delete-supertonic-3')));
    expect(find.text(odDeleteAskReader(_st.label, formatModelSize(_st.bytes))), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('device-delete-confirm-supertonic-3')));
    await _until(tester, () => !rig.of('supertonic-3').status.ready);
    expect(find.byKey(const ValueKey('read-needs')), findsOneWidget);
    expect(find.byKey(const ValueKey('read-redownload')), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pump(const Duration(minutes: 3));
  });
}
