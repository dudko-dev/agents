// The echo gate of `VoiceTurnsBargeIn.auto`: agent-web-ui's `tests/voice-echo-gate.test.ts`, case
// by case, and the TypeScript gate's own verdicts on the very same bands
// (test/generated/voice_echo_gate_cases.json, tool/gen_voice_turns_fixtures.mjs). The samples of a
// WAV file as the reference.
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_flutter/src/voice/session/echo_reference.dart' show wavSamples;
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

    test('the same verdicts on the same bands', () {
      final gates = (file['gates']! as List).cast<Map<String, Object?>>();
      expect(gates.length, greaterThan(4));
      for (final g in gates) {
        final o = g['options']! as Map<String, Object?>;
        final gate = EchoGate(
          EchoGateOptions(
            marginDb: (o['marginDb'] as num?) ?? echoGateMarginDb,
            sustainMs: (o['sustainMs'] as num?) ?? echoGateSustainMs,
            louderBands: (o['louderBands'] as int?) ?? echoGateLouderBands,
          ),
        );
        final verdicts = StringBuffer();
        final louder = StringBuffer();
        final frames = (g['frames']! as List).cast<List<Object?>>();
        for (var i = 0; i < frames.length; i++) {
          final verdict = gate.push(
            EchoGateFrame(
              ms: echoGateFrameMs,
              at: (i + 1) * echoGateFrameMs,
              mic: numbers(frames[i][0]),
              ref: numbers(frames[i][1]),
              voiced: g['voiced'] as bool?,
            ),
          );
          verdicts.write(verdict.name[0]);
          louder.write(gate.louder ? '1' : '0');
        }
        expect('$verdicts', g['verdicts'], reason: g['name']! as String);
        expect('$louder', g['louder'], reason: g['name']! as String);
        expect(gate.lagMs, g['lagMs'], reason: g['name']! as String);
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
