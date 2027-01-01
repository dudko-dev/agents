// The sound of a voice conversation off the web (lib/engines/live_audio/), without a device: the
// microphone's pieces, what closes it, the silence where nothing cancels the echo, `record`'s
// settings, PulseAudio's programs, the clock, WAV. The players themselves are run where they are:
// test/live_audio_pulse_test.dart (Linux), integration_test/live_audio_test.dart (macOS, Windows).

import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show pcmToWav;
import 'package:audioplayers/audioplayers.dart';
import 'package:dudko_agent_app/engines/audio_player.dart';
import 'package:dudko_agent_app/engines/live_audio/capture_worklet.dart';
import 'package:dudko_agent_app/engines/live_audio/device_audio.dart';
import 'package:dudko_agent_app/engines/live_audio/lead_player.dart';
import 'package:dudko_agent_app/engines/live_audio/microphone_record.dart';
import 'package:dudko_agent_app/engines/live_audio/pcm_player.dart';
import 'package:dudko_agent_app/engines/live_audio/pulse.dart';
import 'package:dudko_agent_app/engines/live_audio/wav.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show MicError, SpeechAudio;
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:record/record.dart';

class FakeMicrophone implements LiveMicrophone {
  FakeMicrophone({this.cancelsEcho = true});
  @override
  bool cancelsEcho;
  final log = <String>[];
  Completer<void>? preparing;
  Completer<void>? starting;
  Object? refuse;
  final sound = StreamController<Uint8List>(sync: true);

  @override
  Future<void> prepare() async {
    log.add('prepare');
    await preparing?.future;
    if (refuse case final err?) throw err;
  }

  @override
  Future<Stream<Uint8List>> start() async {
    log.add('start');
    await starting?.future;
    return sound.stream;
  }

  @override
  void close() => log.add('close');
}

class FakePlayer implements PcmPlayer {
  final log = <String>[];
  double heard = 0;
  Object? broken;

  @override
  Future<void> open() async => log.add('open');
  @override
  void play(Int16List pcm) {
    if (broken case final err?) throw err;
    log.add('play ${pcm.length}');
  }

  @override
  double playedMs() => heard;
  @override
  void revive() => log.add('revive');
  @override
  void silence() {
    heard = 0;
    log.add('silence');
  }

  @override
  void close() => log.add('close');
}

/// A player whose sound can be turned down.
class FadingFakePlayer extends FakePlayer implements FadingPcmPlayer {
  @override
  bool fadeOut(double ms) {
    log.add('fade ${ms.round()}');
    return true;
  }
}

/// `audioplayers`' player: what it was told of its volume.
class VolumePlayer implements AudioPlayer {
  final volumes = <double>[];
  var stopped = 0;
  var played = false;
  var positionsAskedEarly = false;
  final positions = StreamController<Duration>(onCancel: () async {});

  // As the plugin: there is nothing to tell before it plays.
  @override
  Stream<Duration> get onPositionChanged {
    positionsAskedEarly = !played;
    return positions.stream;
  }

  // Its cancel is a future of the test's own zone: a pump finishes it.
  @override
  Stream<void> get onPlayerComplete => StreamController<void>(onCancel: () async {}).stream;
  @override
  Future<void> play(
    Source source, {
    double? volume,
    double? balance,
    AudioContext? ctx,
    Duration? position,
    PlayerMode? mode,
  }) async => played = true;
  @override
  Future<void> setVolume(double volume) async => volumes.add(volume);
  @override
  Future<void> stop() async => stopped++;
  @override
  Future<void> dispose() async {}
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class Rig {
  Rig({bool cancelsEcho = true}) : microphone = FakeMicrophone(cancelsEcho: cancelsEcho);
  final FakeMicrophone microphone;
  final player = FakePlayer();
  double now = 0;
  final heard = <Int16List>[];
  final lost = <Object>[];
  late final audio = DeviceLiveAudio(microphone: microphone, player: player, now: () => now);

  Future<void> open() => audio.open(onAudio: heard.add, onLost: lost.add);

  void hear(List<int> samples) =>
      microphone.sound.add(Uint8List.sublistView(Int16List.fromList(samples)));
}

class FakeRecorder implements LiveRecorder {
  bool allowed = true;
  Completer<bool>? asking;
  RecordConfig? config;
  int disposed = 0;
  @override
  Future<bool> hasPermission() => asking?.future ?? Future.value(allowed);
  @override
  Future<Stream<Uint8List>> startStream(RecordConfig config) async {
    this.config = config;
    return const Stream.empty();
  }

