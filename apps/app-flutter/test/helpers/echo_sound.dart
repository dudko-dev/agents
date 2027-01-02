// Sounds for the echo checks: a reading like speech, and what a microphone hears of it.

import 'dart:math' as math;
import 'dart:typed_data';

/// [ms] of bursts of harmonics of uneven length with gaps between them, the same for a [seed].
Int16List speechLike(int ms, {int rate = 24000, int seed = 1, double peak = 0.5}) {
  final random = math.Random(seed);
  final out = Int16List(rate * ms ~/ 1000);
  var at = 0;
  while (at < out.length) {
    final on = rate * (120 + random.nextInt(220)) ~/ 1000;
    final off = rate * (40 + random.nextInt(200)) ~/ 1000;
    final pitch = 120 + random.nextInt(100);
    final loud = 0.4 + 0.6 * random.nextDouble();
    for (var i = 0; i < on && at < out.length; i++, at++) {
      final t = i / rate;
      final value =
          math.sin(2 * math.pi * pitch * t) +
          0.5 * math.sin(2 * math.pi * pitch * 3 * t) +
          0.3 * math.sin(2 * math.pi * pitch * 7 * t);
      out[at] = (value / 1.8 * math.sin(math.pi * i / on) * loud * peak * 32767).round();
    }
    at += off;
  }
  return out;
}

/// The 40 ms a microphone hears (16 kHz) that end [at] ms into [sound] (24 kHz): the sound
/// [delayMs] late and [gain] times as loud, [other] (16 kHz) besides, over a quiet room.
Int16List heardAt(
  double at, {
  Int16List? sound,
  double gain = 0,
  int delayMs = 120,
  Int16List? other,
}) {
  final random = math.Random(at.round());
  final out = Int16List(640);
  for (var i = 0; i < out.length; i++) {
    final t = at - 40 + i / 16;
    var value = (random.nextInt(41) - 20).toDouble();
    final played = ((t - delayMs) * 24).floor();
    if (sound != null && played >= 0 && played < sound.length) value += sound[played] * gain;
    final said = (t * 16).floor();
    if (other != null && said >= 0 && said < other.length) value += other[said];
    out[i] = value.round().clamp(-32768, 32767);
  }
  return out;
}
