// Voice (`app/voice.dart`, `engines/`): the choice of provider, model and voice as the app makes
// it (its picks on the core's recorded listings), the settings, a provider's voice - its request,
// its words on a failure (never the provider's text), and the GUARD that a speech model reads ONE
// key bound to its provider and endpoint - and the engines' pure parts: the device's voices,
// spd-say's arguments (the text never an option), a piece's file deleted once it was played.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:audioplayers/audioplayers.dart' show DeviceFileSource;
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/voice.dart';
import 'package:dudko_agent_app/engines/spd_say.dart';
import 'package:dudko_agent_app/engines/speech_out_native.dart';
import 'package:dudko_agent_app/engines/tts_plugin.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter_tts/dudko_agent_flutter_tts.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _fixtures = '../../packages/agent-dart/test/fixtures/models';

List<ModelInfo> listing(String provider) {
  final body = jsonDecode(File('$_fixtures/$provider-models.json').readAsStringSync());
  return provider == 'google' ? parseGoogleModels(body) : parseOpenAIModels(body);
}

ModelInfo m(String id) => ModelInfo(id: id, label: id, tools: false);

class _Hinted implements HintedTranscriptionModel {
  final hints = <(String?, String?)>[];
  late String Function() answer;

  @override
  String get provider => 'test';
  @override
  String get modelId => 'hinted';

  @override
  Future<Transcription> transcribe(Uint8List audio, AbortSignal signal) async =>
      Transcription(text: answer());

  @override
  Future<Transcription> transcribeHinted(
    Uint8List audio,
    AbortSignal signal, {
    String? language,
    String? prompt,
  }) async {
    hints.add((language, prompt));
    return Transcription(text: answer());
  }
}

// Shaped like keys, made here: no real credential is in this file.
final googleKey = 'AIza${'Kq3v' * 9}';
final openaiKey = 'sk-${'Tq4w' * 10}';

/// A process that prints [out] and exits with [code] once [done] completes.
class FakeProcess implements Process {
  FakeProcess({String out = '', this.code = 0, Future<void>? done})
    : stdout = Stream<List<int>>.value(utf8.encode(out)),
      _done = done ?? Future.value();
  final int code;
  final Future<void> _done;
  bool killed = false;
  @override
  final Stream<List<int>> stdout;
  @override
  Stream<List<int>> get stderr => const Stream.empty();
  @override
  Future<int> get exitCode => _done.then((_) => killed ? -15 : code);
  @override
  bool kill([ProcessSignal signal = ProcessSignal.sigterm]) => killed = true;
  @override
  int get pid => 1;
  @override
  IOSink get stdin => throw UnimplementedError();
}

