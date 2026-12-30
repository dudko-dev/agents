// A conversation by voice in the app (lib/voice_chat/, Settings → Voice → Conversation), over a
// scripted microphone: what may open it, what must be agreed before, and what ends it. The sound
// itself is `live_audio_test.dart`'s; the conversation's own rules are the package's.
//
// GUARDs, each mutation-checked: off until switched on; no microphone before the person agreed to
// where the sound goes; a "no" opens nothing; Settings over the chat, the switch and leaving the
// app end it; the permission is forgotten with the switch and never restored from a backup.

import 'dart:typed_data';

import 'package:audioplayers/audioplayers.dart';
import 'package:dudko_agent/dudko_agent.dart' show AbortController;
import 'package:dudko_agent_app/app/voice_ui.dart' show readProviderLabel;
import 'package:dudko_agent_app/demo_app.dart';
import 'package:dudko_agent_app/engines/live_audio/mic_errors.dart';
import 'package:dudko_agent_app/engines/speech_out_native.dart' show talkAudioContext;
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'demo_app_test.dart';

/// The microphone and the loudspeaker, scripted: how often they were opened and let go.
class FakeLiveAudio implements GeminiLiveAudio {
  static final made = <FakeLiveAudio>[];
  FakeLiveAudio() {
    made.add(this);
  }
  var opened = 0;
  var closed = 0;

  /// The ones opened and not let go.
  static List<FakeLiveAudio> get listening => [
    for (final a in made)
      if (a.opened > 0 && a.closed == 0) a,
  ];
  static int get openedEver => made.fold(0, (n, a) => n + a.opened);

  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) async => opened++;
  @override
  void play(Int16List pcm) {}
  @override
  num playedMs() => 0;
  @override
  void silence() {}
  @override
  Future<Int16List> decode(SpeechAudio audio) async => Int16List(0);
  @override
  void close() => closed++;
}

Finder _key(String key) => find.byKey(ValueKey(key));

Future<Harness> _pump(
  WidgetTester tester, {
  Size size = const Size(390, 844),
  bool openai = false,
}) async {
  FakeLiveAudio.made.clear();
  final h = await harness(tester);
  if (openai) {
    await h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-${'Hv8r' * 10}');
  }
  await pumpApp(
    tester,
    h,
    size: size,
    liveAudio: FakeLiveAudio.new,
    speechEngine: FakeSpeechEngine(),
    audioPlayer: SilentPlayer.new,
    capture: FakeCapture.new,
  );
  return h;
}

/// Settings → Voice → Conversation on, the recognition-and-read-aloud way (no socket is opened by
/// it before anything is said), and back to the chat.
Future<void> _switchOn(WidgetTester tester) async {
  await openSettings(tester, 'voice');
  await tap(tester, _key('talk-on'));
  await tap(tester, _key('talk-way-chain'));
  await tap(tester, _key('screen-close'));
}

/// The header's button, the dialog's "Start" and, when asked, the permissions.
Future<void> _start(WidgetTester tester) async {
  await tap(tester, _key('voice-entry'));
  await tap(tester, _key('voice-begin'));
}

Future<void> _agree(WidgetTester tester) async {
  if (_key('voice-consent-allow').evaluate().isNotEmpty) {
    await tap(tester, _key('voice-consent-allow'));
  }
  if (_key('consent-continue').evaluate().isNotEmpty) await tap(tester, _key('consent-continue'));
}

