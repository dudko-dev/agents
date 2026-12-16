// NVIDIA's speech models' features against the app's own code (`tool/gen_stt_nemo.mjs` →
// test/fixtures/stt_nemo.json): NeMo's 128 bands as the app's `nemoFeatures` makes them for Canary
// (normalised) and Nemotron (not, its own log guard), and Parakeet CTC's as transformers.js'
// `ParakeetFeatureExtractor` does - each band's mean and the values at fixed points.

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent_demo/speech/nemo_mel.dart';
import 'package:flutter_test/flutter_test.dart';

import 'stt_mel_test.dart' show signal;

/// Each band's mean over [valid] frames, and every 997th value, as the generator takes them.
void expectSummary(
  Float32List data,
  int bands,
  int frames,
  Map<String, Object?> want, {
  required bool timeFirst,
  int? valid,
  double tolerance = 2e-4,
}) {
  final v = valid ?? frames;
  expect(frames, want['frames']);
  double at(int b, int t) => timeFirst ? data[t * bands + b] : data[b * frames + t];
  final means = want['means'] as List;
  for (var b = 0; b < bands; b++) {
    var s = 0.0;
    for (var t = 0; t < v; t++) {
      s += at(b, t);
    }
    final m = (means[b] as num).toDouble();
    expect(s / (v < 1 ? 1 : v), closeTo(m, tolerance * (1 + m.abs())), reason: 'band $b');
  }
  for (final p in want['points'] as List) {
    final [i, x] = p as List;
    final w = (x as num).toDouble();
    expect(data[i as int], closeTo(w, tolerance * (1 + w.abs())), reason: 'value $i');
  }
}

void main() {
  final fixture =
      jsonDecode(File('test/fixtures/stt_nemo.json').readAsStringSync()) as Map<String, Object?>;
  final ctc = ParakeetFeatures.fromJson(const {
    'feature_size': 80,
    'hop_length': 160,
    'n_fft': 512,
    'preemphasis': 0.97,
    'sampling_rate': 16000,
    'win_length': 400,
  });

  for (final f in fixture['features'] as List) {
    f as Map<String, Object?>;
    final kind = f['kind'] as String;
    final n = f['samples'] as int;
    test('Canary\'s features of "$kind" ($n samples) are the app\'s (normalised, 128 bands)', () {
      final got = nemoFeatures(signal(n, kind));
      expectSummary(
        got.data,
        nemoBands,
        got.frames,
        f['canary'] as Map<String, Object?>,
        timeFirst: false,
      );
    });
    test('Nemotron\'s features of "$kind" are the app\'s (not normalised, its log guard)', () {
      final got = nemoFeatures(signal(n, kind), normalize: false, logGuard: 1e-10);
      expectSummary(
        got.data,
        nemoBands,
        got.frames,
        f['nemotron'] as Map<String, Object?>,
        timeFirst: false,
      );
    });
    test('Parakeet CTC\'s features of "$kind" are transformers.js\'s (80 bands, time first)', () {
      final got = ctc(signal(n, kind));
      final want = f['ctc'] as Map<String, Object?>;
      expect(got.valid, want['valid']);
      expectSummary(got.data, 80, got.frames, want, timeFirst: true, valid: got.valid);
    });
  }

  test('the frame past the recording is padding: zero, and out of the mask', () {
    final got = ctc(signal(16000, 'tones'));
    expect(got.frames, 101);
    expect(got.valid, 100);
    expect(got.data.sublist(100 * 80).every((x) => x == 0), isTrue);
  });
}
