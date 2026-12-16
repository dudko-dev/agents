// Speech to text ON THIS DEVICE (`lib/speech/`): the model's controller - chosen and gone said at
// once (never a provider instead), a recording that is not WAV refused before the runtime, the
// language the model is told, a broken file reported missing and the state read again, a stop a
// stop - and Settings → Voice → "Recognised by" as the app's `CapabilityPicker` draws it: "On this
// device" among the providers, every model with its state, nothing fetched before the download's
// consent, the model chosen once whole, its note, voice messages and dictation through it with no
// provider asked and nothing sent, "Manage downloads" with Delete asked first.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart'
    show AbortController, AbortError, AbortSignal, TranscriptionModel, pcmToWav;
import 'package:dudko_agent_demo/app/controls.dart' show AppNote;
import 'package:dudko_agent_demo/app/voice_ui.dart';
import 'package:dudko_agent_demo/search/device/catalog.dart';
import 'package:dudko_agent_demo/search/device/device_ui.dart';
import 'package:dudko_agent_demo/search/device/download.dart';
import 'package:dudko_agent_demo/settings/controls.dart' show LinkLine, SelectBox;
import 'package:dudko_agent_demo/speech/stt_catalog.dart';
import 'package:dudko_agent_demo/speech/stt_engine.dart';
import 'package:dudko_agent_demo/speech/stt_model.dart';
import 'package:dudko_agent_demo/speech/stt_ui.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show AudioCaptureLike, CapturedAudio, LocalModelController, createOnDeviceEngine;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart'
    show harness, pumpApp, tap, settle, openSettings, openConnect, choose, chatOf;
import 'device_embedding_test.dart' show Hub, MemoryStore, testFiles;
import 'helpers/fake_device.dart' show FakeHost;
import 'helpers/scripted_gemini.dart';

DeviceSpeechModel _model(String id, SttArch arch, {List<String>? languages}) => DeviceSpeechModel(
  id: id,
  label: deviceSpeechModelOf(id).label,
  repo: 'onnx-community/$id-test',
  revision: '0123456789abcdef0123456789abcdef0123${id.length.toString().padLeft(4, '0')}',
  license: arch == SttArch.whisper ? 'Apache-2.0' : 'MIT',
  licenseUrl: 'https://huggingface.co/$id',
  licenseHolder: id,
  files: testFiles(),
  arch: arch,
  languages: languages,
);

final _base = _model('whisper-base', SttArch.whisper);
final _small = _model('whisper-small', SttArch.whisper);
final _moon = _model('moonshine-base', SttArch.moonshine, languages: const ['en']);

class _Engine implements SttEngine {
  final calls = <({int samples, String? language})>[];
  var closed = 0;
  Object? fail;
  String text = ' hello from this device ';

  @override
  Future<String> transcribe(
    Float32List samples, {
    String? language,
    required AbortSignal signal,
  }) async {
    calls.add((samples: samples.length, language: language));
    if (fail case final e?) throw e;
    if (signal.aborted) throw signal.reason ?? AbortError();
    return text;
  }

  @override
  void close() => closed += 1;
}

/// A second of silence as the recorder makes it (16 kHz mono 16-bit WAV).
Uint8List _wav() => pcmToWav(Uint8List(32000), sampleRate: 16000, channels: 1);

/// The models, their hubs, one store and one engine.
class _Rig {
  _Rig() {
    hubs = {
      for (final m in [_base, _small, _moon]) m.id: Hub(m),
    };
    speech = DeviceSpeech({
      for (final m in [_base, _small, _moon])
        m.id: DeviceSpeechController(
          model: m,
          store: () async => store,
          fetch: fetch,
          engineOf: (model, _) {
            made.add(model.id);
            return engine;
          },
        ),
    });
  }
  late final Map<String, Hub> hubs;
  late final DeviceSpeech speech;
  final store = MemoryStore();
  final engine = _Engine();
  final made = <String>[];

  /// Every address asked for.
  final asked = <Uri>[];

  Future<FetchAnswer> fetch(Uri url, AbortSignal signal) {
    asked.add(url);
    final hub = hubs.values.firstWhere(
      (h) => url.toString().contains(h.model.repo),
      orElse: () => hubs.values.first,
    );
    return hub.fetch(url, signal);
  }

  DeviceSpeechController of(String id) => speech.controllers[id]!;

