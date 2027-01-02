// The samples of a reading's audio, for the echo gate's reference (`VoiceTurnsBargeIn.auto`). Only
// what is plain samples in the file is read: WAV (PCM of 8, 16, 24 or 32 bits, or 32-bit floating
// point). Compressed audio (MP3, AAC and the like) needs a decoder this package does not carry.

import 'dart:typed_data';

import '../speak.dart' show SpeechAudio;

/// A reading's samples, mono, -1 to 1.
typedef EchoReferenceSound = ({List<double> samples, int sampleRate});

/// An unsigned 24-bit number read as a signed one.
int _signed24(int value) => value < 0x800000 ? value : value - 0x1000000;

/// The samples of [audio] when it is a WAV file; null when it is anything else.
EchoReferenceSound? wavSamples(SpeechAudio audio) {
  final bytes = audio.bytes;
  if (bytes.length < 12) return null;
  final data = ByteData.sublistView(bytes);
  bool named(int at, String name) => String.fromCharCodes(bytes, at, at + 4) == name;
  if (!named(0, 'RIFF') || !named(8, 'WAVE')) return null;

  var format = 0, channels = 0, rate = 0, bits = 0;
  var at = 12;
  while (at + 8 <= bytes.length) {
    final size = data.getUint32(at + 4, Endian.little);
    final from = at + 8;
    if (named(at, 'fmt ') && size >= 16 && from + 16 <= bytes.length) {
      format = data.getUint16(from, Endian.little);
      channels = data.getUint16(from + 2, Endian.little);
      rate = data.getUint32(from + 4, Endian.little);
      bits = data.getUint16(from + 14, Endian.little);
      // The extensible form names the real one in the first bytes of its id.
      if (format == 0xfffe && size >= 26 && from + 26 <= bytes.length) {
        format = data.getUint16(from + 24, Endian.little);
      }
    } else if (named(at, 'data')) {
      final pcm = format == 1 && (bits == 8 || bits == 16 || bits == 24 || bits == 32);
      if (!(pcm || format == 3 && bits == 32) || channels < 1 || rate < 8000) return null;
      // A file written as it was made says a size it does not have: what is there is read.
      final length = size == 0 || from + size > bytes.length ? bytes.length - from : size;
      final width = bits ~/ 8;
      final frames = length ~/ (width * channels);
      final samples = Float64List(frames);
      for (var i = 0; i < frames; i++) {
        var sum = 0.0;
        for (var c = 0; c < channels; c++) {
          final p = from + (i * channels + c) * width;
          sum += format == 3
              ? data.getFloat32(p, Endian.little)
              : switch (bits) {
                  8 => (bytes[p] - 128) / 128,
                  16 => data.getInt16(p, Endian.little) / 0x8000,
                  // Put together unsigned: compiled to JavaScript, `|` and `<<` have no sign.
                  24 => _signed24(bytes[p] | bytes[p + 1] << 8 | bytes[p + 2] << 16) / 0x800000,
                  _ => data.getInt32(p, Endian.little) / 0x80000000,
                };
        }
        samples[i] = sum / channels;
      }
      return (samples: samples, sampleRate: rate);
    }
    // Chunks are padded to an even length.
    at = from + size + size % 2;
  }
  return null;
}
