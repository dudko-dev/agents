// A speech or speech-to-text model the provider no longer serves (`app/voice.dart`,
// `demo_app.dart`): left out of the key's list, or refused at the call. Dictation and Listen go on
// - another listed model, another voice - and one of the person's own servers is asked as before.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/listings.dart';
import 'package:dudko_agent_app/app/voice.dart';
import 'package:dudko_agent_app/app/voice_ui.dart' show readDeviceLabel, readProviderLabel;
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sembast/sembast_memory.dart' show databaseFactoryMemory;

import 'demo_app_test.dart'
    show
        FakeCapture,
        FakeSpeechEngine,
        Harness,
        SilentPlayer,
        chatOf,
        choose,
        harness,
        openSettings,
        pumpApp,
        runTo,
        settle,
        tap;
import 'helpers/scripted_gemini.dart';
import 'self_settings_test.dart' show ScriptedCalls, scripted, until;

const _json = {'content-type': 'application/json'};

ModelInfo m(String id, {bool gone = false}) =>
    ModelInfo(id: id, label: id, tools: false, gone: gone);

List<ModelInfo> models(List<String> ids) => [for (final id in ids) m(id)];

/// OpenAI's answer for a model it has retired.
http.Response retired(String model) => http.Response(
  jsonEncode({
    'error': {
      'message': 'The model `$model` does not exist',
      'type': 'invalid_request_error',
      'code': 'model_not_found',
    },
  }),
  404,
  headers: _json,
);

/// The model a speech or speech-to-text request names.
String modelOf(http.Request r) => r.url.path.endsWith('/audio/speech')
    ? (jsonDecode(r.body) as Map)['model'] as String
    : RegExp(r'name="model"\r\n\r\n([^\r]+)').firstMatch(r.body)![1]!;

final _audio = Uint8List.fromList([0xff, 0xfb, 0x90, 0x00]);

/// The audio endpoints: a model in [gone] is answered as retired; every call's model is kept.
class Endpoints {
  Endpoints({this.gone = const {}, this.answer});
  final Set<String> gone;

  /// Another answer for every call.
  final http.Response? answer;
  final asked = <String>[];

  late final http.Client client = MockClient((r) async => respond(r));

  http.Response respond(http.Request r) {
    final model = modelOf(r);
    asked.add(model);
    if (answer case final said?) return said;
    if (gone.contains(model)) return retired(model);
    return r.url.path.endsWith('/audio/speech')
        ? http.Response.bytes(_audio, 200)
        : http.Response(jsonEncode({'text': 'the words'}), 200, headers: _json);
  }
}

/// A list the calls ask: [all] of the kind, and what they were refused.
({VoiceModels models, List<Set<String>> refused}) lists(List<String> all) {
  final refused = <Set<String>>[];
  return (models: (others: (_, _) => all, refused: (_, ids) => refused.add(ids)), refused: refused);
}

/// A reading that ends as the test says.
class Reading implements SpeechPlayback {
  final end = Completer<void>();
  var paused = false;
  late void Function(ReadAloudState) say;
  @override
  Future<void> get done => end.future;
  @override
  void pause() => paused = true;
  @override
  void resume() => paused = false;
  @override
  void stop() {
    if (!end.isCompleted) end.complete();
  }
}

/// A reading a stop does not end: its engine answers later.
class LateReading extends Reading {
  @override
  void stop() {}
}

/// A speaker whose readings the test ends.
(SpeakText, List<Reading>) speaker([Reading Function() make = Reading.new]) {
  final made = <Reading>[];
  SpeechPlayback speak(
    String text, {
    String? lang,
    required void Function(ReadAloudState) onState,
  }) {
    final reading = make()..say = onState;
    made.add(reading);
    return reading;
  }

  return (speak, made);
}

Future<void> turn() => Future<void>.delayed(Duration.zero);

// ── the app ─────────────────────────────────────────────────────────────────

String openaiKey() => 'sk-${'Hv8r' * 10}';

/// The providers' listings, OpenAI's as [openai] has it.
http.Client listingsWith(Harness h, List<String> openai) => MockClient((r) async {
  if (r.url.host == 'api.openai.com' && r.url.path.endsWith('/models')) {
    return http.Response(
      jsonEncode({
        'object': 'list',
        'data': [
          for (final id in openai) {'id': id, 'object': 'model', 'created': 1},
        ],
      }),
      200,
      headers: _json,
    );
  }
  final copy = http.Request(r.method, r.url)..headers.addAll(r.headers);
  return http.Response.fromStream(await h.listings.client.send(copy));
});

