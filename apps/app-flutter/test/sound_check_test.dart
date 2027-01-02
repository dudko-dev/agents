// "Sound check" (`voice_chat/sound_check.dart`): what it measures in a made room, and its dialog
// in Settings. The room, the microphone and the players are made ones: nothing here says what a
// real phone does.

import 'dart:async';
import 'dart:typed_data';

import 'package:dudko_agent_app/app/i18n.dart';
import 'package:dudko_agent_app/engines/live_audio/headphones.dart';
import 'package:dudko_agent_app/engines/live_audio/pcm_player.dart';
import 'package:dudko_agent_app/engines/live_audio/wav.dart';
import 'package:dudko_agent_app/voice_chat/sound_check.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'demo_app_test.dart';
import 'helpers/echo_sound.dart';

/// What sounds, and how much of it each way of playing lets into the microphone.
class _Room {
  _Room({this.cancels = true});

  /// The conversation's player with processing leaves nothing of the sound.
  final bool cancels;
  Int16List? playing;
  double at = 0;
  var conversation = false;

  /// Microphones opened, by the processing asked, and how many were let go.
  final opened = <bool>[];
  var closed = 0;

  void play(Int16List sound, {required bool conversation}) {
    playing = sound;
    at = 0;
    this.conversation = conversation;
  }
}