void main() {
  testWidgets('GUARD: off until it is switched on: no way in, no microphone', (tester) async {
    await _pump(tester);
    expect(_key('voice-entry'), findsNothing);
    await openSettings(tester, 'voice');
    expect(_key('talk-on'), findsOneWidget);
    expect(_key('talk-way-chain'), findsNothing);
    expect(FakeLiveAudio.openedEver, 0);
  });

  testWidgets('GUARD: the microphone opens only after the person agreed where its sound goes', (
    tester,
  ) async {
    final h = await _pump(tester);
    await _switchOn(tester);
    // Offered now, and still nothing listens.
    expect(_key('voice-entry'), findsOneWidget);
    expect(FakeLiveAudio.openedEver, 0);

    await _start(tester);
    expect(_key('voice-consent'), findsOneWidget);
    expect(FakeLiveAudio.openedEver, 0);
    await tap(tester, _key('voice-consent-cancel'));
    expect(FakeLiveAudio.openedEver, 0);
    expect(await tester.runAsync(h.dump), isNot(contains('voiceChatConsent: [google]')));

    await _start(tester);
    await tap(tester, _key('voice-consent-allow'));
    // And the permission for what is sent as text.
    expect(FakeLiveAudio.openedEver, 0);
    await tap(tester, _key('consent-continue'));
    expect(FakeLiveAudio.openedEver, 1);
    expect(await tester.runAsync(h.dump), contains('voiceChatConsent: [google]'));
  });

  testWidgets('GUARD: Settings over the chat end it', (tester) async {
    await _pump(tester);
    await _switchOn(tester);
    await _start(tester);
    await _agree(tester);
    expect(FakeLiveAudio.openedEver, 1);
    expect(FakeLiveAudio.listening, hasLength(1));
    await openSettings(tester, 'providers');
    expect(FakeLiveAudio.listening, isEmpty);
  });

  testWidgets('GUARD: the app left ends it (the web build keeps it)', (tester) async {
    await _pump(tester);
    await _switchOn(tester);
    await _start(tester);
    await _agree(tester);
    expect(FakeLiveAudio.listening, hasLength(1));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await settle(tester);
    // Another window in front, a system sheet: not left.
    expect(FakeLiveAudio.listening, hasLength(1));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await settle(tester);
    expect(FakeLiveAudio.listening, isEmpty);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(tester);
    // Coming back opens nothing by itself.
    expect(FakeLiveAudio.openedEver, 1);
  });

  testWidgets('GUARD: switched off, the permission for sound is forgotten', (tester) async {
    final h = await _pump(tester);
    await _switchOn(tester);
    await _start(tester);
    await _agree(tester);
    expect(await tester.runAsync(h.dump), contains('voiceChatConsent: [google]'));
    await openSettings(tester, 'voice');
    await tap(tester, _key('talk-on'));
    expect(await tester.runAsync(h.dump), contains('voiceChat: false'));
    expect(await tester.runAsync(h.dump), isNot(contains('voiceChatConsent: [google]')));
    await tap(tester, _key('screen-close'));
    expect(_key('voice-entry'), findsNothing);
  });

  testWidgets('GUARD: the gates of its own refuse a provider the person did not allow', (
    tester,
  ) async {
    await _pump(tester, openai: true);
    await _switchOn(tester);
    final app = tester.state<DemoAppState>(find.byType(DemoApp));
    // Nothing was asked yet, so nothing was agreed to.
    expect(await tester.runAsync(app.talkKey), isNull);
    final heard = await tester.runAsync(() async {
      try {
        await app.talkHeard(
          RecordedAudio(bytes: Uint8List(32), mediaType: 'audio/wav', durationMs: 1),
        );
        return 'sent';
      } catch (error) {
        return '$error';
      }
    });
    expect(heard, contains('Google'));
    expect(heard, isNot('sent'));

    // A provider's voice: the answer's words go to it only once the person allowed it.
    await openSettings(tester, 'voice');
    await choose(tester, 'tts-provider', readProviderLabel('OpenAI'));
    final voice = app.talkVoice();
    expect(voice, isNotNull);
    final said = await tester.runAsync(() async {
      try {
        await voice!('Hello', signal: AbortController().signal);
        return 'sent';
      } catch (error) {
        return '$error';
      }
    });
    expect(said, contains('OpenAI'));
    expect(said, isNot('sent'));
  });

  test('GUARD: what Settings keeps of a conversation is bounded', () {
    final settings = DemoSettings({
      'voiceChat': 'yes',
      'voiceChatWay': 'satellite',
      'voiceChatName': 'x' * 41,
      'voiceChatSilenceMinutes': 0,
      'voiceChatMaxMinutes': 100000,
      'voiceChatConsent': List.generate(17, (i) => 'p$i'),
    });
    expect(settings.voiceChat, isFalse);
    expect(settings.voiceChatWay, '');
    expect(settings.voiceChatName, '');
    expect(settings.voiceChatSilenceMinutes, 3);
    expect(settings.voiceChatMaxMinutes, 30);
    expect(settings.voiceChatConsent, isEmpty);
    final secret = DemoSettings({'voiceChatName': 'AIzaSyA1234567890abcdefghijklmnopqrstuv'});
    expect(secret.voiceChatName, '');
  });

  test('the browser\'s refusal of the microphone is said as what it is', () {
    for (final (thrown, code) in [
      ('NotAllowedError: Permission denied', 'not-allowed'),
      ('SecurityError: blocked', 'not-allowed'),
      ('NotFoundError: Requested device not found', 'audio-capture'),
      ('NotReadableError: Could not start audio source', 'busy'),
      ('TypeError: something else', 'failed'),
    ]) {
      expect(microphoneRefused(thrown).code, code, reason: thrown);
    }
  });

  test('the conversation\'s player: other sound goes on, headphones keep the answer', () async {
    for (final headphones in [true, false]) {
      final context = await talkAudioContext(headphones: () async => headphones);
      expect(context.android.audioFocus, AndroidAudioFocus.none);
      expect(context.android.isSpeakerphoneOn, !headphones);
      expect(context.iOS.category, AVAudioSessionCategory.playAndRecord);
    }
  });
}
