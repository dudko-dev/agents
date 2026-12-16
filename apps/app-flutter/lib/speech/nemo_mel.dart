// The log-mel features of NVIDIA's speech models, as the app makes them:
//
// - NeMo's 128-band preprocessor (the app's `nemo.ts` `nemoFeatures`, held there to onnx-asr's
//   `nemo128.onnx`): pre-emphasis 0.97, a centred STFT (512 points, a 400-sample symmetric Hann
//   window, hop 160, reflected at the edges), the power spectrum, 128 Slaney mel bands (0-8 kHz),
//   log(x + guard), then each band normalised over the clip (mean 0, the unbiased deviation +
//   1e-5) - or not (Nemotron). Canary and Nemotron, whose repositories ship no preprocessor.
//   Channels first: `data[band * frames + t]`. Ported line for line, its radix-2 FFT included.
// - Parakeet CTC's (transformers.js 4.3.2's `ParakeetFeatureExtractor` over `spectrogram`): the
//   same recipe with its own config (80 bands), but zeros at the edges, the last frame left out of
//   the normalisation and masked, and time first: `data[t * bands + band]`.
//
// Held to the app's code by `test/fixtures/stt_nemo.json` (`tool/gen_stt_nemo.mjs`).

import 'dart:math' as math;
import 'dart:typed_data';

import 'mel.dart';

/// NeMo's preprocessor (the app's `NEMO_MEL`).
const nemoRate = 16000;
const nemoFft = 512;
const nemoWin = 400;
const nemoHop = 160;
const nemoBands = 128;
const nemoPreemph = 0.97;
final nemoLogGuard = math.pow(2, -24).toDouble();
const nemoStdGuard = 1e-5;

double _hzToMel(double hz) {
  // Slaney: linear below 1 kHz, logarithmic above.
  const fSp = 200 / 3;
  const minLogHz = 1000.0;
  const minLogMel = minLogHz / fSp;
  final logStep = math.log(6.4) / 27;
  return hz < minLogHz ? hz / fSp : minLogMel + math.log(hz / minLogHz) / logStep;
}

double _melToHz(double mel) {
  const fSp = 200 / 3;
  const minLogHz = 1000.0;
  const minLogMel = minLogHz / fSp;
  final logStep = math.log(6.4) / 27;
  return mel < minLogMel ? fSp * mel : minLogHz * math.exp(logStep * (mel - minLogMel));
}

List<Float32List>? _filters;

/// NeMo's mel filter bank (librosa's `mel(sr=16000, n_fft=512, n_mels=128)`, Slaney-normalised;
/// the app's `melFilters`), as float32 as the app keeps it.
List<Float32List> nemoMelFilters() {
  if (_filters case final f?) return f;
  const bins = nemoFft ~/ 2 + 1;
  final fft = [for (var i = 0; i < bins; i++) (i * nemoRate) / nemoFft];
  final lo = _hzToMel(0);
  final hi = _hzToMel(nemoRate / 2);
  final pts = [
    for (var i = 0; i < nemoBands + 2; i++) _melToHz(lo + ((hi - lo) * i) / (nemoBands + 1)),
  ];
  return _filters = [
    for (var b = 0; b < nemoBands; b++)
      () {
        final f = Float32List(bins);
        final enorm = 2 / (pts[b + 2] - pts[b]);
        for (var k = 0; k < bins; k++) {
          final down = (fft[k] - pts[b]) / (pts[b + 1] - pts[b]);
          final up = (pts[b + 2] - fft[k]) / (pts[b + 2] - pts[b + 1]);
          f[k] = math.max(0, math.min(down, up)) * enorm;
        }
        return f;
      }(),
  ];
}

