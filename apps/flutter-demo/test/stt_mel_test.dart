// Whisper's log-mel features against the app's runtime (transformers.js, `tool/gen_stt.mjs` →
// test/fixtures/stt_mel.json): the filters, and the features of synthetic signals at fixed points,
// each row's mean and the maximum.

import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent_demo/speech/mel.dart';
import 'package:flutter_test/flutter_test.dart';

/// The signals of `tool/gen_stt.mjs`, as Float32 samples.
Float32List signal(int n, String kind) {
  final s = Float32List(n);
  for (var i = 0; i < n; i++) {
    final t = i / 16000;
    s[i] = switch (kind) {
      'tones' =>
        0.3 * math.sin(2 * math.pi * 440 * t) + 0.2 * math.sin(2 * math.pi * (300 + 900 * t) * t),
      'pulse' => (i % 4000 < 40 ? 0.8 : 0) + 0.05 * math.sin(2 * math.pi * 3000 * t),
      _ => 0,
    };
  }
  return s;
}

void main() {
  final fixture =
      jsonDecode(File('test/fixtures/stt_mel.json').readAsStringSync()) as Map<String, Object?>;

  test('the mel filters are transformers.js\'s (Slaney\'s scale and norm, 0-8,000 Hz)', () {
    final filters = melFilterBank();
    expect(filters.length, 80);
    expect(filters.first.length, 201);
    for (final p in fixture['filters'] as List) {
      final [m, f, v] = p as List;
      expect(filters[m as int][f as int], closeTo((v as num).toDouble(), 1e-9));
    }
  });

  test('the window and the reflection are the runtime\'s', () {
    final w = hannWindow(400);
    expect(w[0], 0);
    expect(w[200], closeTo(1, 1e-12));
    expect(w[100], closeTo(0.5, 1e-12));
    expect(padReflect(Float32List.fromList([1, 2, 3, 4]), 2), [3, 2, 1, 2, 3, 4, 3, 2]);
  });

  final features = WhisperFeatures();
  for (final s in fixture['signals'] as List) {
    s as Map<String, Object?>;
    test('the features of "${s['kind']}" (${s['samples']} samples) are the runtime\'s', () {
      final out = features(signal(s['samples'] as int, s['kind'] as String));
      expect(s['dims'], [1, 80, 3000]);
      expect(out.length, 80 * 3000);
      var max = double.negativeInfinity;
      for (final x in out) {
        max = math.max(max, x);
      }
      expect(max, closeTo((s['max'] as num).toDouble(), 1e-5));
      final means = s['means'] as List;
      for (var r = 0; r < 80; r++) {
        var sum = 0.0;
        for (var c = 0; c < 3000; c++) {
          sum += out[r * 3000 + c];
        }
        expect(sum / 3000, closeTo((means[r] as num).toDouble(), 1e-5), reason: 'row $r');
      }
      for (final p in s['points'] as List) {
        final [i, v] = p as List;
        expect(out[i as int], closeTo((v as num).toDouble(), 2e-5), reason: 'at $i');
      }
    });
  }
}
