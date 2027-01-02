// The check of a reading's echo on a phone's loudspeaker (`voice_chat/speaker_check.dart`), the
// player the readings go through (`speaker_player.dart`) and what the microphone hands on
// meanwhile. All on made sounds: what a real phone's canceller leaves is not known here.

import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show pcmToWav;
import 'package:dudko_agent_app/engines/live_audio/pcm_player.dart';
import 'package:dudko_agent_app/voice_chat/microphone.dart';
import 'package:dudko_agent_app/voice_chat/speaker_check.dart';
import 'package:dudko_agent_app/voice_chat/speaker_player.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/echo_sound.dart';
import 'voice_chat_test.dart' show FakeLiveAudio, PausableFakeAudio;

/// A conversation's check over [sound]: a second of the room, then the reading, the microphone
/// hearing it [gain] times as loud, [other] besides.
class _Run {
  _Run({Int16List? sound, this.seed = 1}) : sound = sound ?? speechLike(12000, seed: seed) {
    check.capable = true;
    for (var at = 40.0; at <= 1000; at += 40) {
      check.heard(heardAt(at));
    }
    check.addListener(() => told++);
    check.playing(this.sound, () => at);
  }

  final int seed;
  final Int16List sound;
  final check = SpeakerCheck();
  double at = 0;
  var told = 0;

  void go(double ms, {double gain = 0, Int16List? other, int delayMs = 120}) {
    for (final to = at + ms; at < to;) {
      at += 40;
      check.heard(heardAt(at, sound: sound, gain: gain, delayMs: delayMs, other: other));
    }
  }
}

class _Pcm implements PcmPlayer, FadingPcmPlayer {
  final given = <int>[];
  var opened = 0;
  var closed = 0;
  var silenced = 0;
  var faded = 0;
  var revived = 0;

  /// Heard since the last silence, moved by the test.
  double heard = 0;
  @override
  Future<void> open() async => opened++;
  @override
  void play(Int16List pcm) => given.add(pcm.length);
  @override
  double playedMs() => heard;
  @override
  void revive() => revived++;
  @override
  void silence() {
    silenced++;
    heard = 0;
  }

  @override
  void close() => closed++;
  @override
  bool fadeOut(double ms) {
    faded++;
    return true;
  }
}

class _Old extends SpeechAudioPlayer {
  final played = <String>[];
  var stopped = 0;
  var paused = 0;
  @override
  Future<void> play(
    SpeechAudio audio, {
    required void Function() onEnded,
    required void Function(Object error) onError,
  }) async => played.add(audio.mediaType);
  @override
  void pause() => paused++;
  @override
  Future<void> resume() async {}
  @override
  Future<void> stop() async => stopped++;
}

/// A second of WAV.
SpeechAudio _wav() =>
    SpeechAudio(pcmToWav(Uint8List.view(speechLike(1000).buffer), sampleRate: 24000), 'audio/wav');

SpeechAudio _mp3() => SpeechAudio(Uint8List.fromList([0x49, 0x44, 0x33, 4, 0, 0]), 'audio/mpeg');

({SpeakerPlayer player, _Pcm pcm, _Old old, SpeakerCheck check}) _player() {
  final check = SpeakerCheck()
    ..capable = true
    ..listening = true;
  final pcm = _Pcm();
  final old = _Old();
  return (
    player: SpeakerPlayer(check: check, output: () => pcm, fallback: () => old),
    pcm: pcm,
    old: old,
    check: check,
  );
}