/// An in-place radix-2 FFT of [re] / [im] (the app's `fftInPlace`, the same order of operations).
void _fftInPlace(Float64List re, Float64List im) {
  final n = re.length;
  for (var i = 1, j = 0; i < n; i++) {
    var bit = n >> 1;
    for (; (j & bit) != 0; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      final r = re[i];
      re[i] = re[j];
      re[j] = r;
      final m = im[i];
      im[i] = im[j];
      im[j] = m;
    }
  }
  for (var len = 2; len <= n; len <<= 1) {
    final ang = (-2 * math.pi) / len;
    for (var i = 0; i < n; i += len) {
      for (var k = 0; k < len / 2; k++) {
        final wr = math.cos(ang * k);
        final wi = math.sin(ang * k);
        final a = i + k;
        final b = a + len ~/ 2;
        final xr = re[b] * wr - im[b] * wi;
        final xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] = re[a] + xr;
        im[a] = im[a] + xi;
      }
    }
  }
}

/// NeMo's features of [samples] (the app's `nemoFeatures`): `nemoBands × frames`, channels first.
/// [normalize] false and [logGuard] 1e-10 for Nemotron (its preprocessor's `normalize: NA`).
({Float32List data, int frames}) nemoFeatures(
  Float32List samples, {
  bool normalize = true,
  double? logGuard,
}) {
  final guard = logGuard ?? nemoLogGuard;
  final n = samples.length;
  final x = Float64List(n);
  for (var i = 0; i < n; i++) {
    x[i] = i == 0 ? samples[0] : samples[i] - nemoPreemph * samples[i - 1];
  }
  final frames = n ~/ nemoHop + 1;
  // The window, symmetric, centred inside the FFT's length.
  final w = Float64List(nemoFft);
  const off = (nemoFft - nemoWin) ~/ 2;
  for (var i = 0; i < nemoWin; i++) {
    w[off + i] = 0.5 - 0.5 * math.cos((2 * math.pi * i) / (nemoWin - 1));
  }
  final bank = nemoMelFilters();
  const bins = nemoFft ~/ 2 + 1;
  final data = Float32List(nemoBands * frames);
  final re = Float64List(nemoFft);
  final im = Float64List(nemoFft);
  for (var t = 0; t < frames; t++) {
    final start = t * nemoHop - nemoFft ~/ 2;
    for (var i = 0; i < nemoFft; i++) {
      final at = start + i;
      final j = at < 0 ? -at : (at >= n ? 2 * n - 2 - at : at);
      re[i] = j >= 0 && j < n ? x[j] * w[i] : 0;
      im[i] = 0;
    }
    _fftInPlace(re, im);
    for (var b = 0; b < nemoBands; b++) {
      final f = bank[b];
      var e = 0.0;
      for (var k = 0; k < bins; k++) {
        if (f[k] != 0) e += f[k] * (re[k] * re[k] + im[k] * im[k]);
      }
      data[b * frames + t] = math.log(e + guard);
    }
  }
  if (!normalize) return (data: data, frames: frames);
  // Each band normalised over the clip's frames.
  for (var b = 0; b < nemoBands; b++) {
    var mean = 0.0;
    for (var t = 0; t < frames; t++) {
      mean += data[b * frames + t];
    }
    mean /= frames;
    var v = 0.0;
    for (var t = 0; t < frames; t++) {
      final d = data[b * frames + t] - mean;
      v += d * d;
    }
    final std = math.sqrt(v / math.max(1, frames - 1)) + nemoStdGuard;
    for (var t = 0; t < frames; t++) {
      data[b * frames + t] = (data[b * frames + t] - mean) / std;
    }
  }
  return (data: data, frames: frames);
}

/// Parakeet CTC's feature extractor, from its own `preprocessor_config.json`.
class ParakeetFeatures {
  ParakeetFeatures({
    this.bands = 80,
    this.fft = nemoFft,
    this.win = nemoWin,
    this.hop = nemoHop,
    this.preemphasis = nemoPreemph,
    int rate = nemoRate,
  }) : _filters = [
         for (final row in melFilterBank(mels: bands, fft: fft, rate: rate))
           Float32List.fromList(row),
       ],
       _fft = Fft(fft) {
    // A symmetric Hann window of [win] (`window_function(win, 'hann', {periodic: false})`),
    // centred in the FFT's length.
    final off = (fft - win) ~/ 2;
    for (var i = 0; i < win; i++) {
      _window[off + i] = 0.5 - 0.5 * math.cos(2 * math.pi * i / (win - 1));
    }
  }

