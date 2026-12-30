// The loudspeaker of a voice conversation for real: the system's own player for raw samples, bound
// by dart:ffi (flutter-platforms.yml: macOS, Windows, and an Android emulator). No microphone: a
// runner has none that may be asked for.
//
// A Mac or Windows runner may have no sound device: then `open` or `play` must fail with the
// player's own error, and nothing else may happen.

import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_app/engines/live_audio/headphones.dart';
import 'package:dudko_agent_app/engines/live_audio/live_audio_native.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

/// Quiet, 24 kHz.
Int16List _tone(int ms) => Int16List.fromList([
  for (var i = 0; i < 24 * ms; i++) (300 * math.sin(i * 2 * math.pi * 440 / 24000)).round(),
]);

Future<void> _pass(int ms) => Future<void>.delayed(Duration(milliseconds: ms));

/// Waits for [done], looking often: a system takes its time to start a sound, an emulator much of
/// it. False when it never came.
Future<bool> _until(bool Function() done, [int ms = 10000]) async {
  final clock = Stopwatch()..start();
  while (!done()) {
    if (clock.elapsedMilliseconds > ms) return false;
    await _pass(20);
  }
  return true;
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('Android tells whether headphones are there', (tester) async {
    expect(await headphonesChannel.invokeMethod<bool>('headphones'), isFalse);
  }, skip: defaultTargetPlatform != TargetPlatform.android);

  testWidgets('it plays, tells what was heard, is silent at once and plays again', (tester) async {
    await tester.runAsync(() async {
      final player = platformPcmPlayer();
      // Where it is, line by line: a call into the system that does not return says nothing else.
      void at(String step) => debugPrint('LIVE AUDIO: $step');
      try {
        at('open');
        await player.open();
        at('play');
        player.play(_tone(100));
      } on StateError catch (err) {
        // An emulator always has a loudspeaker.
        if (defaultTargetPlatform == TargetPlatform.android) rethrow;
        debugPrint('LIVE AUDIO: no sound device here: ${err.message}');
        player.close();
        return;
      }
      for (var i = 0; i < 9; i++) {
        player.play(_tone(100));
      }
      at('given');
      final start = Stopwatch()..start();
      final started = await _until(() => player.playedMs() > 50);
      final first = player.playedMs();
      debugPrint('LIVE AUDIO: after ${start.elapsedMilliseconds} ms: $first ms heard');
      expect(started, isTrue, reason: 'nothing was played');
      // It is heard as it goes, not all at once.
      expect(first, lessThan(700));
      await _until(() => player.playedMs() >= 999);
      await _pass(200);
      final all = player.playedMs();
      debugPrint('LIVE AUDIO: at the end: $all ms heard');
      expect(all, closeTo(1000, 1));

      player.play(_tone(3000));
      await _pass(300);
      at('silence');
      final clock = Stopwatch()..start();
      player.silence();
      debugPrint('LIVE AUDIO: silence took ${clock.elapsedMilliseconds} ms');
      expect(clock.elapsedMilliseconds, lessThan(200));
      expect(player.playedMs(), lessThan(1));

      // The next answers, the first of them shorter than any buffer.
      for (final ms in [40, 300]) {
        at('play $ms ms');
        player.play(_tone(ms));
        await _until(() => player.playedMs() >= ms - 1);
        await _pass(200);
        debugPrint('LIVE AUDIO: of $ms ms: ${player.playedMs()} ms heard');
        expect(player.playedMs(), closeTo(ms, 1));
        player.silence();
      }

      // Given while it still sounds, and closed: nothing crashes afterwards.
      at('close while it sounds');
      player
        ..play(_tone(2000))
        ..close()
        ..close();
      expect(player.playedMs(), 0);
      await _pass(500);
      at('done');
    });
  });
}
