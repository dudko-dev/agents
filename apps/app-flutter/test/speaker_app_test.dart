// A phone's readings in the app: which player they go to, what the provider is asked for, and what
// happens to "Always" when the reading is heard to come through. The loudspeaker, the microphone
// and the provider are made ones: nothing here says what a real phone's canceller does.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show pcmToWav;
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/engines/live_audio/headphones.dart';
import 'package:dudko_agent_app/engines/live_audio/live_audio.dart';
import 'package:dudko_agent_app/engines/live_audio/pcm_player.dart';
import 'package:dudko_agent_app/voice_chat/logic.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/storage/records.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show SpeechAudio, SpeechVoice;
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'demo_app_test.dart';
import 'helpers/echo_sound.dart';
import 'helpers/scripted_gemini.dart';
import 'voice_chat_test.dart' show FakeLiveAudio, PausableFakeAudio;

final _spoken = speechLike(6000);

/// Gemini for the chat and the words heard; OpenAI's speech as a WAV, every request noted.
({http.Client client, List<Map<String, Object?>> speech}) _served() {
  final gemini = ScriptedGemini();
  final speech = <Map<String, Object?>>[];
  final client = MockClient((r) async {
    if (r.url.path.endsWith('/audio/speech')) {
      speech.add(jsonDecode(r.body) as Map<String, Object?>);
      return http.Response.bytes(
        pcmToWav(Uint8List.view(_spoken.buffer), sampleRate: 24000),
        200,
        headers: {'content-type': 'audio/wav'},
      );
    }
    if (r.url.path.endsWith('/interactions')) {
      return http.Response(
        jsonEncode({
          'steps': [
            {
              'content': [
                {'type': 'text', 'text': 'What is the capital of France?'},
              ],
            },
          ],
        }),
        200,
        headers: {'content-type': 'application/json'},
      );
    }
    final copy = http.Request(r.method, r.url)
      ..headers.addAll(r.headers)
      ..bodyBytes = r.bodyBytes;
    return http.Response.fromStream(await gemini.client.send(copy));
  });
  return (client: client, speech: speech);
}

class _Pcm implements PcmPlayer {
  var played = 0;
  var closed = 0;
  double heard = 0;
  @override
  Future<void> open() async {}
  @override
  void play(Int16List pcm) => played += pcm.length;
  @override
  double playedMs() => heard;
  @override
  void revive() {}
  @override
  void silence() => heard = 0;
  @override
  void close() => closed++;
}

/// A device's voice that goes on reading.
class _Speech extends FakeSpeechEngine {
  final finished = Completer<void>();
  @override
  Future<void> say(
    String text, {
    String? lang,
    SpeechVoice? voice,
    double rate = 1,
    void Function()? onStart,
  }) async {
    await super.say(text, lang: lang, voice: voice, rate: rate, onStart: onStart);
    await finished.future;
  }
}

class _Talk extends SilentPlayer {
  static var played = 0;
  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async => played++;
}

Finder _key(String value) => find.byKey(ValueKey(value));

Future<void> _tapSettled(WidgetTester tester, String key) async {
  await tester.pump(pressSettles);
  await tap(tester, _key(key));
}

Future<void> _step(WidgetTester tester) async {
  await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
  await tester.pump(const Duration(milliseconds: 100));
}

typedef _App = ({DemoAppState app, List<Map<String, Object?>> speech, _Pcm pcm, Harness h});

Future<_App> _pump(WidgetTester tester, {String engine = 'provider'}) async {
  FakeLiveAudio.made.clear();
  _Talk.played = 0;
  final messenger = tester.binding.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(headphonesChannel, (call) async => false);
  addTearDown(() => messenger.setMockMethodCallHandler(headphonesChannel, null));
  final h = await harness(tester);
  await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
  await tester.runAsync(
    () => SettingsStore(SembastRecords.main(h.db)).save(
      DemoSettings({
        'readAloudEngine': engine,
        'ttsProvider': 'openai',
        'voiceTurnsBargeInMode': 'confirmed',
        'voiceTurnsBargeIn': true,
      }),
    ),
  );
  final served = _served();
  final pcm = _Pcm();
  final app = await pumpApp(
    tester,
    h,
    liveAudio: PausableFakeAudio.new,
    speechEngine: _Speech(),
    audioPlayer: SilentPlayer.new,
    talkPlayer: _Talk.new,
    talkOutput: () => pcm,
    capture: FakeCapture.new,
    modelClient: served.client,
  );
  return (app: app, speech: served.speech, pcm: pcm, h: h);
}