  Future<void> download(String id) async {
    final c = of(id);
    await c.download(DownloadConsent(c.model.id, c.model.bytes));
    expect(c.status.ready, isTrue);
  }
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

class _WavCapture implements AudioCaptureLike {
  @override
  Future<void> start() async {}
  @override
  Future<CapturedAudio> stop() async => CapturedAudio(bytes: _wav(), mediaType: 'audio/wav');
  @override
  Future<void> cancel() async {}
}

void main() {
  group('the model on the device', () {
    late _Rig rig;
    setUp(() => rig = _Rig());

    test('guard: chosen and gone - said at once, the runtime never started', () async {
      final c = rig.of('whisper-base');
      await c.refresh();
      expect(c.status.phase, 'missing');
      await expectLater(
        c.transcribe(_wav(), locale: 'en', signal: AbortSignal.never()),
        throwsA(isA<DeviceSttError>().having((e) => e.reason, 'reason', odSttMissing)),
      );
      expect(rig.made, isEmpty);
    });

    test('guard: a recording that is not WAV is refused before the runtime', () async {
      await rig.download('whisper-base');
      await expectLater(
        rig
            .of('whisper-base')
            .transcribe(
              Uint8List.fromList(utf8.encode('OggS not a wave')),
              locale: 'en',
              signal: AbortSignal.never(),
            ),
        throwsA(isA<DeviceSttError>().having((e) => e.reason, 'reason', odSttFormat)),
      );
      expect(rig.engine.calls, isEmpty);
    });

    test('the language: Whisper told the app\'s, Moonshine nothing; the text trimmed', () async {
      await rig.download('whisper-base');
      await rig.download('moonshine-base');
      final s = AbortSignal.never();
      expect(
        await rig.of('whisper-base').transcribe(_wav(), locale: 'ru', signal: s),
        'hello '
        'from this device',
      );
      await rig.of('whisper-base').transcribe(_wav(), locale: 'nb', signal: s);
      await rig.of('whisper-base').transcribe(_wav(), locale: 'qu', signal: s);
      await rig.of('moonshine-base').transcribe(_wav(), locale: 'ru', signal: s);
      expect([for (final c in rig.engine.calls) c.language], ['ru', 'no', null, null]);
      expect(rig.engine.calls.first.samples, 16000);
      // One runtime per model, started on first use.
      expect(rig.made, ['whisper-base', 'moonshine-base']);
    });

    test(
      'guard: a file missing or broken - "not on this device", and the state read again',
      () async {
        await rig.download('whisper-base');
        final c = rig.of('whisper-base');
        rig.store.files.clear();
        rig.engine.fail = const SttEngineError('missing');
        await expectLater(
          c.transcribe(_wav(), locale: 'en', signal: AbortSignal.never()),
          throwsA(isA<DeviceSttError>().having((e) => e.reason, 'reason', odSttMissing)),
        );
        for (var i = 0; i < 20 && c.status.ready; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 5));
        }
        expect(c.status.phase, 'missing');
      },
    );

    test('a timeout and a failure in the app\'s words; a stop is a stop', () async {
      await rig.download('whisper-small');
      final c = rig.of('whisper-small');
      rig.engine.fail = const SttEngineError('timeout');
      await expectLater(
        c.transcribe(_wav(), locale: 'en', signal: AbortSignal.never()),
        throwsA(isA<DeviceSttError>().having((e) => e.reason, 'reason', odSttTimeout)),
      );
      rig.engine.fail = const SttEngineError('failed');
      await expectLater(
        c.transcribe(_wav(), locale: 'en', signal: AbortSignal.never()),
        throwsA(isA<DeviceSttError>().having((e) => e.reason, 'reason', odSttFailed)),
      );
      expect('${const DeviceSttError(odSttFailed)}', 'Speech to text did not work: $odSttFailed');
      final stop = AbortController()..abort();
      rig.engine.fail = const SttEngineError('failed');
      await expectLater(
        c.transcribe(_wav(), locale: 'en', signal: stop.signal),
        throwsA(isNot(isA<DeviceSttError>())),
      );
    });

    test('Delete lets the runtime go; the core\'s model names the device', () async {
      await rig.download('whisper-base');
      final c = rig.of('whisper-base');
      final TranscriptionModel m = c.transcriptionModel(() => 'de');
      expect((m.provider, m.modelId), ('device', 'whisper-base'));
      expect((await m.transcribe(_wav(), AbortSignal.never())).text, 'hello from this device');
      expect(rig.engine.calls.single.language, 'de');
      await c.delete();
      expect(rig.engine.closed, 1);
      expect(c.status.phase, 'missing');
    });

    test('the notes: Whisper told the language, Moonshine English only', () {
      expect(deviceSttNote(whisperBase, 'ru'), odSttNote('Russian'));
      expect(deviceSttNote(whisperSmall, 'pt-BR'), contains('(Portuguese)'));
      expect(deviceSttNote(moonshineBase, 'ru'), odSttNoteEnglish('Moonshine base'));
      expect(DeviceSpeech({}).controllers, isEmpty);
    });
  });

  testWidgets('Voice: "On this device" - consent first, chosen once whole, its note, voice '
      'messages on it, Delete asked first', (tester) async {
    final h = await harness(tester);
    final rig = _Rig();
    final app = await pumpApp(
      tester,
      h,
      speechModels: rig.speech,
      capture: _WavCapture.new,
      size: const Size(1280, 900),
    );
    await openSettings(tester, 'voice');
    await _until(
      tester,
      () => rig.speech.controllers.values.every((c) => c.status.phase != 'unknown'),
    );
    final options = _select(tester, 'stt-provider').options;
    expect(options.last.value, 'device');
    expect(options.last.label, odTitle);
    // Shown, nothing here: "Choose a model…", every model with its size, the device's lead.
    await _pick(tester, 'stt-provider', 'device');
    expect(app.settings.sttEngine, 'provider');
    expect(_select(tester, 'stt-device-model').value, '');
    expect(
      [for (final o in _select(tester, 'stt-device-model').options.skip(1)) o.label],
      [
        for (final m in [_base, _small, _moon])
          '${m.label} · ${pickDownload(formatModelSize(m.bytes))}',
      ],
    );
    expect(find.byKey(const ValueKey('stt-device-lead')), findsOneWidget);
    // Picked: the consent attached - nothing fetched before the yes; Cancel fetches nothing.
    await _pick(tester, 'stt-device-model', 'whisper-base');
    expect(find.byKey(const ValueKey('stt-pending')), findsOneWidget);
    expect(find.text(odConsentAsk(_base.label)), findsOneWidget);
    expect(find.text(odLicenceLead), findsWidgets);
    expect(find.widgetWithText(LinkLine, 'Apache-2.0'), findsWidgets);
    expect(find.text('About 100 languages'), findsOneWidget);
    await tap(tester, find.text('Cancel').last);
    expect(find.byKey(const ValueKey('stt-pending')), findsNothing);
    expect(rig.asked, isEmpty);
    expect(app.settings.sttEngine, 'provider');
    // Yes: downloaded, then chosen - speech to text runs on it.
    await _pick(tester, 'stt-device-model', 'whisper-base');
    await tap(tester, find.byKey(const ValueKey('device-consent-ok')));
    await _until(tester, () => rig.of('whisper-base').status.ready);
    expect(rig.asked, isNotEmpty);
    expect((app.settings.sttEngine, app.settings.deviceSttModel), ('device', 'whisper-base'));
    expect(_select(tester, 'stt-device-model').value, 'whisper-base');
    expect(
      tester.widget<AppNote>(find.byKey(const ValueKey('stt-sends'))).text,
      odSttNote('English'),
    );
    // Voice messages through it: the core's transcription model is the device's.
    final stt = h.config.media!.transcriptionModel! as TranscriptionModel;
    expect((stt.provider, stt.modelId), ('device', 'whisper-base'));
    expect(find.text(odMessagesNote), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('dictation-provider')),
        matching: find.text(odTitle),
      ),
      findsWidgets,
    );
    // Moonshine chosen: English only, said.
    await _pick(tester, 'stt-device-model', 'moonshine-base');
    await tap(tester, find.byKey(const ValueKey('device-consent-ok')));
    await _until(tester, () => rig.of('moonshine-base').status.ready);
    expect(app.settings.deviceSttModel, 'moonshine-base');
    expect(
      tester.widget<AppNote>(find.byKey(const ValueKey('stt-sends'))).text,
      odSttNoteEnglish(_moon.label),
    );
    // Delete, asked first in the app's words; the model chosen and gone is said, with ONE click
    // to download it again - no provider takes over.
    await tap(tester, find.byKey(const ValueKey('stt-manage')));
    await tap(tester, find.byKey(const ValueKey('device-delete-moonshine-base')));
    expect(find.text(odDeleteAskVoice(_moon.label, formatModelSize(_moon.bytes))), findsOneWidget);
    await tap(tester, find.byKey(const ValueKey('device-delete-confirm-moonshine-base')));
    await _until(tester, () => !rig.of('moonshine-base').status.ready);
    expect(app.settings.sttEngine, 'device');
    expect(find.byKey(const ValueKey('stt-needs')), findsOneWidget);
    expect(find.byKey(const ValueKey('stt-redownload')), findsOneWidget);
    expect((h.config.media!.transcriptionModel! as TranscriptionModel).provider, 'device');
    // A provider chosen: back to it.
    await choose(tester, 'stt-provider', 'Google AI');
    expect(app.settings.sttEngine, 'provider');
    expect(find.byKey(const ValueKey('stt-device-model')), findsNothing);
    expect(
      (h.config.media!.transcriptionModel! as TranscriptionModel).provider,
      'google.transcription',
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('GUARD: dictation on this device asks nobody and sends nothing', (tester) async {
    final h = await harness(tester);
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
    final rig = _Rig();
    await tester.runAsync(() => rig.download('whisper-base'));
    final gemini = ScriptedGemini();
    final hosts = <String>[];
    final client = MockClient((r) async {
      hosts.add(r.url.host);
      final copy = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await gemini.client.send(copy));
    });
    final app = await pumpApp(
      tester,
      h,
      modelClient: client,
      speechModels: rig.speech,
      capture: _WavCapture.new,
      size: const Size(1280, 900),
    );
    await openSettings(tester, 'voice');
    await choose(tester, 'stt-provider', 'OpenAI');
    await _until(tester, () => rig.of('whisper-base').status.ready);
    // The model here: chosen at once.
    await _pick(tester, 'stt-provider', 'device');
    expect((app.settings.sttEngine, app.settings.deviceSttModel), ('device', 'whisper-base'));
    expect(find.byKey(const ValueKey('stt-pending')), findsNothing);
    while (app.screens.isNotEmpty) {
      await tap(tester, find.byKey(const ValueKey('screen-back')));
    }
    final mic = find.byKey(const ValueKey('composer-mic'));
    hosts.clear();
    await tap(tester, mic);
    await tap(tester, mic);
    await _until(tester, () => rig.engine.calls.isNotEmpty);
    await settle(tester);
    expect(find.byKey(const ValueKey('consent-dialog')), findsNothing);
    expect(hosts, isEmpty);
    expect(rig.engine.calls.single.language, 'en');
    final box = tester.widget<TextField>(find.byKey(const ValueKey('composer-input')));
    expect(box.controller!.text, 'hello from this device');
    // A failure in the app's words, nothing sent instead.
    rig.engine.fail = const SttEngineError('failed');
    await tap(tester, mic);
    await tap(tester, mic);
    await _until(tester, () => find.textContaining(odSttFailed).evaluate().isNotEmpty);
    expect(find.textContaining('Speech to text did not work: $odSttFailed'), findsOneWidget);
    expect(hosts, isEmpty);
    expect(find.text(noRecognitionNote), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('GUARD: a chat on this device with voice messages on this device asks nobody', (
    tester,
  ) async {
    final h = await harness(tester);
    final rig = _Rig();
    await tester.runAsync(() => rig.download('whisper-base'));
    final device = LocalModelController('tiny', createOnDeviceEngine(FakeHost()));
    addTearDown(device.dispose);
    final app = await pumpApp(
      tester,
      h,
      device: device,
      speechModels: rig.speech,
      size: const Size(1280, 900),
    );
    await openConnect(tester, 'device');
    await tap(tester, find.text('Start the built-in model'));
    await settle(tester);
    expect(h.config.model, same(device.model));
    await openSettings(tester, 'voice');
    await _until(tester, () => rig.of('whisper-base').status.ready);
    await _pick(tester, 'stt-provider', 'device');
    expect(app.settings.sttEngine, 'device');
    expect(app.settings.voiceMessages, isTrue);
    while (app.screens.isNotEmpty) {
      await tap(tester, find.byKey(const ValueKey('screen-back')));
    }
    // Voice messages on, through the model on this device: nobody to ask before the run.
    final c = chatOf(tester).controller;
    unawaited(c.run('Hello'));
    for (var i = 0; i < 100 && (i < 4 || c.value.isRunning); i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 2)));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byKey(const ValueKey('consent-dialog')), findsNothing);
    }
    expect(c.value.messages.where((m) => !m.isUser), isNotEmpty);
  });
}
