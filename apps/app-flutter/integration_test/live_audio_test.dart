// The loudspeaker of a voice conversation for real: the system's own player for raw samples, bound
// by dart:ffi (flutter-platforms.yml: macOS and Windows). No microphone: a runner has none that
// may be asked for.
//
// A runner may have no sound device: then `open` or `play` must fail with the player's own error,
// and nothing else may happen.

import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_app/engines/live_audio/live_audio_native.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

/// Quiet, 24 kHz.
Int16List _tone(int ms) => Int16List.fromList([
  for (var i = 0; i < 24 * ms; i++) (300 * math.sin(i * 2 * math.pi * 440 / 24000)).round(),
]);

Future<void> _pass(int ms) => Future<void>.delayed(Duration(milliseconds: ms));

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('it plays, tells what was heard, is silent at once and plays again', (tester) async {
    await tester.runAsync(() async {
      final player = platformPcmPlayer();
      try {
        await player.open();
        player.play(_tone(100));
      } on StateError catch (err) {
        debugPrint('LIVE AUDIO: no sound device here: ${err.message}');
        player.close();
        return;
      }
      for (var i = 0; i < 9; i++) {
        player.play(_tone(100));
      }
      await _pass(500);
      final half = player.playedMs();
      debugPrint('LIVE AUDIO: after 500 ms: $half ms heard');
      expect(half, inExclusiveRange(50, 700));
      await _pass(1500);
      final all = player.playedMs();
      debugPrint('LIVE AUDIO: at the end: $all ms heard');
      expect(all, closeTo(1000, 20));

      player.play(_tone(3000));
      await _pass(300);
      final clock = Stopwatch()..start();
      player.silence();
      debugPrint('LIVE AUDIO: silence took ${clock.elapsedMilliseconds} ms');
      expect(clock.elapsedMilliseconds, lessThan(200));
      expect(player.playedMs(), lessThan(1));

      player.play(_tone(300));
      await _pass(1000);
      expect(player.playedMs(), closeTo(300, 20));

      // Given while it still sounds, and closed: nothing crashes afterwards.
      player
        ..play(_tone(2000))
        ..close()
        ..close();
      expect(player.playedMs(), 0);
      await _pass(500);
    });
  });
}