/// The chat on Gemini's script, OpenAI's audio endpoints as [openai] answers them, Gemini's
/// speech (the model in the path) counted in [google].
class Served {
  Served(this.openai);
  final Endpoints openai;
  final google = <String>[];
  final _gemini = ScriptedGemini();

  late final http.Client client = MockClient((r) async {
    if (r.url.host == 'api.openai.com' && r.url.path.contains('/audio/')) return openai.respond(r);
    final speech = RegExp(r'/models/([^/:]*tts[^/:]*):generateContent$').firstMatch(r.url.path);
    if (speech != null) {
      google.add(speech[1]!);
      final part = {
        'inlineData': {
          'mimeType': 'audio/L16;rate=24000',
          'data': base64Encode([0, 0, 1, 0]),
        },
      };
      return http.Response(
        jsonEncode({
          'candidates': [
            {
              'content': {
                'parts': [part],
              },
            },
          ],
        }),
        200,
        headers: _json,
      );
    }
    final copy = http.Request(r.method, r.url)
      ..headers.addAll(r.headers)
      ..bodyBytes = r.bodyBytes;
    return http.Response.fromStream(await _gemini.client.send(copy));
  });
}

/// A few frames of real time, the consent dialog answered yes where one is asked.
Future<void> allow(WidgetTester tester) async {
  for (var i = 0; i < 30; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await tester.pump(const Duration(milliseconds: 50));
    final yes = find.byKey(const ValueKey('consent-continue'));
    if (yes.evaluate().isNotEmpty) {
      await tester.tap(yes.first, warnIfMissed: false);
      await tester.pump(const Duration(milliseconds: 400));
    }
  }
}

/// The app with an OpenAI key whose list is [openai] and, unless [google] is false, Google AI's;
/// Read by set to OpenAI; one answer drawn.
Future<({FakeSpeechEngine engine, Future<void> Function() listen})> reading(
  WidgetTester tester,
  List<String> openai,
  Served served, {
  bool google = true,
}) async {
  final h = await harness(tester, googleKey: google);
  await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: openaiKey());
  await tester.runAsync(
    () => SettingsStore(
      SembastRecords.main(h.db),
    ).save(DemoSettings({'readAloudEngine': 'provider', 'ttsProvider': 'openai'})),
  );
  final engine = FakeSpeechEngine();
  await pumpApp(
    tester,
    h,
    listingClient: listingsWith(h, openai),
    modelClient: served.client,
    speechEngine: engine,
    audioPlayer: SilentPlayer.new,
    size: const Size(1280, 900),
  );
  final answer = await runTo(tester, chatOf(tester).controller, 'What is the capital of France?');
  await settle(tester);
  Future<void> listen() async {
    await tap(tester, find.byKey(ValueKey('read-aloud-${answer.id}')));
    await allow(tester);
  }

  return (engine: engine, listen: listen);
}

final notice = find.byKey(const ValueKey('read-replaced'));

