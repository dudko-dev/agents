// The echo gate of `VoiceTurnsBargeIn.auto`: agent-web-ui's `tests/voice-echo-gate.test.ts`, case
// by case, and the TypeScript gate's own verdicts on the very same bands
// (test/generated/voice_echo_gate_cases.json, tool/gen_voice_turns_fixtures.mjs). The samples of a
// WAV file as the reference.
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/voice_echo.dart';

const _seeds = [1, 2, 3, 4, 5];

/// Every frame of a microphone that hears [mic] while [ref] plays from the first moment.
({List<EchoGateVerdict> verdicts, List<num?> lags, EchoGate gate}) _run(
  Float64List? ref,
  Float64List mic, {
  EchoGateOptions options = const EchoGateOptions(),
  bool? voiced,
}) {
  final gate = EchoGate(options);
  final refs = ref == null ? const <List<double>>[] : bandFrames(ref, echoRate);
  final verdicts = <EchoGateVerdict>[];
  final lags = <num?>[];
  final frames = bandFrames(mic, echoRate);
  for (var i = 0; i < frames.length; i++) {
    verdicts.add(
      gate.push(
        EchoGateFrame(
          ms: echoGateFrameMs,
          at: (i + 1) * echoGateFrameMs,
          mic: frames[i],
          ref: i < refs.length ? refs[i] : null,
          voiced: voiced,
        ),
      ),
    );
    lags.add(gate.lagMs);
  }
  return (verdicts: verdicts, lags: lags, gate: gate);
}

/// The first [seconds] of [sound].
Float64List _first(Float64List sound, num seconds) =>
    Float64List.sublistView(sound, 0, (seconds * echoRate).round());

/// [gate] given [mic] while [ref] plays; before the frames of [gaps], [gapMs] are missing.
List<EchoGateVerdict> _fed(
  EchoGate gate,
  Float64List ref,
  Float64List mic, {
  Set<int> gaps = const {},
  int gapMs = 0,
  int t0 = 0,
  void Function(int frame)? each,
}) {
  final refs = bandFrames(ref, echoRate);
  final frames = bandFrames(mic, echoRate);
  final verdicts = <EchoGateVerdict>[];
  var t = t0;
  for (var i = 0; i < frames.length; i++) {
    if (gaps.contains(i)) t += gapMs;
    t += echoGateFrameMs;
    verdicts.add(
      gate.push(
        EchoGateFrame(
          ms: echoGateFrameMs,
          at: t,
          mic: frames[i],
          ref: i < refs.length ? refs[i] : null,
        ),
      ),
    );
    each?.call(i);
  }
  return verdicts;
}

/// The gate as the engine drives it: from the first `voice` the reference is turned down to a
/// quarter, over 150 ms, and the gate is asked whether the microphone followed. [back]: what the
/// loudspeaker gives back of what is played.
({EchoGateProbe? probed, List<EchoGateVerdict> verdicts, int first}) _turnedDown(
  Float64List ref,
  Float64List Function(Float64List played) back,
  Float64List rest,
) {
  final first = _fed(EchoGate(), ref, mix([back(ref), rest])).indexOf(EchoGateVerdict.voice);
  expect(first, greaterThanOrEqualTo(0), reason: 'nothing was taken for a voice');
  final from = (first + 1) * echoGateFrameMs * (echoRate ~/ 1000);
  final played = Float64List.fromList([
    for (var i = 0; i < ref.length; i++)
      ref[i] * (i < from ? 1 : math.max(0.25, 1 - (0.75 * (i - from)) / (echoRate * 0.15))),
  ]);
  final gate = EchoGate();
  EchoGateProbe? probed;
  final verdicts = _fed(
    gate,
    played,
    mix([back(played), rest]),
    each: (i) {
      if (i == first) {
        gate.probe(150);
      } else if (i > first) {
        probed ??= gate.probed;
      }
    },
  );
  return (probed: probed, verdicts: verdicts, first: first);
}

/// Seconds of `voice` before [seconds].
double _voiceBefore(List<EchoGateVerdict> verdicts, num seconds) =>
    verdicts.take((seconds * 50).round()).where((v) => v == EchoGateVerdict.voice).length *
    echoGateFrameMs /
    1000;

