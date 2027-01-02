// Synthetic signals for the echo gate, the same ones as in agent-web-ui's `tests/helpers/echo.ts`:
// a seeded generator, so that every run hears the same.
import 'dart:math' as math;
import 'dart:typed_data';

const echoRate = 8000;

/// mulberry32: 0 to 1, the same numbers for the same seed.
double Function() seeded(int seed) {
  var state = seed;
  return () {
    state = (state + 0x6d2b79f5) & 0xffffffff;
    var t = state;
    t = ((t ^ (t >> 15)) * (t | 1)) & 0xffffffff;
    t = (t ^ (t + (((t ^ (t >> 7)) * (t | 61)) & 0xffffffff))) & 0xffffffff;
    return (t ^ (t >> 14)) / 4294967296;
  };
}

double _amplitude(num db) => math.pow(10, db / 20).toDouble();

Float64List silence(num seconds) => Float64List((seconds * echoRate).round());

/// Something like speech at [db] dBFS: syllables of a voiced tone (a few of noise), each with two
/// formants of its own, and a pause now and then. [pauses]: stretches in seconds left silent.
Float64List speech(num seconds, int seed, num db, [List<(num, num)> pauses = const []]) {
  final rnd = seeded(seed);
  final out = silence(seconds);
  var at = 0;
  var since = 0;
  while (at < out.length) {
    final long = ((0.09 + rnd() * 0.16) * echoRate).round();
    final pitch = 100 + rnd() * 120;
    final first = 350 + rnd() * 500;
    final second = 1000 + rnd() * 1500;
    final noisy = rnd() < 0.2;
    final loud = _amplitude(db + (rnd() - 0.5) * 8);
    final wave = Float64List(long);
    if (noisy) {
      var last = 0.0;
      for (var i = 0; i < long; i++) {
        final white = rnd() * 2 - 1;
        wave[i] = white - last;
        last = white;
      }
    } else {
      for (var f = pitch; f < 3600; f += pitch) {
        final one = (f - first) / 180, two = (f - second) / 300;
        final gain = math.exp(-(one * one)) + 0.5 * math.exp(-(two * two)) + 0.03;
        final phase = rnd() * 6.283;
        final step = 2 * math.pi * f / echoRate;
        for (var i = 0; i < long; i++) {
          wave[i] += gain * math.sin(step * i + phase);
        }
      }
    }
    var squares = 0.0;
    for (final v in wave) {
      squares += v * v;
    }
    final mean = squares / long;
    final scale = loud / math.sqrt(mean == 0 ? 1 : mean);
    for (var i = 0; i < long && at + i < out.length; i++) {
      out[at + i] = wave[i] * scale * math.sin(math.pi * (i + 0.5) / long) * 1.3;
    }
    at += long + (rnd() * 0.06 * echoRate).round();
    since += long;
    if (since > (0.8 + rnd()) * echoRate) {
      at += ((0.2 + rnd() * 0.35) * echoRate).round();
      since = 0;
    }
  }
  for (final (from, to) in pauses) {
    out.fillRange((from * echoRate).round(), (to * echoRate).round(), 0);
  }
  return out;
}

/// White noise at [db] dBFS.
Float64List noise(num seconds, int seed, num db) {
  final rnd = seeded(seed);
  final most = _amplitude(db) * math.sqrt(3);
  final out = silence(seconds);
  for (var i = 0; i < out.length; i++) {
    out[i] = (rnd() * 2 - 1) * most;
  }
  return out;
}

/// The loudspeaker and the room: later, quieter, duller (a low-pass), with one reflection.
Float64List echoOf(Float64List ref, num Function(double seconds) delayMs, num gainDb) {
  final out = Float64List(ref.length);
  final gain = _amplitude(gainDb);
  final k = 1 - math.exp(-2 * math.pi * 2000 / echoRate);
  double at(int i) => i >= 0 && i < ref.length ? ref[i] : 0;
  var low = 0.0;
  for (var i = 0; i < out.length; i++) {
    final delay = (delayMs(i / echoRate) * echoRate / 1000).round();
    low += k * (at(i - delay) + 0.3 * at(i - delay - 240) - low);
    out[i] = gain * low;
  }
  return out;
}

Float64List mix(List<Float64List> parts) {
  final out = Float64List(parts.map((p) => p.length).reduce(math.max));
  for (final part in parts) {
    for (var i = 0; i < part.length; i++) {
      out[i] += part[i];
    }
  }
  return out;
}

/// [part] begun [seconds] into a silence of [total] seconds.
Float64List begunAt(num seconds, num total, Float64List part) {
  final out = silence(total);
  final at = (seconds * echoRate).round();
  for (var i = 0; i < part.length && at + i < out.length; i++) {
    out[at + i] = part[i];
  }
  return out;
}
