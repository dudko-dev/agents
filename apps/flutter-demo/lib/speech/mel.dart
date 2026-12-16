// Whisper's input as the app's runtime makes it (transformers.js 4.3.2, `WhisperFeatureExtractor`
// over `spectrogram`): 16 kHz samples, padded with zeros (or cut) to 30 seconds, framed every 160
// samples by a 400-sample periodic Hann window over the signal padded by reflection, the power of
// each frame's spectrum (a real FFT of 400), 80 mel filters (Slaney's scale and area norm, 0 to
// 8,000 Hz), floored at 1e-10, log10, floored at the maximum - 8, then (x + 4) / 4. 3,000 frames.
// Held to transformers.js by `test/fixtures/stt_mel.json` (`tool/gen_stt.mjs`).

import 'dart:math' as math;
import 'dart:typed_data';

const whisperRate = 16000;
const whisperSamples = 480000;
const whisperFft = 400;
const whisperHop = 160;
const whisperFrames = 3000;

/// The mel filters, `mels × (fft / 2 + 1)` (transformers.js's `mel_filter_bank` with Slaney's norm
/// and scale), as doubles.
List<Float64List> melFilterBank({int mels = 80, int fft = whisperFft, int rate = whisperRate}) {
  final bins = fft ~/ 2 + 1;
  double hzToMel(double f) =>
      f >= 1000 ? 15 + math.log(f / 1000) * (27 / math.log(6.4)) : 3 * f / 200;
  double melToHz(double m) =>
      m >= 15 ? 1000 * math.exp(math.log(6.4) / 27 * (m - 15)) : 200 * m / 3;
  Float64List linspace(double a, double b, int n) {
    final step = (b - a) / (n - 1);
    return Float64List.fromList([for (var i = 0; i < n; i++) a + step * i]);
  }

  final melFreqs = linspace(hzToMel(0), hzToMel(8000), mels + 2);
  final filterFreqs = Float64List.fromList([for (final m in melFreqs) melToHz(m)]);
  final fftFreqs = linspace(0, (rate ~/ 2).toDouble(), bins);
  final diff = [
    for (var i = 0; i < filterFreqs.length - 1; i++) filterFreqs[i + 1] - filterFreqs[i],
  ];
  final out = [for (var i = 0; i < mels; i++) Float64List(bins)];
  for (var j = 0; j < bins; j++) {
    for (var i = 0; i < mels; i++) {
      final down = -(filterFreqs[i] - fftFreqs[j]) / diff[i];
      final up = (filterFreqs[i + 2] - fftFreqs[j]) / diff[i + 1];
      out[i][j] = math.max(0, math.min(down, up));
    }
  }
  for (var i = 0; i < mels; i++) {
    final norm = 2 / (filterFreqs[i + 2] - filterFreqs[i]);
    for (var j = 0; j < bins; j++) {
      out[i][j] *= norm;
    }
  }
  return out;
}

/// The periodic Hann window of [n] (`window_function(n, 'hann')`: a symmetric one of n + 1, cut).
Float64List hannWindow(int n) {
  final m = n + 1;
  final factor = 2 * math.pi / (m - 1);
  return Float64List.fromList([for (var i = 0; i < n; i++) 0.5 - 0.5 * math.cos(i * factor)]);
}

/// [x] padded by reflection, [pad] on each side (`padReflect`), as float32 like its input.
Float32List padReflect(Float32List x, int pad) {
  final out = Float32List(x.length + 2 * pad);
  final w = x.length - 1;
  int reflect(int i) => ((i + w) % (2 * w) - w).abs();
  out.setRange(pad, pad + x.length, x);
  for (var i = 1; i <= pad; i++) {
    out[pad - i] = x[reflect(i)];
    out[w + pad + i] = x[reflect(w - i)];
  }
  return out;
}

/// A complex FFT of a size made of small factors (400 = 2·2·2·2·5·5, 512 = 4·4·4·4·2): mixed-radix, recursive,
/// with the twiddles computed once.
class Fft {
  Fft(this.n)
    : _cos = Float64List.fromList([for (var k = 0; k < n; k++) math.cos(-2 * math.pi * k / n)]),
      _sin = Float64List.fromList([for (var k = 0; k < n; k++) math.sin(-2 * math.pi * k / n)]);
  final int n;
  final Float64List _cos;
  final Float64List _sin;