  @override
  Future<void> dispose() async => disposed++;
}

class FakeProcess implements Process {
  FakeProcess(this.executable, this.arguments);
  final String executable;
  final List<String> arguments;
  final written = <int>[];
  final signals = <ProcessSignal>[];
  final _exit = Completer<int>();
  final out = StreamController<List<int>>();
  late final _in = StreamController<List<int>>(sync: true)..stream.listen(written.addAll);
  @override
  late final IOSink stdin = IOSink(_in.sink);
  @override
  Stream<List<int>> get stdout => out.stream;
  @override
  Stream<List<int>> get stderr => const Stream.empty();
  @override
  Future<int> get exitCode => _exit.future;
  @override
  int get pid => 1;
  void end(int code) => _exit.complete(code);
  @override
  bool kill([ProcessSignal signal = ProcessSignal.sigterm]) {
    signals.add(signal);
    if (!_exit.isCompleted) _exit.complete(-9);
    return true;
  }
}

Future<void> settled() => Future<void>.delayed(Duration.zero);

void main() {
  group('the microphone', () {
    test('what it hears comes in pieces of 40 ms, whatever the stream cuts', () async {
      final rig = Rig();
      await rig.open();
      final samples = [for (var i = 0; i < 1500; i++) i - 750];
      final bytes = Uint8List.sublistView(Int16List.fromList(samples));
      for (var at = 0; at < bytes.length; at += 333) {
        rig.microphone.sound.add(
          Uint8List.sublistView(bytes, at, at + 333 > bytes.length ? bytes.length : at + 333),
        );
      }
      expect(rig.heard.map((p) => p.length), [640, 640]);
      expect([...rig.heard[0], ...rig.heard[1]], samples.take(1280));
      rig.audio.close();
    });

    test('guard: refused: the error is told, nothing is started and all is let go', () async {
      final rig = Rig()..microphone.refuse = MicError('not-allowed');
      await expectLater(rig.open(), throwsA(isA<MicError>()));
      expect(rig.microphone.log, isNot(contains('start')));
      expect(rig.microphone.log.last, 'close');
      expect(rig.player.log.toSet(), {'close'});
    });

    test('guard: closed while permission is asked: it is never started', () async {
      final rig = Rig()..microphone.preparing = Completer();
      final opening = rig.open();
      rig.audio.close();
      rig.microphone.preparing!.complete();
      await opening;
      expect(rig.microphone.log, isNot(contains('start')));
    });

    test(
      'guard: closed while it starts: what was started is let go, and nothing is heard',
      () async {
        final rig = Rig()..microphone.starting = Completer();
        final opening = rig.open();
        await settled();
        rig.audio.close();
        rig.microphone.starting!.complete();
        await opening;
        // Once at once, and again for what was opened since.
        expect(rig.microphone.log, ['prepare', 'start', 'close', 'close']);
        expect(rig.player.log, ['open', 'close', 'close']);
        expect(rig.microphone.sound.hasListener, isFalse);
      },
    );

    test('guard: closed: nothing it hears is handed on', () async {
      final rig = Rig();
      await rig.open();
      rig.audio.close();
      expect(rig.microphone.sound.hasListener, isFalse);
      expect(rig.microphone.log.last, 'close');
      rig.audio
        ..play(Int16List(100))
        ..silence();
      expect(rig.player.log, ['open', 'close']);
    });

    test('guard: closed by who hears it: the rest of the same sound is not handed on', () async {
      final rig = Rig();
      var pieces = 0;
      await rig.audio.open(
        onAudio: (_) {
          pieces++;
          rig.audio.close();
        },
        onLost: rig.lost.add,
      );
      rig.hear(List.filled(1920, 1));
      expect(pieces, 1);
    });

    test('guard: lost once, when its stream ends or fails', () async {
      for (final end in [
        (Rig r) => unawaited(r.microphone.sound.close()),
        (Rig r) => r.microphone.sound.addError(StateError('gone')),
      ]) {
        final rig = Rig();
        await rig.open();
        end(rig);
        await settled();
        expect(rig.lost, hasLength(1));
        rig.audio.close();
      }
    });

    testWidgets('guard: five seconds without a sound: the microphone is lost', (tester) async {
      final rig = Rig();
      await rig.open();
      Future<void> pass(int seconds) async {
        for (var i = 0; i < seconds; i++) {
          rig.now += 1000;
          await tester.pump(const Duration(seconds: 1));
        }
      }

      await pass(4);
      rig.hear(List.filled(640, 0));
      await pass(4);
      expect(rig.lost, isEmpty);
      await pass(2);
      expect(rig.lost, hasLength(1));
      await pass(5);
      expect(rig.lost, hasLength(1));
      rig.audio.close();
    });
  });

  group('where nothing cancels the echo', () {
    test('guard: what is heard while the agent sounds, and just after, is silence', () async {
      final rig = Rig(cancelsEcho: false);
      await rig.open();
      expect(rig.audio.bargeIn, isFalse);
      final loud = List.filled(640, 900);
      rig.hear(loud);
      rig.audio.play(Int16List(2400));
      rig.hear(loud);
      rig
        ..now = 100
        ..hear(loud);
      rig.player.heard = 100;
      rig
        ..now = 499
        ..hear(loud)
        ..now = 500
        ..hear(loud);
      expect(rig.heard.map((p) => p.first), [900, 0, 0, 0, 900]);
      // Cut: the loudspeaker's own buffer still goes on.
      rig.audio.play(Int16List(2400));
      rig.now = 600;
      rig.audio.silence();
      rig.now = 950;
      rig.hear(loud);
      expect(rig.heard.last.first, 0);
      rig
        ..now = 1000
        ..hear(loud);
      expect(rig.heard.last.first, 900);
      rig.audio.close();
    });

    testWidgets('a sound cut short dies away: not counted, still kept out, then silenced', (
      tester,
    ) async {
      var now = 0.0;
      final microphone = FakeMicrophone(cancelsEcho: false);
      final player = FadingFakePlayer();
      final heard = <int>[];
      final audio = DeviceLiveAudio(microphone: microphone, player: player, now: () => now);
      await audio.open(onAudio: (pcm) => heard.add(pcm.first), onLost: (_) {});
      void hear() =>
          microphone.sound.add(Uint8List.sublistView(Int16List.fromList(List.filled(640, 900))));
      audio.play(Int16List(24000));
      player.heard = 10;
      var over = false;
      unawaited(audio.fadeOut(150)!.then((_) => over = true));
      expect(player.log.last, 'fade 150');
      expect(audio.playedMs(), 0, reason: 'none of it is counted any more');
      await tester.pump(const Duration(milliseconds: 100));
      expect(over, isFalse);
      now = 100;
      hear();
      await tester.pump(const Duration(milliseconds: 50));
      expect(over, isTrue);
      expect(player.log.last, 'silence');
      // And the tail of the room after it.
      now = 549;
      hear();
      now = 550;
      hear();
      expect(heard, [0, 0, 900]);

      // What is played meanwhile cuts it short.
      audio.play(Int16List(2400));
      audio.fadeOut(150)?.ignore();
      audio.play(Int16List(480));
      expect(player.log.sublist(player.log.length - 3), ['fade 150', 'silence', 'play 480']);
      audio.close();
    });

    testWidgets('a player that cannot turn down, and a held piece: at once', (tester) async {
      final rig = Rig();
      await rig.open();
      rig.audio.play(Int16List(2400));
      expect(rig.audio.fadeOut(150), isNull);
      rig.audio.close();
      // The lead holds what has not begun: it goes, and the player under it turns down.
      final inner = FadingFakePlayer();
      final lead = LeadPlayer(inner, now: () => 0);
      lead.play(Int16List(2400));
      expect(lead.fadeOut(150), isTrue);
      await tester.pump(const Duration(seconds: 1));
      expect(inner.log, ['fade 150'], reason: 'the held piece never sounds');
      final plain = LeadPlayer(FakePlayer(), now: () => 0);
      expect(plain.fadeOut(150), isFalse);
    });

    test('with it the person is heard over the agent', () async {
      final rig = Rig();
      await rig.open();
      rig.audio.play(Int16List(24000));
      rig.hear(List.filled(640, 900));
      expect(rig.heard.single.first, 900);
      expect(rig.audio.bargeIn, isTrue);
      rig.audio.close();
    });
  });

  test('what was heard is never more than what was given; a player that fails ends it', () async {
    final rig = Rig();
    await rig.open();
    rig.audio.play(Int16List(2400));
    rig.player.heard = 160;
    expect(rig.audio.playedMs(), 100);
    rig.audio.silence();
    expect(rig.audio.playedMs(), 0);
    rig.player.broken = StateError('no loudspeaker');
    rig.audio.play(Int16List(10));
    expect(rig.lost, isEmpty, reason: 'not from inside the call');
    await settled();
    expect(rig.lost, hasLength(1));
    rig.audio.close();
  });

  testWidgets('guard: a loudspeaker that stops is started again, and lost after five seconds', (
    tester,
  ) async {
    final rig = Rig();
    await rig.open();
    Future<void> pass(int seconds, {num heard = 0}) async {
      for (var i = 0; i < seconds; i++) {
        rig.now += 1000;
        rig.player.heard += heard;
        rig.hear(List.filled(640, 0));
        await tester.pump(const Duration(seconds: 1));
      }
    }

    // Nothing to say is not a loudspeaker that stopped.
    await pass(20);
    rig.audio.play(Int16List(24000 * 12));
    // It starts late: counted from what was given, not from the quiet before.
    await tester.pump(const Duration(seconds: 1));
    expect(rig.lost, isEmpty);
    expect(rig.player.log, isNot(contains('revive')));
    await pass(4, heard: 1000);
    expect(rig.player.log, isNot(contains('revive')));
    await pass(4);
    expect(rig.player.log, contains('revive'));
    expect(rig.lost, isEmpty);
    await pass(5, heard: 1000);
    expect(rig.lost, isEmpty, reason: 'it goes on');
    await pass(6);
    expect(rig.lost, hasLength(1));
    rig.audio.close();
  });

  test('guard: a position a sample short is the end; one that goes back stays', () async {
    final rig = Rig(cancelsEcho: false);
    await rig.open();
    for (final n in [1001, 2003, 777]) {
      rig.audio.play(Int16List(n));
    }
    rig.player.heard = msOf(3000);
    expect(rig.audio.playedMs(), closeTo(125, 0.01));
    rig.player.heard = 0;
    expect(rig.audio.playedMs(), closeTo(125, 0.01));
    rig.player.heard = msOf(3780);
    expect(rig.audio.playedMs(), msOf(3781));
    rig
      ..now = 400
      ..hear(List.filled(640, 900));
    expect(rig.heard.last.first, 900);
    rig.audio.close();
  });

  group('record', () {
    test('the echo is cancelled, a call pauses it, a new device is followed', () async {
      final recorder = FakeRecorder();
      final microphone = RecordMicrophone(
        platform: TargetPlatform.android,
        recorder: () => recorder,
        headphones: () async => false,
      );
      await microphone.prepare();
      await microphone.start();
      final config = recorder.config!;
      expect(config.encoder, AudioEncoder.pcm16bits);
      expect((config.sampleRate, config.numChannels), (16000, 1));
      expect(config.echoCancel, isTrue);
      expect(config.audioInterruption, AudioInterruptionMode.pauseResume);
      expect(config.audioRouteChange, AudioRouteChangeMode.follow);
      expect(config.androidConfig.audioSource, AndroidAudioSource.voiceCommunication);
      expect(config.androidConfig.audioManagerMode, AudioManagerMode.modeInCommunication);
      expect(config.androidConfig.speakerphone, isTrue);
      expect(microphone.cancelsEcho, isTrue);
    });

    test('guard: Android: the sound stays in headphones', () async {
      final recorder = FakeRecorder();
      final microphone = RecordMicrophone(
        platform: TargetPlatform.android,
        recorder: () => recorder,
        headphones: () async => true,
      );
      await microphone.prepare();
      await microphone.start();
      expect(recorder.config!.androidConfig.speakerphone, isFalse);
    });

    test('guard: closed while headphones are looked for: it is never started', () async {
      final recorder = FakeRecorder();
      final looking = Completer<bool>();
      final microphone = RecordMicrophone(
        platform: TargetPlatform.android,
        recorder: () => recorder,
        headphones: () => looking.future,
      );
      await microphone.prepare();
      final starting = microphone.start();
      microphone.close();
      looking.complete(false);
      await expectLater(starting, throwsStateError);
      expect(recorder.config, isNull);
    });

    test('iOS: the loudspeaker, not the earpiece', () {
      expect(
        liveRecordConfig(speakerphone: false).iosConfig.categoryOptions,
        contains(IosAudioCategoryOption.defaultToSpeaker),
      );
    });

    test('guard: Windows cancels no echo, and says so', () {
      expect(
        RecordMicrophone(platform: TargetPlatform.windows, recorder: FakeRecorder.new).cancelsEcho,
        isFalse,
      );
    });

    test(
      'guard: no recorder before it is asked; refused, or closed meanwhile: none starts',
      () async {
        var made = 0;
        final refused = FakeRecorder()..allowed = false;
        final microphone = RecordMicrophone(
          platform: TargetPlatform.iOS,
          recorder: () {
            made++;
            return refused;
          },
        );
        expect(made, 0);
        await expectLater(
          microphone.prepare(),
          throwsA(isA<MicError>().having((e) => e.code, 'code', 'not-allowed')),
        );

        final asked = FakeRecorder()..asking = Completer();
        final closed = RecordMicrophone(platform: TargetPlatform.iOS, recorder: () => asked);
        final preparing = closed.prepare();
        closed.close();
        asked.asking!.complete(true);
        await preparing;
        await expectLater(closed.start(), throwsStateError);
        // Closed before it was asked: the person is not asked at all.
        final never = RecordMicrophone(recorder: () => fail('a recorder was made'))..close();
        await expectLater(never.prepare(), throwsStateError);
        expect(asked.config, isNull);
        expect(asked.disposed, 1);
      },
    );
  });

  group('PulseAudio', () {
    test('both streams ask for the canceller; it is there with both modules only', () async {
      for (final (modules, cancels) in [
        ('6\tmodule-filter-heuristics\t\t\n7\tmodule-filter-apply\t\t\n', true),
        ('7\tmodule-filter-apply\t\t\n', false),
        ('6\tmodule-filter-heuristics\t\t\n', false),
        ('1\tlibpipewire-module-rt\t\t\n', false),
        ('2\tmodule-null-sink\t\t\n', false),
        (null, false),
      ]) {
        final started = <FakeProcess>[];
        final microphone = PulseMicrophone(
          launch: (e, a) async => (started..add(FakeProcess(e, a))).last,
          run: (_, _) async => modules,
        );
        await microphone.start();
        expect(microphone.cancelsEcho, cancels);
        expect(started.single.executable, 'parecord');
        expect(started.single.arguments, contains('--property=filter.want=echo-cancel'));
        microphone.close();
        expect(started.single.signals, [ProcessSignal.sigkill]);
      }
    });

    test('guard: closed while parecord starts: it is killed', () async {
      final process = FakeProcess('parecord', const []);
      final launching = Completer<Process>();
      final microphone = PulseMicrophone(
        launch: (_, _) => launching.future,
        run: (_, _) async => null,
      );
      final starting = microphone.start();
      await settled();
      microphone.close();
      launching.complete(process);
      await expectLater(starting, throwsStateError);
      expect(process.signals, [ProcessSignal.sigkill]);
    });

    test('no PulseAudio: said so', () async {
      final microphone = PulseMicrophone(
        launch: (e, a) => throw ProcessException(e, a, 'No such file'),
        run: (_, _) async => null,
      );
      await expectLater(microphone.start(), throwsA(isA<MicError>()));
    });

    test('guard: silence kills pacat at once; what is given next goes to a new one', () async {
      final started = <FakeProcess>[];
      var now = 0.0;
      final player = PulsePlayer(
        start: (e, a) async => (started..add(FakeProcess(e, a))).last,
        now: () => now,
      );
      await player.open();
      expect(started.single.arguments, contains('--property=filter.want=echo-cancel'));
      player.silence();
      expect(started.single.signals, isEmpty, reason: 'nothing sounded');
      player.play(Int16List.fromList([1, 2]));
      player.play(Int16List(2400));
      now = 100;
      expect(player.playedMs(), greaterThan(0));
      player.silence();
      expect(started.first.signals, [ProcessSignal.sigkill]);
      expect(player.playedMs(), 0);
      // Before the new one is there.
      player.play(Int16List.fromList([3]));
      await settled();
      expect(started, hasLength(2));
      expect(started[1].written, [3, 0]);
      player.close();
      expect(started[1].signals, [ProcessSignal.sigkill]);
    });

    test('guard: closed while pacat starts: it is killed', () async {
      final process = FakeProcess('pacat', const []);
      final launching = Completer<Process>();
      final player = PulsePlayer(start: (_, _) => launching.future);
      final opening = player.open();
      player.close();
      launching.complete(process);
      await opening;
      expect(process.signals, [ProcessSignal.sigkill]);
    });

    test('guard: closed while pactl runs: parecord is not started', () async {
      final asking = Completer<String?>();
      final microphone = PulseMicrophone(
        launch: (_, _) => fail('started'),
        run: (_, _) => asking.future,
      );
      final starting = microphone.start();
      microphone.close();
      asking.complete(null);
      await expectLater(starting, throwsStateError);
    });

    test('guard: a program that hangs is killed after two seconds', () async {
      final clock = Stopwatch()..start();
      expect(await runProgram('sleep', ['30']), isNull);
      expect(clock.elapsedMilliseconds, inInclusiveRange(1500, 10000));
      expect(await runProgram('echo', ['yes']), 'yes\n');
      expect(await runProgram('false', const []), isNull);
      expect(await runProgram('no-such-program-here', const []), isNull);
    }, skip: Platform.isLinux ? false : 'Linux only');

    test('guard: cut twice before pacat is there: one stays, without the old sound', () async {
      final launched = <Completer<Process>>[];
      final player = PulsePlayer(start: (_, _) => (launched..add(Completer())).last.future);
      final opening = player.open();
      launched.single.complete(FakeProcess('pacat', const []));
      await opening;
      player
        ..play(Int16List.fromList([1]))
        ..silence()
        ..play(Int16List.fromList([2]))
        ..silence()
        ..play(Int16List.fromList([3]));
      final (late, kept) = (FakeProcess('pacat', const []), FakeProcess('pacat', const []));
      launched[2].complete(kept);
      await settled();
      launched[1].complete(late);
      await settled();
      expect(late.signals, [ProcessSignal.sigkill]);
      expect(late.written, isEmpty);
      expect(kept.signals, isEmpty);
      expect(kept.written, [3, 0]);
      player.close();
    });

    test('guard: pacat that ends in the middle of an answer: no more counts as heard', () async {
      final process = FakeProcess('pacat', const []);
      var first = true;
      var now = 0.0;
      final player = PulsePlayer(
        start: (e, a) async => first ? process : FakeProcess(e, a),
        now: () => now,
      );
      await player.open();
      player.play(Int16List(24000 * 10));
      now = 1080;
      process.end(1);
      await settled();
      now = 9000;
      expect(player.playedMs(), 1000);
      first = false;
      player.silence();
      expect(player.playedMs(), 0);
    });

    test('pacat that ends by itself: the next piece fails', () async {
      final process = FakeProcess('pacat', const []);
      final player = PulsePlayer(start: (_, _) async => process);
      await player.open();
      process.end(1);
      await settled();
      expect(() => player.play(Int16List(10)), throwsStateError);
    });
  });

  test('the clock: pieces one after another, a pause between them is not heard', () {
    var now = 0.0;
    final clock = SoundClock(() => now, leadMs: 50)
      ..add(100)
      ..add(100);
    expect(clock.playedMs(), 0);
    now = 100;
    expect(clock.playedMs(), 50);
    now = 1000;
    expect(clock.playedMs(), 200);
    clock.add(100);
    now = 1100;
    expect(clock.playedMs(), 250);
    clock.reset();
    expect(clock.playedMs(), 0);
  });

  testWidgets('a streamed voice starts a moment later, more so each time it runs out', (
    tester,
  ) async {
    var now = 1000.0;
    final inner = FakePlayer();
    final player = LeadPlayer(inner, now: () => now);
    List<String> played() => [...inner.log.where((l) => l.startsWith('play '))];
    Future<void> after(int ms) async {
      now += ms;
      await tester.pump(Duration(milliseconds: ms));
    }

    // 100 ms of sound.
    final piece = Int16List(2400);
    player.play(piece);
    expect(played(), isEmpty, reason: 'held for the lead');
    await after(199);
    expect(played(), isEmpty);
    await after(1);
    expect(played(), hasLength(1));
    // While sound is left, the next one goes straight on.
    player.play(piece);
    expect(played(), hasLength(2));
    // Ran out in the middle of an answer: 0.3 s now, and pieces that come meanwhile wait with it,
    // in their order.
    await after(500);
    player.play(piece);
    player.play(Int16List(1));
    await after(299);
    expect(played(), hasLength(2));
    await after(1);
    expect(played(), ['play 2400', 'play 2400', 'play 2400', 'play 1']);
    // 0.4 s at most.
    await after(500);
    player.play(piece);
    await after(399);
    expect(played(), hasLength(4));
    await after(1);
    expect(played(), hasLength(5));
    await after(500);
    player.play(piece);
    await after(399);
    expect(played(), hasLength(5));
    await after(1);
    expect(played(), hasLength(6));
    // A long pause begins something new: the short lead again.
    await after(5000);
    player.play(piece);
    await after(200);
    expect(played(), hasLength(7));
    // Silenced, what is held goes, and the next one begins anew.
    await after(500);
    player.play(piece);
    player.silence();
    await after(1000);
    expect(played(), hasLength(7));
    player.play(piece);
    await after(200);
    expect(played(), hasLength(8));
    // Closed, nothing more comes.
    await after(500);
    player.play(piece);
    player.close();
    await after(1000);
    expect(played(), hasLength(8));
  });

  testWidgets('a provider’s voice cut short turns its volume down, then stops', (tester) async {
    final inner = VolumePlayer();
    final player = AudioPlayersSpeech(player: inner);
    await player.play(SpeechAudio(Uint8List(4), 'audio/wav'), onEnded: () {}, onError: (_) {});
    var over = false;
    unawaited(player.fadeOut(150)!.then((_) => over = true));
    await tester.pump(const Duration(milliseconds: 100));
    expect(over, isFalse);
    expect(inner.stopped, 0);
    await tester.pump(const Duration(milliseconds: 60));
    expect(over, isTrue);
    expect(inner.stopped, 1);
    expect(inner.volumes.length, greaterThan(5));
    for (var i = 1; i < inner.volumes.length; i++) {
      expect(inner.volumes[i], lessThan(inner.volumes[i - 1]));
    }
    expect(inner.volumes.last, lessThan(0.2));
    expect(player.fadeOut(150), isNull, reason: 'stopped');
  });

  testWidgets('a provider’s voice turned down, and a fade goes on from there', (tester) async {
    final inner = VolumePlayer();
    final player = AudioPlayersSpeech(player: inner);
    await player.play(SpeechAudio(Uint8List(4), 'audio/wav'), onEnded: () {}, onError: (_) {});
    player.setVolume(0.25);
    expect(inner.volumes, [0.25]);
    unawaited(player.fadeOut(150));
    await tester.pump(const Duration(milliseconds: 200));
    expect(inner.volumes.skip(1), everyElement(lessThan(0.25)));
    player.setVolume(1);
    expect(inner.volumes.last, lessThan(0.25), reason: 'stopped: nothing to turn up');
  });

  testWidgets('a provider’s voice says where it is, and whether it can be turned down', (
    tester,
  ) async {
    final inner = VolumePlayer();
    final player = AudioPlayersSpeech(player: inner);
    expect(player.position, isNull);
    await player.play(SpeechAudio(Uint8List(4), 'audio/wav'), onEnded: () {}, onError: (_) {});
    expect(inner.positionsAskedEarly, isFalse, reason: 'asked for once it plays');
    expect(player.position, isNull, reason: 'the platform has not told yet');
    inner.positions.add(const Duration(milliseconds: 120));
    await tester.pump();
    expect(player.position, const Duration(milliseconds: 120));
    unawaited(player.stop());
    await tester.pump();
    expect(player.position, isNull);

    expect(player.volumeSettable, isTrue);
    for (final platform in TargetPlatform.values) {
      expect(
        readingVolumeSettable(web: true, platform: platform),
        platform != TargetPlatform.iOS,
        reason: '$platform',
      );
      expect(readingVolumeSettable(web: false, platform: platform), isTrue, reason: '$platform');
    }
  });

  group('WAV', () {
    test('as it is at the same rate, resampled from another, mono from stereo', () async {
      final pcm = Int16List.fromList([for (var i = 0; i < 480; i++) i * 10]);
      final bytes = Uint8List.sublistView(pcm);
      expect(pcmOfWav(pcmToWav(bytes), rate: 24000), pcm);
      final doubled = pcmOfWav(pcmToWav(bytes, sampleRate: 12000), rate: 24000);
      expect(doubled, hasLength(960));
      expect(doubled.take(5), [0, 5, 10, 15, 20]);
      expect(pcmOfWav(pcmToWav(bytes, channels: 2), rate: 24000).take(2), [5, 25]);
      final rig = Rig();
      expect(await rig.audio.decode(SpeechAudio(pcmToWav(bytes), 'audio/wav')), pcm);
    });

    test('anything else is refused', () {
      final good = pcmToWav(Uint8List(8));
      for (final bad in [
        Uint8List(0),
        Uint8List.fromList('ID3 an mp3 file of some kind'.codeUnits),
        Uint8List.fromList(good)..[34] = 8,
        Uint8List.fromList(good)..[22] = 0,
        Uint8List.sublistView(good, 0, 36),
      ]) {
        expect(() => pcmOfWav(bad, rate: 24000), throwsFormatException);
      }
    });
  });

  test('the worklet is the web package’s', () {
    final source = File(
      '../../packages/agent-web-ui/src/voice/gemini-live-audio.ts',
    ).readAsStringSync();
    final worklet = RegExp(
      r'GEMINI_LIVE_CAPTURE_WORKLET = `(.*?)`',
      dotAll: true,
    ).firstMatch(source)![1]!;
    expect(
      captureWorklet,
      worklet
          .replaceAll(r'${GEMINI_LIVE_INPUT_RATE}', '16000')
          .replaceAll(r'${(GEMINI_LIVE_INPUT_RATE * 40) / 1000}', '640'),
    );
  });
}