/// Every dialog in the way answered yes, until the microphone is open.
Future<void> _agree(WidgetTester tester) async {
  for (var i = 0; i < 40 && FakeLiveAudio.listening.isEmpty; i++) {
    for (final key in ['voice-begin', 'voice-consent-allow', 'consent-continue']) {
      if (_key(key).evaluate().isNotEmpty) await _tapSettled(tester, key);
    }
    await _step(tester);
  }
}

/// Turn by turn switched on, a phrase said, and the answer being read.
Future<void> _toReading(WidgetTester tester, _App it) async {
  await tap(tester, _key('composer-turns'));
  await _agree(tester);
  final mic = FakeLiveAudio.listening.single;
  mic.say(500, loud: false);
  mic.say(700, loud: true);
  mic.say(1500, loud: false);
  for (
    var i = 0;
    i < 200 && it.app.turns!.screen.state.value.status != VoiceTurnsStatus.reading;
    i++
  ) {
    await _step(tester);
  }
  expect(it.app.turns!.screen.state.value.status, VoiceTurnsStatus.reading);
}

void main() {
  testWidgets('a provider\'s reading goes through the samples\' loudspeaker, asked as WAV', (
    tester,
  ) async {
    final it = await _pump(tester);
    await _toReading(tester, it);
    for (var i = 0; i < 20 && it.pcm.played == 0; i++) {
      await _step(tester);
    }
    expect(it.speech.first['response_format'], 'wav');
    expect(it.pcm.played, _spoken.length);
    expect(_Talk.played, 0);
    final state = it.app.turns!.screen.state.value;
    expect(state.bargeIn, VoiceTurnsBargeIn.confirmed);
    expect(state.bargeInUnavailable, isNull, reason: 'not known to come through');

    // Heard to come through: nothing said over a reading is taken, and the screen says so.
    final mic = FakeLiveAudio.listening.single;
    for (var i = 0; i < 120; i++) {
      it.pcm.heard += 40;
      mic.push(heardAt(it.pcm.heard, sound: _spoken, gain: 0.3));
      if (it.app.turns!.screen.state.value.bargeInUnavailable != null) break;
      if (i % 5 == 4) await tester.pump(const Duration(milliseconds: 40));
    }
    await tester.pump(const Duration(milliseconds: 100));
    expect(
      it.app.turns!.screen.state.value.bargeInUnavailable,
      VoiceTurnsBargeInUnavailable.speaker,
    );
    expect(it.app.turns!.screen.state.value.bargeIn, isNull);
    await tap(tester, _key('composer-turns'));
  });

  testWidgets('the device\'s own voice cannot be checked: "Always" is off on a loudspeaker', (
    tester,
  ) async {
    final it = await _pump(tester, engine: 'device');
    await _toReading(tester, it);
    expect(
      it.app.turns!.screen.state.value.bargeInUnavailable,
      VoiceTurnsBargeInUnavailable.speaker,
    );
    expect(it.pcm.played, 0);
    await tap(tester, _key('composer-turns'));
  });

  for (final engine in ['provider', 'device']) {
    testWidgets('a conversation says whether a voice can stop it: $engine', (tester) async {
      final it = await _pump(tester, engine: engine);
      it.app.talk!.screen.onStart(const VoiceStartChoice(way: voiceWayChain));
      await settle(tester);
      await _agree(tester);
      expect(FakeLiveAudio.listening, isNotEmpty);
      expect(it.app.talk!.screen.state.value.voiceInterrupts, engine == 'provider');
      it.app.talk!.stop();
      await settle(tester);
    });
  }

  test('only a phone has a loudspeaker for readings', () {
    for (final platform in TargetPlatform.values) {
      debugDefaultTargetPlatformOverride = platform;
      final phone = platform == TargetPlatform.android || platform == TargetPlatform.iOS;
      expect(platformTalkOutput() != null, phone, reason: platform.name);
    }
    debugDefaultTargetPlatformOverride = null;
  });
}