void main() {
  group('the check', () {
    for (final seed in [1, 2, 3, 4, 5]) {
      test('a reading that comes through is found out, and stays so (sound $seed)', () {
        final run = _Run(seed: seed);
        expect(run.check.blocked, isFalse, reason: 'not known yet');
        expect(run.check.passes, isFalse, reason: 'and not handed on meanwhile');
        run.go(1500, gain: 0.3);
        expect(run.check.verdict, SpeakerVerdict.checking);
        run.go(4500, gain: 0.3);
        expect(run.check.verdict, SpeakerVerdict.leaks);
        expect((run.check.blocked, run.check.passes), (true, false));
        expect(run.told, 1);
        final found = run.check.measure();
        expect(found.playingDb!, greaterThan(found.quietDb! + 12));
        run.go(5000);
        expect(run.check.verdict, SpeakerVerdict.leaks, reason: 'not taken back');
      });

      test('a reading taken out of the microphone is let through (sound $seed)', () {
        final run = _Run(seed: seed);
        run.go(5000);
        expect(run.check.verdict, SpeakerVerdict.clear);
        expect((run.check.blocked, run.check.passes), (false, true));
        expect(run.check.measure().speech, lessThan(0.05));
      });

      test('somebody talking over a cancelled reading is not its echo (sound $seed)', () {
        final run = _Run(seed: seed);
        final other = speechLike(12000, rate: 16000, seed: seed + 100, peak: 0.3);
        run.go(5000, other: other);
        expect(run.check.verdict, SpeakerVerdict.checking, reason: 'heard, but not the reading');
        expect((run.check.blocked, run.check.passes), (false, false));
        run.go(6000);
        expect(run.check.verdict, SpeakerVerdict.clear, reason: 'they stopped');
      });
    }

    test('what is left of it far below speech is nothing', () {
      final run = _Run()..go(5000, gain: 0.001);
      expect(run.check.verdict, SpeakerVerdict.clear);
    });

    test('a late echo is found at its delay', () {
      final run = _Run()..go(6000, gain: 0.3, delayMs: 360);
      expect(run.check.verdict, SpeakerVerdict.leaks);
      expect(run.check.measure().lagMs, closeTo(360, 40));
    });

    test('an echo that comes after it was clear is found too', () {
      final run = _Run()..go(5000);
      expect(run.check.verdict, SpeakerVerdict.clear);
      run.go(6500, gain: 0.5);
      expect(run.check.verdict, SpeakerVerdict.leaks);
    });

    test('the device\'s voice is not handed on; samples again are', () {
      final run = _Run()..go(5000);
      run.check.elsewhere();
      expect((run.check.passes, run.check.blocked), (false, false));
      run.check.playing(run.sound, () => run.at);
      expect(run.check.passes, isTrue);
    });

    test('headphones block nothing; a voice without samples, or not WAV, all of it', () {
      final check = SpeakerCheck();
      expect(check.blocked, isTrue, reason: 'no samples');
      check.apart = true;
      expect(check.blocked, isFalse);
      check
        ..apart = false
        ..capable = true;
      expect(check.blocked, isFalse);
      check.unplayable();
      expect((check.blocked, check.passes), (true, false));
    });
  });

  group('the microphone over a reading', () {
    test('is silence until the reading is known to stay out, then what it heard', () async {
      final check = SpeakerCheck()..capable = true;
      final audio = PausableFakeAudio();
      var speaking = false;
      var now = 0;
      final mic = ChainMicrophone(
        audio: () => audio,
        agentSpeaks: () => speaking,
        echoStaysOut: () async => false,
        now: () => now,
        speaker: check,
      );
      addTearDown(mic.stop);
      final frames = <VoiceFrame>[];
      await mic.start(frames.add, (_) {});
      expect(check.listening, isTrue);
      final sound = speechLike(12000);
      var at = 0.0;
      bool hears(Int16List pcm) {
        frames.clear();
        audio.push(pcm);
        now += 40;
        return frames.any((f) => (f.level ?? 0) > 0.3);
      }

      for (var i = 0; i < 25; i++) {
        hears(heardAt((i + 1) * 40));
      }
      speaking = true;
      check.playing(sound, () => at);
      // What the person says over it is not handed on while nobody knows.
      final loud = speechLike(12000, rate: 16000, seed: 7, peak: 0.6);
      var handed = 0;
      while (at < 1000) {
        at += 40;
        if (hears(heardAt(at, other: loud))) handed++;
      }
      expect(handed, 0);
      while (at < 6000) {
        at += 40;
        hears(heardAt(at));
      }
      expect(check.verdict, SpeakerVerdict.clear);
      while (at < 7000) {
        at += 40;
        if (hears(heardAt(at, other: loud))) handed++;
      }
      expect(handed, greaterThan(5), reason: 'now the person is heard over it');
      mic.pause();
      expect(check.listening, isFalse);
      await mic.resume();
      expect(check.listening, isTrue);
      mic.stop();
      expect(check.listening, isFalse);
    });

    test('headphones hand on all of it, and the check is told', () async {
      final check = SpeakerCheck();
      final audio = FakeLiveAudio();
      final mic = ChainMicrophone(
        audio: () => audio,
        agentSpeaks: () => true,
        echoStaysOut: () async => true,
        speaker: check,
      );
      addTearDown(mic.stop);
      num loudest = 0;
      await mic.start((f) => loudest = math.max(loudest, f.level ?? 0), (_) {});
      await Future<void>.delayed(Duration.zero);
      expect(check.apart, isTrue);
      audio.say(200, loud: true);
      expect(loudest, greaterThan(0.5));
    });
  });

  group('the player', () {
    testWidgets('a WAV goes to the samples\' loudspeaker, and ends when it was heard', (
      tester,
    ) async {
      final (:player, :pcm, :old, :check) = _player();
      var ended = 0;
      await player.play(_wav(), onEnded: () => ended++, onError: (_) => fail('no error'));
      expect((pcm.opened, old.played.length), (1, 0));
      expect(pcm.given, [24000]);
      pcm.heard = 500;
      await tester.pump(const Duration(milliseconds: 40));
      expect(player.position, const Duration(milliseconds: 500));
      expect(player.part, closeTo(0.5, 0.01));
      expect(ended, 0);
      pcm.heard = 1000;
      await tester.pump(const Duration(milliseconds: 40));
      expect(ended, 1);
      // The next piece: the same loudspeaker, counted on from here.
      await player.play(_wav(), onEnded: () => ended++, onError: (_) => fail('no error'));
      expect((pcm.opened, player.position), (1, Duration.zero));
      pcm.heard = 1500;
      await tester.pump(const Duration(milliseconds: 40));
      expect(player.position, const Duration(milliseconds: 500));
      await player.stop();
      expect((pcm.closed, old.played.length), (1, 0));
    });

    testWidgets('paused, it goes on from where it was; faded, it is stopped', (tester) async {
      final (:player, :pcm, old: _, check: _) = _player();
      await player.play(_wav(), onEnded: () {}, onError: (_) {});
      pcm.heard = 250;
      player.pause();
      expect(pcm.silenced, 1);
      await player.resume();
      expect(pcm.given, [24000, 24000 - 6000]);
      expect(player.position, const Duration(milliseconds: 250));
      final faded = player.fadeOut(150);
      expect(faded, isNotNull);
      expect(pcm.faded, 1);
      await tester.pump(const Duration(milliseconds: 150));
      await faded;
      expect(pcm.closed, 1);
    });

    testWidgets('a loudspeaker that stands still is asked to go on, then given up', (tester) async {
      final (:player, :pcm, old: _, check: _) = _player();
      Object? failed;
      await player.play(_wav(), onEnded: () {}, onError: (e) => failed = e);
      await tester.pump(const Duration(milliseconds: 1100));
      expect((pcm.revived, failed), (1, null));
      await tester.pump(const Duration(milliseconds: 4100));
      expect(failed, isA<StateError>());
      await player.stop();
    });

    testWidgets('not WAV goes to the player of before, and the voice counts as unplayable', (
      tester,
    ) async {
      final (:player, :pcm, :old, :check) = _player();
      await player.play(_mp3(), onEnded: () {}, onError: (_) {});
      expect((pcm.opened, check.blocked), (0, true));
      expect(old.played, ['audio/mpeg']);
      player.pause();
      expect(old.paused, 1);
      await player.stop();
      expect(old.stopped, 1);
    });

    testWidgets('so does a WAV with the microphone closed, or one heard to come through', (
      tester,
    ) async {
      final closed = _player();
      closed.check.listening = false;
      await closed.player.play(_wav(), onEnded: () {}, onError: (_) {});
      expect((closed.pcm.opened, closed.check.blocked), (0, false));
      expect(closed.old.played, ['audio/wav']);

      final run = _Run()..go(6000, gain: 0.3);
      run.check.listening = true;
      final pcm = _Pcm();
      final old = _Old();
      final player = SpeakerPlayer(check: run.check, output: () => pcm, fallback: () => old);
      await player.play(_wav(), onEnded: () {}, onError: (_) {});
      expect(pcm.opened, 0);
      expect(old.played, ['audio/wav']);
    });
  });
}