class _Mic implements GeminiLiveAudio {
  _Mic(this.room, this.processing);
  final _Room room;
  final bool processing;
  Timer? _timer;
  var _quiet = 0.0;

  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) async {
    room.opened.add(processing);
    _timer = Timer.periodic(const Duration(milliseconds: 40), (_) {
      final sound = room.playing;
      if (sound == null) return onAudio(heardAt(_quiet += 40));
      room.at += 40;
      final cancelled = room.cancels && room.conversation && processing;
      onAudio(heardAt(room.at, sound: sound, gain: cancelled ? 0 : 0.3));
    });
  }

  @override
  void close() {
    room.closed++;
    _timer?.cancel();
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Pcm implements PcmPlayer {
  _Pcm(this.room);
  final _Room room;
  var _played = false;
  @override
  Future<void> open() async {}
  @override
  void play(Int16List pcm) {
    _played = true;
    room.play(pcm, conversation: true);
  }

  @override
  double playedMs() => _played ? room.at : 0;
  @override
  void revive() {}
  @override
  void silence() => room.playing = null;
  @override
  void close() {}
}

class _Ordinary extends SilentPlayer implements TimedSound {
  _Ordinary(this.room);
  final _Room room;
  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async {
    room.play(pcmOfWav(audio.bytes, rate: geminiLiveOutputRate), conversation: false);
    Timer(const Duration(seconds: 6), onEnded);
  }

  @override
  Duration get position => Duration(milliseconds: room.at.round());

  @override
  Future<void> stop() async => room.playing = null;
}

SoundCheckDevices _devices(_Room room, {bool headphones = false}) => SoundCheckDevices(
  microphone: ({required processing}) => _Mic(room, processing),
  output: () => _Pcm(room),
  ordinary: () => _Ordinary(room),
  headphones: () async => headphones,
);

Future<T> _over<T>(WidgetTester tester, Future<T> work) async {
  var done = false;
  late T result;
  unawaited(
    work.then((value) {
      result = value;
      done = true;
    }),
  );
  for (var i = 0; i < 120 && !done; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  expect(done, isTrue);
  return result;
}

Finder _key(String value) => find.byKey(ValueKey(value));

void main() {
  testWidgets('each way is measured: what cancels it, what does not', (tester) async {
    final room = _Room();
    final devices = _devices(room);
    expect(devices.passes, hasLength(3));
    final results = <SoundCheckPass>[
      for (final pass in devices.passes) await _over(tester, devices.run(pass)),
    ];
    expect(
      [for (final pass in results) soundCheckOutcome(pass.found!)],
      [SoundCheckOutcome.stays, SoundCheckOutcome.comes, SoundCheckOutcome.comes],
    );
    expect(room.opened, [true, true, false]);
    expect((room.closed, room.playing), (3, null));
    final loud = results[2].found!;
    expect(loud.lagMs, closeTo(120, 40));
    expect(loud.playingDb!, greaterThan(loud.quietDb! + 12));
    expect(soundCheckLines(results[1]), contains(tr('fl.check.comes')));
    expect(soundCheckModes(headphones: false, passes: results), [
      tr('fl.check.providerWorks', {'mode': tr('talk.bargeInAlways')}),
      tr('fl.check.deviceOff', {'mode': tr('talk.bargeInAlways')}),
    ]);
  });

  testWidgets('a player that lets it through: "Always" is off here', (tester) async {
    final devices = _devices(_Room(cancels: false));
    final first = await _over(tester, devices.run(devices.passes.first));
    expect(soundCheckOutcome(first.found!), SoundCheckOutcome.comes);
    expect(
      soundCheckModes(headphones: false, passes: [first]).first,
      tr('fl.check.providerOff', {'mode': tr('talk.bargeInAlways')}),
    );
  });

  testWidgets('a microphone that does not open is said, not measured', (tester) async {
    final devices = SoundCheckDevices(
      microphone: ({required processing}) => throw StateError('no microphone'),
      output: () => _Pcm(_Room()),
      ordinary: null,
    );
    expect(devices.passes, hasLength(2));
    await expectLater(
      () => devices.run(devices.passes.first),
      throwsStateError,
      reason: 'the platform making it failed',
    );
    final refusing = SoundCheckDevices(
      microphone: ({required processing}) => _Refusing(_Room(), processing),
      output: () => _Pcm(_Room()),
      ordinary: null,
    );
    final result = await _over(tester, refusing.run(refusing.passes.first));
    expect(result.found, isNull);
    expect(soundCheckLines(result).last, tr('fl.check.failed'));
  });

  testWidgets('Settings → Voice on a phone: the numbers of each way, and a copy of them', (
    tester,
  ) async {
    final copied = <String>[];
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') copied.add((call.arguments as Map)['text'] as String);
      return null;
    });
    messenger.setMockMethodCallHandler(headphonesChannel, (call) async => false);
    addTearDown(() {
      messenger.setMockMethodCallHandler(SystemChannels.platform, null);
      messenger.setMockMethodCallHandler(headphonesChannel, null);
    });
    final room = _Room();
    final h = await harness(tester);
    await pumpApp(
      tester,
      h,
      speechEngine: FakeSpeechEngine(),
      audioPlayer: SilentPlayer.new,
      talkPlayer: () => _Ordinary(room),
      talkOutput: () => _Pcm(room),
      checkAudio: ({required processing}) => _Mic(room, processing),
      capture: FakeCapture.new,
    );
    await openSettings(tester, 'voice');
    await tester.ensureVisible(_key('sound-check-open'));
    await tester.pumpAndSettle();
    await tap(tester, _key('sound-check-open'));
    expect(_key('sound-check'), findsOneWidget);
    expect(room.opened, isEmpty, reason: 'the button of the dialog opens the microphone');
    expect(_key('sound-check-copy'), findsNothing);
    await tester.tap(_key('sound-check-run'));
    for (var i = 0; i < 400 && room.closed < 3; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    await tester.pump(const Duration(seconds: 1));
    expect(room.closed, 3);
    expect(find.textContaining(tr('fl.check.speaker')), findsOneWidget);
    expect(find.textContaining(tr('fl.check.conversation')), findsNWidgets(2));
    expect(find.textContaining(tr('fl.check.stays')), findsOneWidget);
    expect(find.textContaining(tr('fl.check.comes')), findsNWidgets(2));
    await tap(tester, _key('sound-check-copy'));
    expect(copied.single, contains(tr('fl.check.stays')));
    expect(copied.single, contains(tr('fl.check.ordinary')));
    await tap(tester, _key('sound-check-close'));
    expect(_key('sound-check'), findsNothing);
  });

  testWidgets('no button without the devices to check with', (tester) async {
    final h = await harness(tester);
    await pumpApp(tester, h, speechEngine: FakeSpeechEngine(), audioPlayer: SilentPlayer.new);
    await openSettings(tester, 'voice');
    expect(_key('sound-check-open'), findsNothing);
  });
}

class _Refusing extends _Mic {
  _Refusing(super.room, super.processing);
  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) async => throw StateError('refused');
}
