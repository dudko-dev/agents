// The demo's dictation engine (`engines/speech_plugin.dart`): the plugin `speech_to_text` behind
// the chat's recognizer seam, against a scripted platform - no microphone, no speech service.

import 'dart:convert';

import 'package:dudko_agent_demo/engines/speech_plugin.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:speech_to_text/speech_to_text.dart';
import 'package:speech_to_text_platform_interface/speech_to_text_platform_interface.dart';

class FakePlatform extends SpeechToTextPlatform {
  bool permission = true;
  bool available = true;
  final calls = <String>[];

  @override
  Future<bool> hasPermission() async => permission;

  @override
  Future<bool> initialize({debugLogging = false, List<SpeechConfigOption>? options}) async {
    calls.add('initialize');
    return available && permission;
  }

  @override
  Future<bool> listen({
    String? localeId,
    partialResults = true,
    onDevice = false,
    int listenMode = 0,
    sampleRate = 0,
    SpeechListenOptions? options,
  }) async {
    calls.add('listen:$localeId:${options?.partialResults}:${options?.listenMode.name}');
    onStatus?.call('listening');
    return true;
  }

  @override
  Future<void> stop() async => calls.add('stop');

  @override
  Future<void> cancel() async => calls.add('cancel');

  void say(String words, {required bool isFinal}) => onTextRecognition?.call(
    jsonEncode({
      'alternates': [
        {'recognizedWords': words, 'confidence': 0.9},
      ],
      'resultType': isFinal ? 2 : 1,
    }),
  );

  void fail(String code, {bool permanent = true}) =>
      onError?.call(jsonEncode({'errorMsg': code, 'permanent': permanent}));
}

class Heard {
  Heard(SpeechRecognizerLike rec) {
    rec.onresult = (ev) => results.addAll([
      for (final r in ev.results) '${r.isFinal ? 'final' : 'interim'}:${r.transcript}',
    ]);
    rec.onerror = (ev) => errors.add('${ev.error}');
    rec.onend = () => ended += 1;
  }
  final results = <String>[];
  final errors = <String>[];
  int ended = 0;
}

void main() {
  late FakePlatform platform;
  setUp(() => SpeechToTextPlatform.instance = platform = FakePlatform());

  PluginSpeechRecognizer recognizer() => PluginSpeechRecognizer(SpeechToText.withMethodChannel())
    ..lang = 'de-DE'
    ..interimResults = true;

  test('guard: building the recognizer asks the platform nothing - no permission prompt', () async {
    final rec = recognizer();
    Heard(rec);
    await pumpEventQueue();
    expect(platform.calls, isEmpty);
  });

  test('a dictation: the words as they come, the final ones, then the end', () async {
    final rec = recognizer();
    final heard = Heard(rec);
    rec.start();
    await pumpEventQueue();
    expect(platform.calls, ['initialize', 'listen:de_DE:true:dictation']);
    platform.say('guten', isFinal: false);
    platform.say('guten Tag', isFinal: true);
    platform.onStatus?.call('done');
    await pumpEventQueue();
    expect(heard.results, ['interim:guten', 'final:guten Tag']);
    expect(heard.errors, isEmpty);
    expect(heard.ended, 1);
  });

  test('through the chat controller: stop hands the last words over', () async {
    final finals = <String>[];
    final stt = SpeechToTextController(
      createRecognizer: () => PluginSpeechRecognizer(SpeechToText.withMethodChannel()),
      onFinal: finals.add,
    );
    addTearDown(stt.dispose);
    stt.start();
    await pumpEventQueue();
    expect(stt.listening, isTrue);
    platform.say('hello there', isFinal: false);
    await pumpEventQueue();
    expect(stt.interim, 'hello there');
    stt.stop();
    await pumpEventQueue();
    expect(platform.calls.last, 'stop');
    expect(stt.finishing, isTrue);
    platform.say('hello there', isFinal: true);
    platform.onStatus?.call('done');
    await pumpEventQueue();
    expect(finals, ['hello there']);
    expect(stt.listening, isFalse);
    expect(stt.error, isNull);
  });

  test('the microphone refused: said in the Web Speech API\'s word, nothing listens', () async {
    platform.permission = false;
    final rec = recognizer();
    final heard = Heard(rec);
    rec.start();
    await pumpEventQueue();
    expect(platform.calls, ['initialize']);
    expect(heard.errors, ['not-allowed']);
    expect(heard.ended, 1);
  });

  test('no recognition service on the device: unsupported', () async {
    platform.available = false;
    final rec = recognizer();
    final heard = Heard(rec);
    rec.start();
    await pumpEventQueue();
    expect(heard.errors, ['unsupported']);
    expect(heard.ended, 1);
  });

  test('a platform error ends the dictation with its code', () async {
    final rec = recognizer();
    final heard = Heard(rec);
    rec.start();
    await pumpEventQueue();
    platform.fail('error_audio_error');
    await pumpEventQueue();
    expect(heard.errors, ['audio-capture']);
    expect(heard.ended, 1);
    expect(platform.calls, contains('cancel'));
  });

  test('guard: abort lets the microphone go at once and drops what comes after', () async {
    final rec = recognizer();
    final heard = Heard(rec);
    rec.start();
    await pumpEventQueue();
    rec.abort();
    await pumpEventQueue();
    expect(platform.calls.last, 'cancel');
    expect(heard.ended, 1);
    platform.say('late words', isFinal: true);
    platform.onStatus?.call('done');
    await pumpEventQueue();
    expect(heard.results, isEmpty);
    expect(heard.ended, 1);
  });

  test('the error names', () {
    expect(speechErrorCode('error_permission'), 'not-allowed');
    expect(speechErrorCode('error_speech_recognizer_request_not_authorized'), 'not-allowed');
    expect(speechErrorCode('error_no_match'), 'no-speech');
    expect(speechErrorCode('error_speech_timeout'), 'no-speech');
    expect(speechErrorCode('error_busy'), 'busy');
    expect(speechErrorCode('error_server'), 'error_server');
  });

  test('where the plugin is the recognizer: not the web, not Linux', () {
    for (final p in [
      TargetPlatform.android,
      TargetPlatform.iOS,
      TargetPlatform.macOS,
      TargetPlatform.windows,
    ]) {
      expect(pluginRecognizerFactory(web: false, platform: p), isNotNull, reason: '$p');
    }
    expect(pluginRecognizerFactory(web: false, platform: TargetPlatform.linux), isNull);
    expect(pluginRecognizerFactory(web: true, platform: TargetPlatform.android), isNull);
  });
}