/// How long after [seconds] the first `voice` came (seconds; infinity: none).
double _voiceAfter(List<EchoGateVerdict> verdicts, num seconds) {
  final from = (seconds * 50).round();
  final at = verdicts.indexOf(EchoGateVerdict.voice, from);
  return at < 0 ? double.infinity : (at + 1 - from) / 50;
}

Float64List _reading(int seed, [num seconds = 14, List<(num, num)> pauses = const []]) =>
    speech(seconds, seed, -18, pauses);
Float64List _room(int seed, [num seconds = 14, num db = -62]) => noise(seconds, 1000 + seed, db);

/// Bursts of noise as loud as speech.
Float64List _bursts(int seed, num long, num db) => mix([
  for (final at in [4, 5.5, 7, 8.5, 10])
    begunAt(at, 14, noise(long, seed * 10 + (at * 10).round(), db)),
]);

/// A WAV file of [samples], each in every channel.
Uint8List _wavBytes(
  List<double> samples, {
  int rate = 16000,
  int channels = 1,
  bool float = false,
  int? dataSize,
}) {
  final width = float ? 4 : 2;
  final length = samples.length * channels * width;
  final bytes = Uint8List(44 + length);
  final data = ByteData.sublistView(bytes);
  void name(int at, String value) => bytes.setRange(at, at + 4, value.codeUnits);
  name(0, 'RIFF');
  data.setUint32(4, 36 + length, Endian.little);
  name(8, 'WAVE');
  name(12, 'fmt ');
  data.setUint32(16, 16, Endian.little);
  data.setUint16(20, float ? 3 : 1, Endian.little);
  data.setUint16(22, channels, Endian.little);
  data.setUint32(24, rate, Endian.little);
  data.setUint32(28, rate * channels * width, Endian.little);
  data.setUint16(32, channels * width, Endian.little);
  data.setUint16(34, width * 8, Endian.little);
  name(36, 'data');
  data.setUint32(40, dataSize ?? length, Endian.little);
  for (var i = 0; i < samples.length; i++) {
    for (var c = 0; c < channels; c++) {
      final at = 44 + (i * channels + c) * width;
      float
          ? data.setFloat32(at, samples[i], Endian.little)
          : data.setInt16(at, (samples[i] * 0x8000).round(), Endian.little);
    }
  }
  return bytes;
}

