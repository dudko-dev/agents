// A recording as the speech models take it: 16 kHz mono samples between -1 and 1. The demo records
// 16 kHz mono 16-bit WAV (`engines/recorder.dart`); a voice message of the person's own may be any
// PCM or float WAV - its channels averaged and its rate brought to 16 kHz (linear interpolation).
// Any other format is refused ([UnsupportedAudio]): the demo has no decoder of compressed audio
// (the app has the browser's).

import 'dart:typed_data';

const sttRate = 16000;

class UnsupportedAudio implements Exception {
  const UnsupportedAudio();
  @override
  String toString() => 'UnsupportedAudio';
}

/// The samples of a WAV file, at 16 kHz, mono.
Float32List decodeWav(Uint8List bytes) {
  final d = ByteData.sublistView(bytes);
  String tag(int at) => String.fromCharCodes(bytes.sublist(at, at + 4));
  if (bytes.length < 12 || tag(0) != 'RIFF' || tag(8) != 'WAVE') throw const UnsupportedAudio();
  int? format, channels, rate, bits;
  int? dataAt, dataLength;
  var at = 12;
  while (at + 8 <= bytes.length) {
    final id = tag(at);
    final size = d.getUint32(at + 4, Endian.little);
    final body = at + 8;
    if (id == 'fmt ' && body + 16 <= bytes.length) {
      format = d.getUint16(body, Endian.little);
      channels = d.getUint16(body + 2, Endian.little);
      rate = d.getUint32(body + 4, Endian.little);
      bits = d.getUint16(body + 14, Endian.little);
      // WAVE_FORMAT_EXTENSIBLE: the real format is the sub-format's first two bytes.
      if (format == 0xfffe && size >= 26 && body + 26 <= bytes.length) {
        format = d.getUint16(body + 24, Endian.little);
      }
    } else if (id == 'data') {
      dataAt = body;
      // A recording whose header was written before its length was known: to the end.
      dataLength = (size == 0 || body + size > bytes.length) ? bytes.length - body : size;
      break;
    }
    at = body + size + (size.isOdd ? 1 : 0);
  }
  if (format == null || channels == null || channels < 1 || rate == null || rate < 1) {
    throw const UnsupportedAudio();
  }
  if (dataAt == null || dataLength == null) throw const UnsupportedAudio();
  final width = (bits ?? 0) ~/ 8;
  final double Function(int at) read = switch ((format, bits)) {
    (1, 8) => (i) => (d.getUint8(i) - 128) / 128,
    (1, 16) => (i) => d.getInt16(i, Endian.little) / 32768,
    (1, 24) => (i) {
      final v = d.getUint8(i) | d.getUint8(i + 1) << 8 | d.getInt8(i + 2) << 16;
      return v / 8388608;
    },
    (1, 32) => (i) => d.getInt32(i, Endian.little) / 2147483648,
    (3, 32) => (i) => d.getFloat32(i, Endian.little),
    _ => throw const UnsupportedAudio(),
  };
  final frame = width * channels;
  final frames = dataLength ~/ frame;
  final mono = Float32List(frames);
  for (var f = 0; f < frames; f++) {
    var sum = 0.0;
    for (var c = 0; c < channels; c++) {
      sum += read(dataAt + f * frame + c * width);
    }
    mono[f] = sum / channels;
  }
  return resample(mono, rate);
}

/// [samples] at [rate] brought to 16 kHz by linear interpolation (as they are, at 16 kHz).
Float32List resample(Float32List samples, int rate) {
  if (rate == sttRate || samples.isEmpty) return samples;
  final n = (samples.length * sttRate / rate).floor();
  final out = Float32List(n);
  final step = rate / sttRate;
  for (var i = 0; i < n; i++) {
    final x = i * step;
    final j = x.floor();
    final t = x - j;
    final a = samples[j];
    final b = j + 1 < samples.length ? samples[j + 1] : a;
    out[i] = a + (b - a) * t;
  }
  return out;
}

/// 16-bit mono PCM WAV of [parts] (samples in [-1, 1], clamped; anything not finite as silence)
/// at [rate] - the app's `wavOf`, what reading aloud plays.
Uint8List encodeWav(List<Float32List> parts, int rate) {
  final n = parts.fold(0, (s, p) => s + p.length);
  final out = Uint8List(44 + n * 2);
  final v = ByteData.sublistView(out);
  void ascii(int at, String s) {
    for (var i = 0; i < s.length; i++) {
      out[at + i] = s.codeUnitAt(i);
    }
  }

  ascii(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, Endian.little);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, Endian.little);
  v.setUint16(20, 1, Endian.little);
  v.setUint16(22, 1, Endian.little);
  v.setUint32(24, rate, Endian.little);
  v.setUint32(28, rate * 2, Endian.little);
  v.setUint16(32, 2, Endian.little);
  v.setUint16(34, 16, Endian.little);
  ascii(36, 'data');
  v.setUint32(40, n * 2, Endian.little);
  var at = 44;
  for (final p in parts) {
    for (final x in p) {
      final c = x.isFinite ? (x < -1 ? -1.0 : (x > 1 ? 1.0 : x)) : 0.0;
      // Math.round: halves up.
      v.setInt16(at, (c * 32767 + 0.5).floor(), Endian.little);
      at += 2;
    }
  }
  return out;
}
