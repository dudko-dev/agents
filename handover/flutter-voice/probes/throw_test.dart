import 'dart:async';
import 'dart:typed_data';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' hide Json;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';
import 'helpers/voice_chat.dart' hide Json;
import 'helpers/voice_clock.dart';
import 'helpers/voice_sound.dart';

class BadPlayer extends SpeechAudioPlayer {
  @override
  Future<void> play(SpeechAudio a, {required void Function() onEnded, required void Function(Object) onError}) async {}
  @override
  void pause() {}
  @override
  Future<void> resume() async {}
  @override
  Future<void> stop() => throw StateError('player gone');
}

void main() {
  for (final when in ['playing', 'unlocked']) test('player.stop throws synchronously: $when', () async {
    final c = NotingChat({'isReady': true});
    final mic = FakeMic(VoiceSource.owner);
    final clock = FakeClock();
    final errors = <Object>[];
    final catcher = FlutterErrorCatcher(errors);
    final voice = VoiceChat(
      chat: c, now: clock.now, setTimer: clock.setTimer,
      transport: VoiceChatChain(
        inputs: [VoiceInput(detector: mic, record: mic.record)],
        transcribe: (r, {required lang, required signal}) async => 'hello',
        synthesize: (t, {lang, required signal}) async => SpeechAudio(bytes: Uint8List(1), mediaType: 'audio/wav'),
        createPlayer: BadPlayer.new,
      ));
    await voice.start();
    if (when == 'playing') {
      for (final f in frames(true, 600)) { await clock.advance(f.ms); mic.frame(f); }
      for (final f in frames(false, 1000)) { await clock.advance(f.ms); mic.frame(f); }
      for (var i = 0; i < 20; i++) await turn();
      print('saying "${voice.value.saying}" ${voice.value.session.status}');
    }
    voice.stop();
    for (var i = 0; i < 20; i++) await turn();
    catcher.restore();
    print('$when: snapshot mic=${voice.value.session.microphone} detector stops=${mic.stops} live recordings=${mic.live} errors=$errors');
    Object? again;
    try { await voice.start(); } catch (e) { again = e; }
    print('$when: start again: $again');
  });

  test('NaN level', () {
    expect(() => (double.nan * 20).round(), throwsUnsupportedError);
  });
  test('greek', () {
    print('greek ${isVoicePhrase('ΑΚΥΡΩΣ', ['ακυρως'])} ${'ΑΚΥΡΩΣ'.toLowerCase()}');
  });
}