  static int _factor(int n) {
    for (final p in const [4, 2, 3, 5]) {
      if (n % p == 0) return p;
    }
    for (var p = 7; p * p <= n; p += 2) {
      if (n % p == 0) return p;
    }
    return n;
  }

  /// The transform of [re]/[im] read from [at] every [stride], into [ore]/[oim] at [to].
  void _run(
    Float64List re,
    Float64List im,
    int at,
    int stride,
    int size,
    Float64List ore,
    Float64List oim,
    int to,
  ) {
    if (size == 1) {
      ore[to] = re[at];
      oim[to] = im[at];
      return;
    }
    final p = _factor(size);
    final m = size ~/ p;
    for (var q = 0; q < p; q++) {
      _run(re, im, at + q * stride, stride * p, m, ore, oim, to + q * m);
    }
    // Combine p transforms of m into one of size: X[k + m·r] = Σ_q W^(q·(k + m·r)) · Y_q[k].
    final step = n ~/ size;
    final tr = Float64List(p);
    final ti = Float64List(p);
    for (var k = 0; k < m; k++) {
      for (var q = 0; q < p; q++) {
        tr[q] = ore[to + q * m + k];
        ti[q] = oim[to + q * m + k];
      }
      for (var r = 0; r < p; r++) {
        final kk = k + m * r;
        var sr = 0.0;
        var si = 0.0;
        for (var q = 0; q < p; q++) {
          final t = (q * kk * step) % n;
          final c = _cos[t];
          final s = _sin[t];
          sr += tr[q] * c - ti[q] * s;
          si += tr[q] * s + ti[q] * c;
        }
        ore[to + kk] = sr;
        oim[to + kk] = si;
      }
    }
  }

  void transform(Float64List re, Float64List im, Float64List ore, Float64List oim) =>
      _run(re, im, 0, 1, n, ore, oim, 0);
}

/// Whisper's log-mel features of [samples] (16 kHz): `mels × 3000`, row by row, float32 - what its
/// encoder takes as `input_features` `[1, mels, 3000]`.
class WhisperFeatures {
  WhisperFeatures({this.mels = 80})
    : _filters = [for (final row in melFilterBank(mels: mels)) Float32List.fromList(row)],
      _window = hannWindow(whisperFft);
  final int mels;
  final List<Float32List> _filters;
  final Float64List _window;
  final _fft = Fft(whisperFft);

  Float32List call(Float32List samples) {
    // Padded with zeros (or cut) to 30 seconds, then by reflection for the centred frames.
    final wave = Float32List(whisperSamples)
      ..setRange(0, math.min(samples.length, whisperSamples), samples);
    final padded = padReflect(wave, whisperFft ~/ 2);
    const bins = whisperFft ~/ 2 + 1;
    final power = Float32List(bins * whisperFrames);
    final re = Float64List(whisperFft);
    final im = Float64List(whisperFft);
    final ore = Float64List(whisperFft);
    final oim = Float64List(whisperFft);
    for (var f = 0; f < whisperFrames; f++) {
      final offset = f * whisperHop;
      for (var j = 0; j < whisperFft; j++) {
        re[j] = padded[offset + j] * _window[j];
        im[j] = 0;
      }
      _fft.transform(re, im, ore, oim);
      for (var b = 0; b < bins; b++) {
        power[b * whisperFrames + f] = ore[b] * ore[b] + oim[b] * oim[b];
      }
    }
    final out = Float32List(mels * whisperFrames);
    final acc = Float64List(whisperFrames);
    for (var m = 0; m < mels; m++) {
      acc.fillRange(0, whisperFrames, 0);
      final row = _filters[m];
      for (var b = 0; b < bins; b++) {
        final w = row[b];
        if (w == 0) continue;
        final base = b * whisperFrames;
        for (var f = 0; f < whisperFrames; f++) {
          acc[f] += w * power[base + f];
        }
      }
      for (var f = 0; f < whisperFrames; f++) {
        out[m * whisperFrames + f] = acc[f];
      }
    }
    var max = double.negativeInfinity;
    for (var i = 0; i < out.length; i++) {
      final v = math.log(math.max(1e-10, out[i])) / math.ln10;
      out[i] = v;
      if (out[i] > max) max = out[i];
    }
    final floor = max - 8;
    for (var i = 0; i < out.length; i++) {
      out[i] = (math.max(out[i], floor) + 4) / 4;
    }
    return out;
  }
}