void main() {
  group('the echo gate', () {
    test('echo alone, 40, 120 and 250 ms late, quieter, duller, in noise: never a voice', () {
      for (final seed in _seeds) {
        final ref = _reading(seed);
        for (final delay in [40, 120, 250]) {
          for (final gain in [0, -12, -25]) {
            final mic = mix([echoOf(ref, (_) => delay, gain), _room(seed)]);
            final (:verdicts, lags: _, gate: _) = _run(ref, mic);
            final what = 'seed $seed, $delay ms, $gain dB';
            expect(_voiceBefore(verdicts, 14), 0, reason: what);
            expect(verdicts, contains(EchoGateVerdict.echo), reason: what);
          }
        }
      }
    });

    test('it finds the delay', () {
      for (final seed in _seeds) {
        for (final delay in [40, 120, 250]) {
          final ref = _reading(seed);
          final gate = _run(ref, mix([echoOf(ref, (_) => delay, -10), _room(seed)])).gate;
          expect(gate.lagMs, closeTo(delay, 60), reason: '$seed, $delay');
        }
      }
    });

    test('the person over the echo is a voice in bounded time, the louder the sooner', () {
      for (final seed in _seeds) {
        final ref = _reading(seed);
        final echo = mix([echoOf(ref, (_) => 120, -12), _room(seed)]);
        // The echo is at -30 dBFS: the person 12, 18 and 24 dB above it.
        for (final (db, within) in [(-18, 2.5), (-12, 1.0), (-6, 0.8)]) {
          final person = begunAt(5, 14, speech(5, 100 + seed, db));
          final verdicts = _run(ref, mix([echo, person])).verdicts;
          expect(_voiceBefore(verdicts, 5), 0, reason: 'seed $seed, $db');
          expect(_voiceAfter(verdicts, 5), lessThanOrEqualTo(within), reason: 'seed $seed, $db');
        }
      }
    });

    test('a voice in the reading’s own pause is a voice', () {
      for (final seed in _seeds) {
        final ref = _reading(seed, 14, [(5, 7)]);
        final echo = mix([echoOf(ref, (_) => 120, -12), _room(seed)]);
        for (final db in [-42, -32]) {
          final person = begunAt(5.4, 14, speech(1.4, 200 + seed, db));
          final verdicts = _run(ref, mix([echo, person])).verdicts;
          expect(_voiceBefore(verdicts, 5.4), 0, reason: 'seed $seed, $db');
          expect(_voiceAfter(verdicts, 5.4), lessThanOrEqualTo(0.8), reason: 'seed $seed, $db');
        }
      }
    });

    test('with no echo at all (headphones) a quiet voice is a voice', () {
      for (final seed in _seeds) {
        final ref = _reading(seed);
        for (final db in [-36, -24]) {
          final person = begunAt(5, 14, speech(4, 300 + seed, db));
          final verdicts = _run(ref, mix([_room(seed), person])).verdicts;
          expect(_voiceBefore(verdicts, 5), 0);
          expect(_voiceAfter(verdicts, 5), lessThanOrEqualTo(1), reason: 'seed $seed, $db');
        }
      }
    });

    test('an echo louder than a quiet person is not taken for one', () {
      for (final seed in _seeds) {
        final ref = _reading(seed);
        for (final delay in [40, 120, 250]) {
          // The loudspeaker is louder at the microphone than what is played, and than the person.
          final loud = mix([echoOf(ref, (_) => delay, 6), _room(seed)]);
          expect(_voiceBefore(_run(ref, loud).verdicts, 14), 0, reason: 'seed $seed, $delay');
          final quiet = begunAt(5, 14, speech(4, 400 + seed, -34));
          expect(_voiceBefore(_run(ref, mix([loud, quiet])).verdicts, 14), 0, reason: '$seed');
        }
      }
    });

    test('a delay that moves while the reading plays is followed', () {
      for (final seed in _seeds) {
        final ref = _reading(seed, 20);
        for (final (before, after) in [(80, 320), (320, 80), (60, 500)]) {
          final mic = mix([echoOf(ref, (t) => t < 8 ? before : after, -10), _room(seed, 20)]);
          final (:verdicts, :lags, gate: _) = _run(ref, mic);
          final what = 'seed $seed, $before -> $after';
          expect(_voiceBefore(verdicts, 20), 0, reason: what);
          expect(lags[7 * 50], closeTo(before, 60), reason: what);
          expect(lags.last, closeTo(after, 60), reason: what);
        }
      }
    });

    test(
      'the volume turned up while it reads: by 9 dB never a voice, by 18 dB only for a moment',
      () {
        for (final seed in _seeds) {
          final ref = _reading(seed);
          for (final delay in [40, 120, 250]) {
            for (final (before, after, most) in [(-18, -9, 0.0), (-24, -6, 0.6)]) {
              final low = echoOf(ref, (_) => delay, before);
              final high = echoOf(ref, (_) => delay, after);
              final echo = Float64List.fromList([
                for (var i = 0; i < low.length; i++) i < 6 * echoRate ? low[i] : high[i],
              ]);
              final heard = _voiceBefore(_run(ref, mix([echo, _room(seed)])).verdicts, 14);
              expect(heard, lessThanOrEqualTo(most), reason: 'seed $seed, $delay ms, to $after dB');
            }
          }
        }
      },
    );

    test('an echo far louder than what is played, from the first word, is not a voice', () {
      for (final seed in _seeds) {
        final ref = speech(14, seed, -30);
        for (final delay in [40, 120, 250]) {
          final run = _run(ref, mix([echoOf(ref, (_) => delay, 18), _room(seed)]));
          expect(_voiceBefore(run.verdicts, 14), 0, reason: 'seed $seed, $delay ms');
        }
      }
    });

    test('a short burst of noise, or a breath with no voice in it, is not a voice', () {
      for (final seed in _seeds) {
        final ref = _reading(seed);
        final echo = mix([echoOf(ref, (_) => 120, -12), _room(seed)]);
        final short = _bursts(seed, 0.14, -20);
        expect(_voiceBefore(_run(ref, mix([echo, short])).verdicts, 14), 0);
        expect(_voiceBefore(_run(null, mix([_room(seed), short])).verdicts, 14), 0);
        // A breath: the microphone's detector says nothing voiced is in it.
        final breaths = mix([echo, _bursts(seed, 0.7, -20)]);
        expect(_voiceBefore(_run(ref, breaths, voiced: false).verdicts, 14), 0, reason: '$seed');
      }
    });

    test('an echo later than it takes is never a voice, and after a while it gives up', () {
      for (final seed in [1, 2, 3, 4]) {
        // The room is quiet for a second and a half, then the reading sounds.
        final ref = begunAt(1.5, 16, speech(14, seed, -18));
        for (final delay in [650, 750, 900, 1500]) {
          final mic = mix([echoOf(ref, (_) => delay, -12), _room(seed, 16)]);
          final (:verdicts, lags: _, :gate) = _run(ref, mic);
          final what = 'seed $seed, $delay ms';
          expect(_voiceBefore(verdicts, 16), 0, reason: what);
          // 650 ms is within the margin around the longest delay taken: found and learned.
          expect(gate.lost, delay > 660, reason: what);
          expect(gate.sure, delay <= 660, reason: what);
        }
      }
    });

    test('that there is no echo is taken only after the longest delay of quiet', () {
      for (final seed in _seeds) {
        final ref = _reading(seed);
        // Somebody in headphones speaks a second and a half into the reading, and again at 8 s.
        final person = mix([
          begunAt(1.5, 14, speech(1, 300 + seed, -24)),
          begunAt(8, 14, speech(3, seed, -24)),
        ]);
        final gate = EchoGate();
        final sure = <bool>[];
        final verdicts = _fed(
          gate,
          ref,
          mix([_room(seed), person]),
          each: (_) => sure.add(gate.sure),
        );
        expect(_voiceBefore(verdicts, 7), 0, reason: 'seed $seed: before it is proven');
        expect(_voiceAfter(verdicts, 8), lessThanOrEqualTo(1.5), reason: 'seed $seed');
        expect(sure.indexOf(true), greaterThanOrEqualTo(3 * 50 - 1), reason: 'seed $seed');
      }
    });

    test('how long an echo may still come after the reading: long, until it is known', () {
      final ref = _reading(1);
      final gate = EchoGate();
      expect(gate.tailMs, greaterThanOrEqualTo(2500), reason: 'nothing known');
      final back = echoOf(ref, (_) => 120, -10);
      _fed(gate, ref, mix([back, _room(1)]));
      expect(gate.tailMs, lessThan(600), reason: 'the delay known');

      final ears = EchoGate();
      _fed(ears, _reading(2, 8), _room(2, 8));
      expect(ears.sure, isTrue);
      expect(ears.tailMs, lessThan(1000), reason: 'none, as far as it was read');
      ears.newReading();
      expect(ears.tailMs, greaterThanOrEqualTo(2500), reason: 'another reading');
    });

    test('the proof is of one reading: headphones, then the loudspeaker, and never a voice', () {
      for (final gain in [-12, -20]) {
        for (final seed in [1, 2, 3, 4, 5, 6, 7, 8]) {
          final gate = EchoGate();
          _fed(gate, speech(8, seed, -18), noise(8, 40 + seed, -62));
          expect(gate.sure, true);
          gate.newReading();
          expect(gate.sure, false);
          final ref = speech(14, seed + 30, -18);
          final mic = mix([echoOf(ref, (_) => 120, gain), noise(14, 70 + seed, -62)]);
          final verdicts = _fed(gate, ref, mic, t0: 8000);
          expect(_voiceBefore(verdicts, 14), 0, reason: 'seed $seed, $gain dB');
        }
      }
    });

    test('an echo that comes after none, later than it takes, ends the proof', () {
      // Headphones, then a loudspeaker 900 ms late in the middle of the reading: a moment of it
      // sounds like a voice, and no more once it is seen to follow the reading.
      for (final seed in _seeds) {
        final ref = _reading(seed);
        final back = echoOf(ref, (_) => 900, -10)..fillRange(0, 6 * echoRate, 0);
        final gate = EchoGate();
        final verdicts = _fed(gate, ref, mix([back, _room(seed)]));
        expect(_voiceAfter(verdicts, 8), double.infinity, reason: 'seed $seed');
        expect(gate.sure, isFalse, reason: 'seed $seed');
      }
    });

    test('frames that are missing are no voice: the reference is to be known again', () {
      for (final seed in [1, 2, 3, 4, 5, 6]) {
        for (final delay in [120, 300, 450]) {
          final ref = _reading(seed);
          final mic = mix([echoOf(ref, (_) => delay, -12), _room(seed)]);
          final verdicts = _fed(EchoGate(), ref, mic, gaps: {300, 500}, gapMs: 150);
          expect(_voiceBefore(verdicts, 14), 0, reason: 'seed $seed, $delay ms');
        }
      }
    });

    test('what cannot be told of the reference is no voice, and no proof is made of it', () {
      final gate = EchoGate();
      final mic = bandFrames(mix([_room(1, 8), begunAt(5, 8, speech(2, 101, -18))]), echoRate);
      final verdicts = {
        for (var i = 0; i < mic.length; i++)
          gate.push(
            EchoGateFrame(
              ms: echoGateFrameMs,
              at: (i + 1) * echoGateFrameMs,
              mic: mic[i],
              unknown: true,
            ),
          ),
      };
      expect(verdicts, {EchoGateVerdict.silence});
      expect(gate.sure, false);
    });

    test('a silent stretch of the reference is no number, and a person at a reading’s start is '
        'heard', () {
      // A first reading gives the delay; two seconds of nothing; the person speaks as the next
      // one starts. (Where the reference is silent at some delay, the likeness is 0, not 0 / 0.)
      for (final (delay, at) in [(500, 0.1), (300, 0.0)]) {
        final ref = silence(16)
          ..setAll(0, speech(8, 3, -18))
          ..setAll(10 * echoRate, speech(6, 23, -18));
        final person = begunAt(10 + at, 16, speech(2, 303, -14));
        final mic = mix([echoOf(ref, (_) => delay, -12), noise(16, 43, -62), person]);
        final verdicts = _fed(EchoGate(), ref, mic);
        expect(_voiceAfter(verdicts, 10 + at), lessThanOrEqualTo(0.5), reason: '$delay ms, $at');
      }
    });

    test('turned down, the echo follows and the person does not', () {
      for (final seed in _seeds) {
        final ref = _reading(seed);
        // The person over the echo.
        final person = begunAt(5, 14, speech(3, 100 + seed, -12));
        final over = _turnedDown(
          ref,
          (played) => echoOf(played, (_) => 120, -12),
          mix([_room(seed), person]),
        );
        expect(over.probed, EchoGateProbe.person, reason: 'seed $seed');
      }
    });

    test('turned down, an echo taken for a voice is told for an echo', () {
      final told = <EchoGateProbe?>[];
      for (final seed in [1, 2, 3, 4, 5, 6, 7, 8]) {
        final ref = speech(14, seed, -18);
        Float64List back(Float64List played) =>
            echoOf(played, (_) => 120, -12)..fillRange(0, 4 * echoRate, 0);
        final rest = noise(14, 40 + seed, -62);
        final first = _fed(EchoGate(), ref, mix([back(ref), rest]));
        if (!first.contains(EchoGateVerdict.voice)) continue;
        final (:probed, :verdicts, first: at) = _turnedDown(ref, back, rest);
        told.add(probed);
        // Once told, it is not a voice again.
        if (probed == EchoGateProbe.echo) {
          expect(
            verdicts.skip(at + 60),
            isNot(contains(EchoGateVerdict.voice)),
            reason: 'seed $seed',
          );
        }
      }
      expect(
        told.where((v) => v == EchoGateProbe.echo).length,
        greaterThanOrEqualTo(3),
        reason: '$told',
      );
      expect(told, isNot(contains(EchoGateProbe.person)));
    });

    /// A loudspeaker taken into use four seconds in: its echo is what is first taken for a voice.
    Float64List appearing(Float64List played) =>
        echoOf(played, (_) => 120, -12)..fillRange(0, 4 * echoRate, 0);

    test('a volume said to be turned down that stays as it was confirms no person', () {
      var asked = 0;
      for (final seed in [1, 2, 3, 4, 5, 6, 7, 8]) {
        final ref = speech(14, seed, -18);
        final rest = noise(14, 40 + seed, -62);
        final echo = appearing(ref);
        if (!_fed(EchoGate(), ref, mix([echo, rest])).contains(EchoGateVerdict.voice)) continue;
        asked++;
        // Whatever is played, the loudspeaker gives back the reading as loud as before.
        final probed = _turnedDown(ref, (_) => echo, rest).probed;
        expect(probed, isNot(EchoGateProbe.person), reason: 'seed $seed');
      }
      expect(asked, greaterThanOrEqualTo(3));
    });

    test('a reading grown louder as it is turned down: what sounds in it is not the person', () {
      // The microphone stays as loud for the echo alone, so its level says nothing of a person.
      var asked = 0;
      for (var seed = 1; seed <= 16; seed++) {
        final quiet = speech(14, seed, -18);
        final rest = noise(14, 40 + seed, -62);
        final first = _fed(
          EchoGate(),
          quiet,
          mix([appearing(quiet), rest]),
        ).indexOf(EchoGateVerdict.voice);
        if (first < 0) continue;
        asked++;
        final at = (first + 1) * echoGateFrameMs;
        final louder = (at + 100) * echoRate ~/ 1000;
        final ref = Float64List.fromList([
          for (var i = 0; i < quiet.length; i++) i < louder ? quiet[i] : quiet[i] * 4,
        ]);
        final burst = begunAt((at + 250) / 1000, 14, speech(0.5, 100 + seed, -20));
        final probed = _turnedDown(ref, appearing, mix([rest, burst])).probed;
        expect(probed, isNot(EchoGateProbe.person), reason: 'seed $seed');
      }
      expect(asked, greaterThanOrEqualTo(6));
    });

    test('turned down, a person who stops, or a reading that ends, is not taken for the echo', () {
      // A short word over a loudspeaker or headphones: after it there is the quiet room, or the
      // echo turned down, and neither is the word having followed the reading down.
      var asked = 0;
      for (final seed in [1, 2, 3, 4, 5, 6, 7, 8]) {
        for (final gain in [-12, null]) {
          for (final long in [0.45, 0.5, 0.55, 0.6, 0.65, 0.7]) {
            for (final until in [14.0, 5.35]) {
              final ref = silence(14)..setAll(0, _first(_reading(seed), until));
              final word = begunAt(5, 14, speech(long, 100 + seed, -12));
              Float64List back(Float64List played) =>
                  gain == null ? silence(14) : echoOf(played, (_) => 120, gain);
              final rest = mix([_room(seed), word]);
              // (Where the word is too short to be a voice at all, nothing is asked.)
              final heard = _fed(EchoGate(), ref, mix([back(ref), rest]));
              if (!heard.contains(EchoGateVerdict.voice)) continue;
              asked++;
              final probed = _turnedDown(ref, back, rest).probed;
              expect(probed, isNot(EchoGateProbe.echo), reason: '$seed, $gain, $long, $until');
            }
          }
        }
      }
      expect(asked, greaterThanOrEqualTo(12));
    });

    test('what sounds on after the reading, and is not like it, is apart from it', () {
      for (final seed in _seeds) {
        // Six seconds are read; the room is quiet; then the person speaks.
        final ref = silence(14)..setAll(0, speech(6, seed, -18));
        final back = echoOf(ref, (_) => 120, -12);
        final echoOnly = EchoGate();
        _fed(echoOnly, _first(ref, 6.3), _first(mix([back, _room(seed)]), 6.3));
        // The echo's own tail.
        expect(echoOnly.apart(6000), false, reason: 'seed $seed: the tail');

        final late = EchoGate();
        final mic = mix([back, _room(seed), begunAt(7, 14, speech(1, 100 + seed, -24))]);
        _fed(late, _first(ref, 8), _first(mic, 8));
        expect(late.apart(7000), true, reason: 'seed $seed: long after');

        // A reading of one second in headphones, nothing proven: at once after it the person
        // speaks, unlike it.
        final short = silence(14)..setAll(0, speech(1, seed, -18));
        final early = EchoGate();
        final said = mix([_room(seed), begunAt(1.1, 14, speech(1.5, 200 + seed, -24))]);
        _fed(early, _first(short, 2.6), _first(said, 2.6));
        expect(early.sure, false);
        // The echo of that second, 900 ms late, is like it at that delay.
        final its = EchoGate();
        final later = mix([echoOf(short, (_) => 900, -12), _room(seed)]);
        _fed(its, _first(short, 2), _first(later, 2));
        expect(its.apart(900), false, reason: 'seed $seed: a late echo');
      }
    });

    test('silence is silence, and a room’s own noise is never a voice', () {
      for (final seed in _seeds) {
        expect(_voiceBefore(_run(null, _room(seed, 10, -55)).verdicts, 10), 0);
      }
      expect(_run(null, silence(2)).verdicts.toSet(), {EchoGateVerdict.silence});
    });

    test('its thresholds are options, and a break in the microphone starts it afresh', () {
      final ref = _reading(1);
      final echo = mix([echoOf(ref, (_) => 120, -12), _room(1)]);
      final mic = mix([echo, begunAt(5, 14, speech(5, 101, -18))]);
      double after(EchoGateOptions options) =>
          _voiceAfter(_run(ref, mic, options: options).verdicts, 5);
      expect(after(const EchoGateOptions()), lessThanOrEqualTo(1));
      expect(after(const EchoGateOptions(marginDb: 60, minDb: 0)), double.infinity);
      expect(after(const EchoGateOptions(sustainMs: 60000)), double.infinity);

      final gate = EchoGate();
      EchoGateVerdict push(num at) => gate.push(
        EchoGateFrame(ms: echoGateFrameMs, at: at, mic: const [0.01, 0.01, 0.01, 0.01]),
      );
      final first = [for (var i = 0; i < 30; i++) push((i + 1) * 20)];
      expect(first.last, EchoGateVerdict.voice);
      expect(push(10000), EchoGateVerdict.echo, reason: 'after a break the run is counted again');
    });

    test('the detector measures the same bands as BandMeter', () {
      final detector = EnergyVoiceDetector(sampleRate: 16000);
      final meter = BandMeter(16000);
      final pcm = Int16List.fromList([
        for (var i = 0; i < 3200; i++)
          (9000 * math.sin(2 * math.pi * 440 * i / 16000) + 3000 * math.sin(i)).round(),
      ]);
      final own = <List<double>>[];
      for (var i = 0; i < pcm.length; i++) {
        meter.add(pcm[i] / 0x8000);
        if ((i + 1) % 320 == 0) own.add(meter.take());
      }
      final frames = detector.push(pcm);
      expect(frames, hasLength(own.length));
      for (var i = 0; i < own.length; i++) {
        expect(frames[i].bands, own[i]);
      }
    });
  });

  group('as the TypeScript gate', () {
    final file =
        jsonDecode(File('test/generated/voice_echo_gate_cases.json').readAsStringSync())
            as Map<String, Object?>;
    List<double> numbers(Object? list) => [for (final v in list! as List) (v as num).toDouble()];

    test('the bands of the same samples', () {
      final samples = numbers(file['samples']);
      for (final meter in (file['meters']! as List).cast<Map<String, Object?>>()) {
        final got = bandFrames(samples, meter['rate']! as int);
        final want = [for (final f in meter['frames']! as List) numbers(f)];
        expect(got, hasLength(want.length));
        for (var i = 0; i < got.length; i++) {
          for (var b = 0; b < echoGateBandsHz.length; b++) {
            expect(got[i][b], closeTo(want[i][b], 1e-9), reason: '${meter['rate']} $i $b');
          }
        }
      }
    });

    test('the same verdicts on the same bands, and the same of all else the gate says', () {
      final gates = (file['gates']! as List).cast<Map<String, Object?>>();
      expect(gates.length, greaterThan(11));
      for (final g in gates) {
        final o = g['options']! as Map<String, Object?>;
        final gate = EchoGate(
          EchoGateOptions(
            marginDb: (o['marginDb'] as num?) ?? echoGateMarginDb,
            sustainMs: (o['sustainMs'] as num?) ?? echoGateSustainMs,
            louderBands: (o['louderBands'] as int?) ?? echoGateLouderBands,
            lostMs: (o['lostMs'] as num?) ?? echoGateLostMs,
          ),
        );
        final does = g['does']! as Map<String, Object?>;
        final verdicts = StringBuffer();
        final louder = StringBuffer();
        final sure = StringBuffer();
        final lost = StringBuffer();
        final probed = StringBuffer();
        final frames = (g['frames']! as List).cast<List<Object?>>();
        var at = 0;
        var unknown = false;
        for (var i = 0; i < frames.length; i++) {
          final act = does['$i'] as Map<String, Object?>? ?? const {};
          at += (act['gap'] as int?) ?? 0;
          if (act['newReading'] != null) gate.newReading();
          if (act['probe'] != null) gate.probe(act['probe']! as num);
          if (act['unknown'] != null) unknown = true;
          if (act['known'] != null) unknown = false;
          at += echoGateFrameMs;
          final verdict = gate.push(
            EchoGateFrame(
              ms: echoGateFrameMs,
              at: at,
              mic: numbers(frames[i][0]),
              ref: numbers(frames[i][1]),
              voiced: g['voiced'] as bool?,
              unknown: unknown,
            ),
          );
          verdicts.write(verdict.name[0]);
          louder.write(gate.louder ? '1' : '0');
          sure.write(gate.sure ? '1' : '0');
          lost.write(gate.lost ? '1' : '0');
          probed.write(gate.probed?.name[0] ?? '-');
        }
        final name = g['name']! as String;
        expect('$verdicts', g['verdicts'], reason: name);
        expect('$louder', g['louder'], reason: name);
        expect('$sure', g['sure'], reason: name);
        expect('$lost', g['lost'], reason: name);
        expect('$probed', g['probed'], reason: name);
        expect(gate.lagMs, g['lagMs'], reason: name);
        expect(gate.tailMs, g['tailMs'], reason: name);
        for (final asked in (g['apart']! as List).cast<List<Object?>>()) {
          expect(gate.apart(asked[0]! as num), asked[1], reason: '$name ${asked[0]}');
        }
      }
    });
  });

  group('the samples of a WAV file', () {
    final samples = [for (var i = 0; i < 400; i++) math.sin(i / 5) / 2];
    SpeechAudio wav(Uint8List bytes) => SpeechAudio(bytes, 'audio/wav');

    test('16-bit and floating point, one channel or two mixed', () {
      for (final bytes in [
        _wavBytes(samples),
        _wavBytes(samples, channels: 2),
        _wavBytes(samples, float: true, rate: 24000),
      ]) {
        final sound = wavSamples(wav(bytes))!;
        expect(sound.samples, hasLength(400));
        for (var i = 0; i < 400; i++) {
          expect(sound.samples[i], closeTo(samples[i], 1e-4));
        }
      }
      expect(wavSamples(wav(_wavBytes(samples, rate: 24000)))!.sampleRate, 24000);
    });

    test('a size the file does not have is read as far as there is', () {
      for (final size in [0, 0xffffffff]) {
        expect(wavSamples(wav(_wavBytes(samples, dataSize: size)))!.samples, hasLength(400));
      }
    });

    test('anything else cannot be read', () {
      expect(
        wavSamples(SpeechAudio(Uint8List.fromList(List.filled(64, 0xff)), 'audio/mpeg')),
        null,
      );
      expect(wavSamples(SpeechAudio(Uint8List(0), 'audio/wav')), null);
      final alaw = _wavBytes(samples)..[20] = 6;
      expect(wavSamples(wav(alaw)), null);
    });
  });
}