void main() {
  test('a voice mode’s transcription is told the language and what was heard before', () async {
    final model = _Hinted();
    var say = 'что сегодня';
    final told = withContext((context) => transcribeWith(model, told: true, context: context));
    Future<String> hear() => told(
      RecordedAudio(bytes: Uint8List(8), mediaType: 'audio/wav', durationMs: 1),
      lang: 'ru-RU',
      signal: AbortController().signal,
    );
    model.answer = () => say;
    expect(await hear(), 'что сегодня');
    say = 'а завтра';
    expect(await hear(), 'а завтра');
    expect(model.hints, [('ru-RU', null), ('ru-RU', 'что сегодня')]);
    // All it was told, back again: it read its context, not the sound.
    say = 'что сегодня а завтра';
    expect(await hear(), '');
    // Dictation tells nothing.
    model.hints.clear();
    await transcribeWith(model)(
      RecordedAudio(bytes: Uint8List(8), mediaType: 'audio/wav', durationMs: 1),
      lang: 'ru-RU',
      signal: AbortController().signal,
    );
    expect(model.hints, isEmpty);
  });

  group('the models (models/voice.ts)', () {
    test('picks as the app does on the same listings', () {
      final openai = listing('openai');
      expect(pickVoiceModel('transcription', 'openai', openai)!.model.id, 'gpt-transcribe');
      expect(pickVoiceModel('speech', 'openai', openai)!.model.id, 'gpt-4o-mini-tts');
      expect(
        voiceModels('transcription', 'openai', openai).map((m) => m.id),
        unorderedEquals(['gpt-transcribe', 'gpt-4o-transcribe', 'whisper-1']),
      );
      // With no `gpt-transcribe`: a mini first, a gpt model before whisper-1; never a diarizing one.
      expect(
        pickVoiceModel('transcription', 'openai', [
          m('whisper-1'),
          m('gpt-4o-transcribe'),
          m('gpt-4o-mini-transcribe'),
          m('gpt-4o-transcribe-diarize'),
        ])!.model.id,
        'gpt-4o-mini-transcribe',
      );
      // A gpt model and its mini first; tts-1 before tts-1-hd.
      expect(pickVoiceModel('speech', 'openai', [m('tts-1-hd'), m('tts-1')])!.model.id, 'tts-1');
      // Google: a released model before a preview; Flash-Lite before Flash before Pro; not live.
      expect(
        pickVoiceModel('speech', 'google', [
          m('gemini-2.5-pro-preview-tts'),
          m('gemini-2.5-flash-preview-tts'),
          m('gemini-3.1-flash-lite-tts'),
          m('gemini-3.1-flash-tts'),
        ])!.model.id,
        'gemini-3.1-flash-lite-tts',
      );
      expect(
        pickVoiceModel('transcription', 'google', [
          m('gemini-3.5-transcribe-live'),
          m('gemini-3.5-transcribe-preview'),
          m('gemini-3.5-transcribe'),
        ])!.model.id,
        'gemini-3.5-transcribe',
      );
      expect(voiceModels('speech', 'google', [m('gemini-2.5-flash')]), isEmpty);
    });

    test('the person\'s model while listed; the provider and voice as the app resolves them', () {
      final openai = listing('openai');
      final chosen = pickVoiceModel('transcription', 'openai', openai, 'whisper-1')!;
      expect((chosen.model.id, chosen.chosen), ('whisper-1', true));
      expect(pickVoiceModel('transcription', 'openai', openai, 'gpt-5')!.chosen, isFalse);
      expect(pickVoiceModel('speech', 'anthropic', [m('claude')]), isNull);
      const connected = ['anthropic', 'openai', 'google'];
      String? resolve(String kind, {String? chosen, String? operator}) => resolveVoiceProvider(
        kind: kind,
        chosen: chosen,
        operator: operator,
        connected: connected,
      );
      expect(resolve('transcription'), 'openai');
      expect(resolve('speech', operator: 'google'), 'google');
      expect(resolve('speech', chosen: 'google', operator: 'openai'), 'google');
      // Never a provider that is not connected, nor one that cannot.
      expect(resolve('speech', chosen: 'qwen', operator: 'anthropic'), 'openai');
      expect(
        resolveVoiceProvider(
          kind: 'speech',
          chosen: 'openai',
          operator: null,
          connected: const ['anthropic'],
        ),
        isNull,
      );
      expect(providerVoice('openai', 'nova'), 'nova');
      expect(providerVoice('openai', 'Kore'), 'alloy');
      expect(providerVoice('google', null), 'Kore');
      expect(providerVoice('anthropic', 'nova'), '');
    });

    test('the settings: on, read by the device; only known values kept', () {
      final s = DemoSettings();
      expect((s.readAloud, s.readAloudEngine, s.sttProvider, s.ttsVoice), (true, 'device', '', ''));
      final bad = DemoSettings({
        'sttProvider': 'anthropic',
        'ttsProvider': 'qwen',
        'readAloudEngine': 'clone',
        'ttsVoice': openaiKey,
        'sttModel': 'x' * 201,
        'deviceVoice': googleKey,
      });
      expect(
        (bad.sttProvider, bad.ttsProvider, bad.readAloudEngine, bad.ttsVoice, bad.sttModel),
        ('', '', 'device', '', ''),
      );
      expect(bad.deviceVoice, '');
      final good = DemoSettings({
        'sttProvider': 'google',
        'ttsProvider': 'openai',
        'readAloudEngine': 'provider',
        'ttsVoice': 'nova',
        'deviceVoice': 'Samantha|en-US',
      });
      expect(
        (good.sttProvider, good.ttsProvider, good.readAloudEngine, good.ttsVoice),
        ('google', 'openai', 'provider', 'nova'),
      );
      expect((good.toStored()['set']! as Map)['ttsVoice'], 'nova');
    });
  });

  group('a provider\'s voice (agent/voice.ts synthesizeWith)', () {
    late ProviderCredentialStore keys;
    setUp(() async {
      keys = ProviderCredentialStore(MemoryVaultForTests());
      await keys.saveKey(ref: 'google', providerType: 'google', apiKey: googleKey);
      await keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: openaiKey);
    });

    test('OpenAI: its model, voice and mp3, with its own key to its own host', () async {
      final seen = <http.Request>[];
      final client = MockClient((r) async {
        seen.add(r);
        return http.Response.bytes([0xff, 0xfb, 0x90, 0x00, 1, 2, 3], 200);
      });
      const spec = ProviderModelSpec(
        providerType: 'openai',
        model: 'gpt-4o-mini-tts',
        credentialRef: 'openai',
      );
      final say = synthesizeWith(
        (provider: 'openai', modelId: 'gpt-4o-mini-tts', label: '', voice: 'nova'),
        spec,
        keys,
        client: client,
      );
      final audio = await say('Hello there.', signal: AbortController().signal);
      expect(audio.mediaType, 'audio/mpeg');
      final r = seen.single;
      expect(r.url.host, 'api.openai.com');
      expect(r.headers['authorization'], 'Bearer $openaiKey');
      final body = jsonDecode(r.body) as Map;
      expect(
        (body['model'], body['voice'], body['input']),
        ('gpt-4o-mini-tts', 'nova', 'Hello there.'),
      );
      expect(body['response_format'], 'mp3');

      // As WAV when asked: what "Smart" interruption reads the samples of.
      final wav = synthesizeWith(
        (provider: 'openai', modelId: 'gpt-4o-mini-tts', label: '', voice: 'nova'),
        spec,
        keys,
        client: client,
        format: 'wav',
      );
      await wav('Hello there.', signal: AbortController().signal);
      expect((jsonDecode(seen.last.body) as Map)['response_format'], 'wav');
    });

    test('Gemini 2.5 / 3.1 TTS: the words to read it, not answer it, before the text', () async {
      final texts = <String>[];
      final client = MockClient((r) async {
        texts.add(
          ((jsonDecode(r.body) as Map)['contents'] as List).first['parts'][0]['text'] as String,
        );
        return http.Response(
          jsonEncode({
            'candidates': [
              {
                'content': {
                  'parts': [
                    {
                      'inlineData': {
                        'mimeType': 'audio/L16;rate=24000',
                        'data': base64Encode([0, 0, 1, 0]),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          200,
        );
      });
      Future<SpeechAudio> read(String model) => synthesizeWith(
        (provider: 'google', modelId: model, label: '', voice: 'Kore'),
        ProviderModelSpec(providerType: 'google', model: model, credentialRef: 'google'),
        keys,
        client: client,
      )('Shall I fix it?', signal: AbortController().signal);
      final audio = await read('gemini-2.5-flash-preview-tts');
      expect(audio.mediaType, 'audio/wav');
      await read('gemini-3.8-flash-tts');
      expect(texts, ['$geminiReadInstructions: Shall I fix it?', 'Shall I fix it?']);
    });

    test('a failure in the app\'s words, never the provider\'s text; a stop is a stop', () async {
      final client = MockClient(
        (r) async => http.Response('{"error":"key $openaiKey is wrong"}', 401),
      );
      const spec = ProviderModelSpec(
        providerType: 'openai',
        model: 'tts-1',
        credentialRef: 'openai',
      );
      final say = synthesizeWith(
        (provider: 'openai', modelId: 'tts-1', label: '', voice: 'alloy'),
        spec,
        keys,
        client: client,
      );
      final failed = await say(
        'Hi.',
        signal: AbortController().signal,
      ).then<Object?>((_) => null, onError: (Object e) => e);
      expect(failed, isA<SpeechFailure>());
      final words = (failed! as SpeechFailure).message;
      expect(words, startsWith('Reading aloud did not work: The provider did not accept the key'));
      expect(words, isNot(contains(openaiKey)));
      expect(readFailedText(StateError('openai.speech answered 429')), contains('(429)'));
      expect(readFailedText(Exception('socket')), contains('could not be reached'));
      // Aborted: the abort, not a failure in words.
      final stopped = AbortController()..abort();
      final hung = MockClient((r) => Completer<http.Response>().future);
      final err = await synthesizeWith(
        (provider: 'openai', modelId: 'tts-1', label: '', voice: 'alloy'),
        spec,
        keys,
        client: hung,
      )('Hi.', signal: stopped.signal).then<Object?>((_) => null, onError: (Object e) => e);
      expect(err, isNot(isA<SpeechFailure>()));
    });

    test('guard: a speech model reads only its own key, bound to its provider', () async {
      final seen = <String?>[];
      final client = MockClient((r) async {
        seen.add(r.headers['authorization'] ?? r.headers['x-goog-api-key']);
        return http.Response.bytes([0xff, 0xfb, 0x90, 0x00], 200);
      });
      // A spec naming Google's key for OpenAI: no key is read, nothing is sent with one.
      const wrong = ProviderModelSpec(
        providerType: 'openai',
        model: 'tts-1',
        credentialRef: 'google',
      );
      final say = synthesizeWith(
        (provider: 'openai', modelId: 'tts-1', label: '', voice: 'alloy'),
        wrong,
        keys,
        client: client,
      );
      final failed = await say(
        'Hi.',
        signal: AbortController().signal,
      ).then<Object?>((_) => null, onError: (Object e) => e);
      expect(failed, isA<SpeechFailure>());
      expect(seen, isEmpty);
      // The transcription model likewise: its own ref, on its own provider.
      final stt = transcriptionModelOf(
        const ProviderModelSpec(
          providerType: 'google',
          model: 'gemini-3.5-transcribe',
          credentialRef: 'google',
        ),
        keys,
      )!;
      expect((stt.provider, stt.modelId), ('google.transcription', 'gemini-3.5-transcribe'));
      expect(
        transcriptionModelOf(const ProviderModelSpec(providerType: 'google', model: 'x'), keys),
        isNull,
      );
      expect(
        transcriptionModelOf(
          const ProviderModelSpec(providerType: 'anthropic', model: 'x', credentialRef: 'a'),
          keys,
        ),
        isNull,
      );
    });
  });

  group('the engines', () {
    test('the device\'s voices under the ids a saved choice has', () {
      final voices = voicesOfDevice(const [
        DeviceVoice(name: 'Samantha', locale: 'en-US'),
        DeviceVoice(name: 'en-us-x-net', locale: 'en_US', network: true),
        DeviceVoice(name: 'Samantha', locale: 'en-US'),
        DeviceVoice(name: '', locale: 'de-DE'),
      ]);
      expect(voices.map((v) => (v.id, v.lang, v.localService)), [
        ('Samantha|en-US', 'en-US', null),
        ('en-us-x-net|en-US', 'en-US', false),
      ]);
    });

    test('this platform reads with the plugin of this repository', () {
      for (final platform in [
        TargetPlatform.android,
        TargetPlatform.iOS,
        TargetPlatform.macOS,
        TargetPlatform.windows,
      ]) {
        expect(platformSpeechEngine(platform: platform), isA<PluginSpeechEngine>());
      }
    });

    testWidgets('the device reads a piece with the saved voice, and its failure is the engine\'s', (
      tester,
    ) async {
      final calls = <MethodCall>[];
      Completer<Object?>? reading;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(DeviceTts.channel, (call) {
        calls.add(call);
        if (call.method == 'voices') {
          return Future.value([
            {'name': 'Samantha', 'locale': 'en-US'},
          ]);
        }
        if (call.method == 'speak') return (reading = Completer<Object?>()).future;
        return Future.value(call.method == 'speaking' ? true : null);
      });
      addTearDown(
        () =>
            tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(DeviceTts.channel, null),
      );
      final engine = PluginSpeechEngine();
      final voice = (await engine.voices()).single;

      var done = false;
      unawaited(engine.say('Hello.', lang: 'en', voice: voice).then((_) => done = true));
      await tester.pump();
      final sent = calls.last.arguments as Map;
      expect((sent['text'], sent['language']), ('Hello.', 'en'));
      expect(sent['voice'], {'name': 'Samantha', 'locale': 'en-US'});
      expect(done, isFalse);
      // Stop: the piece ends without an error, and the platform is told.
      engine.cancel();
      await tester.pump();
      expect(done, isTrue);
      expect(calls.last.method, 'stop');

      Object? failed;
      unawaited(engine.say('Again.').catchError((Object e) => failed = e));
      await tester.pump();
      reading!.completeError(PlatformException(code: 'tts', message: 'no voice data'));
      await tester.pump();
      expect(failed, isA<SpeechOutputError>());

      // A device that cannot be asked has no voices.
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        DeviceTts.channel,
        (call) => throw PlatformException(code: 'tts'),
      );
      expect(await engine.voices(), isEmpty);
    });

    test('spd-say\'s voices: its listing, a line each, odd names left out', () {
      final voices = voicesOfSpdSay(
        'NAME LANGUAGE VARIANT\n'
        'english en none\n'
        'german de none\n'
        r'bad;name en none'
        '\n'
        'english en-US klatt\n'
        'odd ""\n',
      );
      expect(voices.map((v) => (v.name, v.lang)), [('english', 'en'), ('german', 'de')]);
    });

    test('guard: spd-say gets the text after "--" - never an option or a command', () {
      expect(spdSayArguments('-C now', lang: 'en-GB'), [
        '--wait',
        '--language',
        'en-GB',
        '--',
        '-C now',
      ]);
      // A language or voice not of their shape is not passed at all.
      expect(spdSayArguments('x', lang: 'en; rm -rf /'), ['--wait', '--', 'x']);
      expect(
        spdSayArguments(
          'x',
          voice: const SpeechVoice(id: '--cancel\nx', name: 'n', lang: 'en'),
        ),
        ['--wait', '--', 'x'],
      );
      expect(
        spdSayArguments(
          'x',
          voice: const SpeechVoice(id: 'german', name: 'german', lang: 'de'),
        ),
        ['--wait', '--synthesis-voice', 'german', '--', 'x'],
      );
    });

    test('spd-say: a piece read to its end; a cancelled one ends without an error', () async {
      final calls = <List<String>>[];
      final hold = Completer<void>();
      final engine = SpdSayEngine(
        '/usr/bin/spd-say',
        start: (exe, args) async {
          calls.add(args);
          if (args.first == '--list-synthesis-voices') {
            return FakeProcess(out: 'NAME LANGUAGE VARIANT\nenglish en none\n');
          }
          return FakeProcess(done: args.first == '--wait' ? hold.future : null);
        },
      );
      expect((await engine.voices()).single.name, 'english');
      var started = false;
      final piece = engine.say('Hello.', lang: 'en', onStart: () => started = true);
      await Future<void>.delayed(Duration.zero);
      expect(started, isTrue);
      engine.cancel();
      hold.complete();
      await piece;
      expect(calls.last, ['--cancel']);
      // A piece the program could not read fails as the engine's error.
      final failing = SpdSayEngine('/usr/bin/spd-say', start: (_, _) async => FakeProcess(code: 1));
      await expectLater(failing.say('x'), throwsA(isA<SpeechOutputError>()));
      expect(findSpdSay({'PATH': '/nowhere:/also-not'}), isNull);
    });

    test('a piece\'s own file, deleted once it was played', () async {
      final dir = await Directory.systemTemp.createTemp('read-aloud-test');
      addTearDown(() => dir.delete(recursive: true));
      final made = await fileSource(
        SpeechAudio(Uint8List.fromList([1, 2, 3]), 'audio/mpeg'),
        directory: dir,
      );
      final path = (made.source as DeviceFileSource).path;
      expect(path, endsWith('.mp3'));
      expect(File(path).readAsBytesSync(), [1, 2, 3]);
      // A random name, not the bytes' hash: two of the same audio are two files.
      final again = await fileSource(
        SpeechAudio(Uint8List.fromList([1, 2, 3]), 'audio/mpeg'),
        directory: dir,
      );
      expect((again.source as DeviceFileSource).path, isNot(path));
      await made.release!();
      await again.release!();
      expect(dir.listSync(), isEmpty);
      expect(audioExtension('audio/wav'), 'wav');
    });
  });
}