void main() {
  group('which model (models/voice.ts)', () {
    test('gpt-transcribe first; the older ones while the list has them', () {
      String? pick(List<String> ids) =>
          pickVoiceModel('transcription', 'openai', models(ids))?.model.id;
      const older = ['whisper-1', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe'];
      expect(pick([...older, 'gpt-transcribe']), 'gpt-transcribe');
      expect(pick(older), 'gpt-4o-mini-transcribe');
      expect(pick(['whisper-1', 'gpt-transcribe-2026-10-01']), 'gpt-transcribe-2026-10-01');
      expect(pick(['whisper-1']), 'whisper-1');
    });

    test('never a live, realtime or diarizing one on the file endpoint', () {
      const streams = [
        'gpt-live-transcribe',
        'gpt-realtime-transcribe',
        'gpt-4o-transcribe-diarize',
      ];
      expect(voiceModels('transcription', 'openai', models(streams)), isEmpty);
      expect(
        pickVoiceModel('transcription', 'openai', models([...streams, 'whisper-1']))!.model.id,
        'whisper-1',
      );
      // Not even one the person saved.
      expect(
        pickVoiceModel(
          'transcription',
          'openai',
          models(['gpt-live-transcribe', 'gpt-transcribe']),
          'gpt-live-transcribe',
        )!.model.id,
        'gpt-transcribe',
      );
    });

    test('a model marked gone is not picked, not even the saved one', () {
      final list = [m('gpt-4o-mini-tts', gone: true), m('tts-1')];
      final pick = pickVoiceModel('speech', 'openai', list, 'gpt-4o-mini-tts')!;
      expect((pick.model.id, pick.chosen), ('tts-1', false));
    });

    test('a provider whose read list has no model of the kind cannot; unread, it can', () {
      final none = models(['gpt-5', 'gpt-realtime-2.1-mini']);
      expect(canSpeak('openai', none), isFalse);
      expect(canTranscribe('openai', none), isFalse);
      expect(canSpeak('openai'), isTrue);
      expect(canTranscribe('openai'), isTrue);
      final google = [m('gemini-3.8-flash-tts')];
      String? speaks(List<ModelInfo>? openai) => resolveVoiceProvider(
        kind: 'speech',
        chosen: 'openai',
        operator: 'openai',
        connected: const ['openai', 'google'],
        listed: (p) => p == 'openai' ? openai : google,
      );
      expect(speaks(none), 'google');
      expect(speaks(null), 'openai');
      expect(speaks(models(['tts-1'])), 'openai');
    });

    test('voiceless: the chosen provider, connected, its list read, with no speech model', () {
      final none = models(['gpt-5']);
      String? voiceless(String? chosen, List<ModelInfo>? list, {List<String>? connected}) =>
          voicelessProvider(chosen, connected ?? [?chosen], (_) => list);
      expect(voiceless('openai', none), 'openai');
      expect(voiceless('openai', models(['tts-1'])), isNull);
      expect(voiceless('openai', null), isNull);
      expect(voiceless('openai', none, connected: const []), isNull);
      expect(voiceless(null, none), isNull);
      // One with no voice at all is nothing to tell; nor is one of the person's servers, nor
      // their gateway.
      expect(voiceless('anthropic', none), isNull);
      expect(voiceless('local:box', none), isNull);
      expect(voiceless('cloudflare-gateway', none), isNull);
    });

    test('refused for the model, never for the key, the limit or the service', () {
      bool refused(int status, Map<String, Object?> error) =>
          isVoiceModelRefused('openai', (status: status, body: {'error': error}));
      expect(refused(404, {'code': 'model_not_found'}), isTrue);
      expect(refused(403, {'code': 'model_not_found'}), isTrue);
      expect(refused(400, {'code': 'model_deprecated'}), isTrue);
      expect(refused(410, {'code': 'model_decommissioned'}), isTrue);
      expect(refused(400, {'param': 'model', 'code': 'invalid_value'}), isTrue);
      expect(refused(400, {'param': 'voice'}), isFalse);
      expect(refused(401, {'code': 'invalid_api_key', 'param': 'model'}), isFalse);
      expect(refused(429, {'code': 'rate_limit_exceeded'}), isFalse);
      expect(refused(500, {'code': 'model_not_found'}), isFalse);
      expect(isVoiceModelRefused('openai', (status: 400, body: null)), isFalse);
    });
  });

  group('a refused call (agent/voice.ts)', () {
    late ProviderCredentialStore keys;
    setUp(() async {
      keys = ProviderCredentialStore(MemoryVaultForTests());
      await keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: openaiKey());
    });

    SynthesizeSpeech say(Endpoints served, VoiceModels models, {String provider = 'openai'}) =>
        synthesizeWith(
          (provider: provider, modelId: 'gpt-4o-mini-tts', label: '', voice: 'alloy'),
          const ProviderModelSpec(
            providerType: 'openai',
            model: 'gpt-4o-mini-tts',
            credentialRef: 'openai',
          ),
          keys,
          client: served.client,
          models: models,
        );
    Future<Object?> failure(Future<Object?> call) =>
        call.then<Object?>((_) => null, onError: (Object e) => e);
    Future<SpeechAudio> read(SynthesizeSpeech speak) =>
        speak('Hi.', signal: AbortController().signal);

    test('speech: the next listed model reads, and keeps reading', () async {
      final served = Endpoints(gone: {'gpt-4o-mini-tts'});
      final list = lists(['gpt-4o-mini-tts', 'tts-1']);
      final speak = say(served, list.models);
      expect((await read(speak)).mediaType, 'audio/mpeg');
      await read(speak);
      expect(served.asked, ['gpt-4o-mini-tts', 'tts-1', 'tts-1']);
      expect(list.refused, [
        {'gpt-4o-mini-tts'},
      ]);
    });

    test('speech: none left is VoiceModelRefused, each model told once', () async {
      final served = Endpoints(gone: {'gpt-4o-mini-tts', 'tts-1'});
      final list = lists(['gpt-4o-mini-tts', 'tts-1']);
      final speak = say(served, list.models);
      final first = await failure(read(speak));
      expect(first, isA<VoiceModelRefused>());
      expect((first! as SpeechFailure).message, startsWith('Reading aloud did not work'));
      expect(await failure(read(speak)), isA<VoiceModelRefused>());
      expect(list.refused, [
        {'gpt-4o-mini-tts', 'tts-1'},
      ]);
    });

    test('speech: any other failure is one call, said as it is', () async {
      final served = Endpoints(answer: http.Response('{"error":{"code":"invalid_api_key"}}', 401));
      final list = lists(['gpt-4o-mini-tts', 'tts-1']);
      final err = await failure(read(say(served, list.models)));
      expect(err, isA<SpeechFailure>());
      expect(err, isNot(isA<VoiceModelRefused>()));
      expect(served.asked, ['gpt-4o-mini-tts']);
      expect(list.refused, isEmpty);
    });

    test('one of the person\'s servers is asked for the chosen model only', () async {
      final served = Endpoints(gone: {'gpt-4o-mini-tts'});
      final list = lists(['gpt-4o-mini-tts', 'tts-1']);
      final err = await failure(read(say(served, list.models, provider: 'local:box')));
      expect(err, isNot(isA<VoiceModelRefused>()));
      expect(served.asked, ['gpt-4o-mini-tts']);
      expect(list.refused, isEmpty);
    });

    TranscriptionModel heard(Endpoints served, VoiceModels models) => servedTranscriptionModel(
      'openai',
      'gpt-transcribe',
      (id, client) => transcriptionModelOf(
        ProviderModelSpec(providerType: 'openai', model: id, credentialRef: 'openai'),
        keys,
        client: client,
      ),
      client: served.client,
      models: models,
    )!;

    test('the person\'s gateway is asked for the chosen model only', () async {
      final served = Endpoints(gone: {'gpt-transcribe'});
      final list = lists(['gpt-transcribe', 'whisper-1']);
      final model = servedTranscriptionModel(
        'cloudflare-gateway',
        'gpt-transcribe',
        (id, client) => transcriptionModelOf(
          ProviderModelSpec(providerType: 'openai', model: id, credentialRef: 'openai'),
          keys,
          client: client,
        ),
        client: served.client,
        models: list.models,
      )!;
      await expectLater(
        model.transcribe(Uint8List(8), AbortController().signal),
        throwsA(anything),
      );
      expect(served.asked, ['gpt-transcribe']);
      expect(list.refused, isEmpty);
    });

    test('speech to text: the next listed model takes the recording', () async {
      final served = Endpoints(gone: {'gpt-transcribe'});
      final list = lists(['gpt-transcribe', 'whisper-1']);
      final model = heard(served, list.models);
      expect((model.provider, model.modelId), ('openai.transcription', 'gpt-transcribe'));
      final text = await model.transcribe(Uint8List(8), AbortController().signal);
      expect(text.text, 'the words');
      expect(served.asked, ['gpt-transcribe', 'whisper-1']);
      expect(list.refused, [
        {'gpt-transcribe'},
      ]);
    });

    test('speech to text: none left is said in the app\'s words', () async {
      final served = Endpoints(gone: {'gpt-transcribe', 'whisper-1'});
      final list = lists(['gpt-transcribe', 'whisper-1']);
      final dictate = transcribeWith(heard(served, list.models));
      await expectLater(
        dictate(
          RecordedAudio(bytes: Uint8List(8), mediaType: 'audio/wav', durationMs: 1),
          lang: 'en',
          signal: AbortController().signal,
        ),
        throwsA(predicate((e) => '$e'.contains('Speech to text did not work'))),
      );
      expect(served.asked, ['gpt-transcribe', 'whisper-1']);
    });
  });

  group('the device\'s voice instead (withReadFallback, readingQueue)', () {
    test('a refused model before anything was heard: the other voice reads, said once', () async {
      final (cloud, clouds) = speaker();
      final (device, devices) = speaker();
      var told = 0;
      final playback = withVoiceFallback(cloud, device, () => told++)('Hi.', onState: (_) {});
      clouds.single.end.completeError(const VoiceModelRefused('gone'));
      await turn();
      expect((devices.length, told), (1, 1));
      playback.pause();
      expect(devices.single.paused, isTrue);
      devices.single.end.complete();
      await playback.done;
    });

    test('not after it was heard, nor for another failure', () async {
      for (final (heard, error) in [
        (true, const VoiceModelRefused('gone')),
        (false, const SpeechFailure('refused key')),
      ]) {
        final (cloud, clouds) = speaker();
        final (device, devices) = speaker();
        final playback = withVoiceFallback(cloud, device, () {})('Hi.', onState: (_) {});
        if (heard) clouds.single.say(ReadAloudState.playing);
        final failed = expectLater(playback.done, throwsA(same(error)));
        clouds.single.end.completeError(error);
        await failed;
        expect(devices, isEmpty, reason: '$heard $error');
      }
    });

    test('a refusal that arrives after a stop starts no other voice', () async {
      final (cloud, clouds) = speaker(LateReading.new);
      final (device, devices) = speaker();
      final playback = withVoiceFallback(cloud, device, () {})('Hi.', onState: (_) {});
      playback.stop();
      final failed = expectLater(playback.done, throwsA(isA<VoiceModelRefused>()));
      clouds.single.end.completeError(const VoiceModelRefused('gone'));
      await failed;
      expect(devices, isEmpty);
    });

    test('what a reading finds is applied once nothing is read', () async {
      final queue = ReadingQueue();
      final (voice, readings) = speaker();
      var applied = 0;
      queue.later(() => applied++);
      expect(applied, 1);
      final track = queue.track(voice);
      track('one', onState: (_) {});
      track('two', onState: (_) {});
      queue.later(() => applied++);
      readings.first.end.complete();
      await turn();
      expect(applied, 1);
      final failed = expectLater(readings.last.done, throwsA(anything));
      readings.last.end.completeError(const SpeechFailure('no'));
      await failed;
      await turn();
      expect(applied, 2);
    });
  });

  test('a refused model is left out while the app runs, never stored', () async {
    final db = await databaseFactoryMemory.openDatabase('refused-voice');
    final records = SembastRecords.named(db, 'model_listings');
    final listings = ModelListings(records);
    final list = Listing(
      provider: 'openai',
      models: models(['tts-1', 'gpt-4o-mini-tts']),
      fetchedAt: 1,
    );
    List<String>? ids(ModelListings of) => of.forVoice('openai')?.map((x) => x.id).toList();
    await listings.put(list);
    expect(listings.forVoice('google'), isNull);
    listings.refuseVoice('openai', {'tts-1'});
    expect(ids(listings), ['gpt-4o-mini-tts']);
    // Read again, it still names it: still left out.
    await listings.put(list);
    expect(ids(listings), ['gpt-4o-mini-tts']);
    final again = ModelListings(records);
    await again.load();
    expect(ids(again), ['tts-1', 'gpt-4o-mini-tts']);
    await listings.forget('openai');
    await listings.put(list);
    expect(ids(listings), ['tts-1', 'gpt-4o-mini-tts']);
  });

  group('in the app', () {
    testWidgets('no speech model in OpenAI\'s list: another voice reads, and says so', (
      tester,
    ) async {
      final served = Served(Endpoints());
      final r = await reading(tester, ['whisper-1'], served);
      expect(notice, findsNothing);
      // Google AI's list has a speech model: it reads in OpenAI's place.
      await r.listen();
      expect(notice, findsOneWidget);
      expect(served.google, isNotEmpty);
      expect(served.openai.asked, isEmpty);
      await tap(tester, find.byKey(const ValueKey('read-replaced-dismiss')));
      expect(notice, findsNothing);
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('no speech model anywhere: the device\'s voice reads', (tester) async {
      final served = Served(Endpoints());
      final h = await harness(tester, googleKey: false);
      await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: openaiKey());
      await tester.runAsync(
        () => SettingsStore(
          SembastRecords.main(h.db),
        ).save(DemoSettings({'readAloudEngine': 'provider', 'ttsProvider': 'openai'})),
      );
      await pumpApp(
        tester,
        h,
        listingClient: listingsWith(h, ['gpt-5', 'whisper-1']),
        speechEngine: FakeSpeechEngine(),
        audioPlayer: SilentPlayer.new,
        size: const Size(1280, 900),
      );
      expect(chatOf(tester).readAloud, isNotNull);
      // OpenAI is not offered to read by.
      await openSettings(tester, 'voice');
      await tap(tester, find.byKey(const ValueKey('tts-provider')));
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text(readDeviceLabel), findsAtLeastNWidgets(2), reason: 'the menu is open');
      expect(find.text(readProviderLabel('OpenAI')), findsNothing);
      await tester.pump(const Duration(minutes: 3));
      expect(served.openai.asked, isEmpty);
    });

    testWidgets('the assistant\'s "voice" setting is of the provider that can read', (
      tester,
    ) async {
      final h = await harness(tester);
      await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: openaiKey());
      await tester.runAsync(
        () => SettingsStore(
          SembastRecords.main(h.db),
        ).save(DemoSettings({'readAloudEngine': 'provider', 'ttsProvider': 'openai'})),
      );
      final rec = ScriptedCalls()..calls.add(('get_app_settings', {'setting': 'voice'}));
      await pumpApp(
        tester,
        h,
        alter: scripted(rec),
        listingClient: listingsWith(h, ['gpt-5', 'whisper-1']),
        speechEngine: FakeSpeechEngine(),
        audioPlayer: SilentPlayer.new,
        size: const Size(1280, 900),
      );
      final c = chatOf(tester).controller;
      unawaited(c.run('Which voices are there?'));
      await until(tester, () => rec.results.isNotEmpty && !c.value.isRunning, 'the setting');
      final read = jsonEncode(rec.results['get_app_settings']);
      expect(read, contains('"${speechDefOf('google')!.voices.first}"'));
      expect(read, isNot(contains('"alloy"')));
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('a speech model gone at the call: the next of the list reads', (tester) async {
      final served = Served(Endpoints(gone: {'gpt-4o-mini-tts'}));
      final r = await reading(tester, ['gpt-4o-mini-tts', 'tts-1'], served);
      await r.listen();
      expect(served.openai.asked, ['gpt-4o-mini-tts', 'tts-1']);
      expect(notice, findsNothing);
      expect(find.textContaining('Reading aloud did not work'), findsNothing);
      // The refused one is not asked again.
      await r.listen();
      expect(served.openai.asked, ['gpt-4o-mini-tts', 'tts-1', 'tts-1']);
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('every speech model gone: another voice reads, and says so', (tester) async {
      final served = Served(Endpoints(gone: {'gpt-4o-mini-tts', 'tts-1'}));
      final r = await reading(tester, ['gpt-4o-mini-tts', 'tts-1'], served);
      await r.listen();
      expect(served.openai.asked, ['gpt-4o-mini-tts', 'tts-1']);
      expect(r.engine.said, isNotEmpty);
      expect(notice, findsOneWidget);
      expect(find.textContaining('Reading aloud did not work'), findsNothing);
      // From then on OpenAI is not asked: Google AI reads, still said.
      await tap(tester, find.byKey(const ValueKey('read-replaced-dismiss')));
      await r.listen();
      expect(served.openai.asked, hasLength(2));
      expect(served.google, isNotEmpty);
      expect(notice, findsOneWidget);
      await tester.pump(const Duration(minutes: 3));
    });

    testWidgets('dictation: gpt-transcribe, and the next listed model when it is gone', (
      tester,
    ) async {
      final served = Served(Endpoints(gone: {'gpt-transcribe'}));
      final h = await harness(tester);
      await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: openaiKey());
      FakeCapture.made.clear();
      final app = await pumpApp(
        tester,
        h,
        listingClient: listingsWith(h, [
          'gpt-transcribe',
          'gpt-live-transcribe',
          'gpt-4o-mini-transcribe',
        ]),
        modelClient: served.client,
        capture: FakeCapture.new,
        size: const Size(1280, 900),
      );
      await openSettings(tester, 'voice');
      await choose(tester, 'stt-provider', 'OpenAI');
      while (app.screens.isNotEmpty) {
        await tap(tester, find.byKey(const ValueKey('screen-back')));
      }
      final mic = find.byKey(const ValueKey('composer-mic'));
      Future<void> dictate() async {
        await tap(tester, mic);
        await tap(tester, mic);
        await allow(tester);
      }

      await dictate();
      expect(served.openai.asked, ['gpt-transcribe', 'gpt-4o-mini-transcribe']);
      final box = tester.widget<TextField>(find.byKey(const ValueKey('composer-input')));
      expect(box.controller!.text, 'the words');
      expect(find.textContaining('Speech to text did not work'), findsNothing);
      // The refused one is not asked again, and the agent is built on the one that answers.
      await dictate();
      expect(served.openai.asked.skip(2), ['gpt-4o-mini-transcribe']);
      expect(
        (h.config.media!.transcriptionModel! as TranscriptionModel).modelId,
        'gpt-4o-mini-transcribe',
      );
      expect(tester.takeException(), isNull);
    });
  });
}