  factory ParakeetFeatures.fromJson(Map<String, Object?> c) => ParakeetFeatures(
    bands: c['feature_size'] as int? ?? 80,
    fft: c['n_fft'] as int? ?? nemoFft,
    win: c['win_length'] as int? ?? nemoWin,
    hop: c['hop_length'] as int? ?? nemoHop,
    preemphasis: (c['preemphasis'] as num? ?? nemoPreemph).toDouble(),
    rate: c['sampling_rate'] as int? ?? nemoRate,
  );

  final int bands;
  final int fft;
  final int win;
  final int hop;
  final double preemphasis;
  final List<Float32List> _filters;
  final Fft _fft;
  late final Float64List _window = Float64List(fft);

  static double _f32(double v) => (Float32List(1)..[0] = v)[0];

  /// The features of [samples]: `frames × bands`, time first, and how many frames are speech (the
  /// attention mask's ones; the last frame is not).
  ({Float32List data, int frames, int valid}) call(Float32List samples) {
    // Pre-emphasis over the whole recording, in doubles, then zeros of half the FFT on each side
    // (`center: true, pad_mode: 'constant'`).
    final n = samples.length;
    final wave = Float64List(n + fft);
    final pad = fft ~/ 2;
    for (var j = 0; j < n; j++) {
      wave[pad + j] = j >= 1 ? samples[j] - preemphasis * samples[j - 1] : samples[j];
    }
    final frames = 1 + (wave.length - fft) ~/ hop;
    final bins = fft ~/ 2 + 1;
    // The power spectrum, float32 as transformers.js keeps it.
    final power = Float32List(bins * frames);
    final re = Float64List(fft);
    final im = Float64List(fft);
    final ore = Float64List(fft);
    final oim = Float64List(fft);
    for (var f = 0; f < frames; f++) {
      final offset = f * hop;
      final size = math.min(wave.length - offset, fft);
      for (var j = 0; j < fft; j++) {
        re[j] = (j < size ? wave[offset + j] : 0) * _window[j];
        im[j] = 0;
      }
      _fft.transform(re, im, ore, oim);
      for (var b = 0; b < bins; b++) {
        power[b * frames + f] = ore[b] * ore[b] + oim[b] * oim[b];
      }
    }
    final valid = (n + (fft ~/ 2) * 2 - fft) ~/ hop;
    final data = Float32List(frames * bands);
    final acc = Float64List(frames);
    for (var m = 0; m < bands; m++) {
      acc.fillRange(0, frames, 0);
      final row = _filters[m];
      for (var b = 0; b < bins; b++) {
        final w = row[b];
        if (w == 0) continue;
        final base = b * frames;
        for (var f = 0; f < frames; f++) {
          acc[f] += w * power[base + f];
        }
      }
      for (var f = 0; f < frames; f++) {
        // + 2^-24 (its `mel_offset`), then the natural log, each kept as float32.
        data[f * bands + m] = math.log(_f32(_f32(acc[f]) + nemoLogGuard));
      }
    }
    // The frames past the speech are zeros; each band normalised over the speech's frames.
    data.fillRange(math.min(valid, frames) * bands, data.length, 0);
    final divisor = valid > 1 ? valid - 1 : 1;
    for (var j = 0; j < bands; j++) {
      var sum = 0.0;
      var sq = 0.0;
      for (var i = 0; i < valid; i++) {
        final v = data[i * bands + j];
        sum += v;
        sq += v * v;
      }
      final mean = sum / valid;
      final variance = (sq - valid * mean * mean) / divisor;
      final inv = 1 / (math.sqrt(variance) + nemoStdGuard);
      for (var i = 0; i < valid; i++) {
        data[i * bands + j] = (data[i * bands + j] - mean) * inv;
      }
    }
    return (data: data, frames: frames, valid: valid);
  }
}
