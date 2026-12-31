// A WAV file as the samples a player takes: what a provider's text-to-speech gives when it is asked
// for WAV. The other formats would need a decoder.

import 'dart:typed_data';

/// 16-bit PCM of [bytes] (a WAV of 16-bit PCM), mono at [rate]. Throws a [FormatException] for
/// anything else.
Int16List pcmOfWav(Uint8List bytes, {required int rate}) {
  final data = ByteData.sublistView(bytes);
  String tag(int at) => String.fromCharCodes(bytes, at, at + 4);
  if (bytes.length < 12 || tag(0) != 'RIFF' || tag(8) != 'WAVE') {
    throw const FormatException('Not a WAV file');
  }
  var channels = 0;
  var from = 0;
  for (var at = 12; at + 8 <= bytes.length;) {
    final size = data.getUint32(at + 4, Endian.little);
    final body = at + 8;
    if (tag(at) == 'fmt ' && size >= 16 && body + 16 <= bytes.length) {
      final format = data.getUint16(body, Endian.little);
      channels = data.getUint16(body + 2, Endian.little);
      from = data.getUint32(body + 4, Endian.little);
      final bits = data.getUint16(body + 14, Endian.little);
      // 0xfffe: the extensible form of the same.
      if ((format != 1 && format != 0xfffe) || bits != 16 || channels < 1 || from < 1) {
        throw const FormatException('Not a WAV file of 16-bit PCM');
      }
    } else if (tag(at) == 'data') {
      if (channels == 0) break;
      // A streamed file says 0 or 0xffffffff here: to the end.
      final end = size == 0 || body + size > bytes.length ? bytes.length : body + size;
      final frames = (end - body) ~/ (2 * channels);
      int frame(int i) {
        var sum = 0;
        for (var c = 0; c < channels; c++) {
          sum += data.getInt16(body + 2 * (i * channels + c), Endian.little);
        }
        return sum ~/ channels;
      }

      if (from == rate) {
        return Int16List.fromList([for (var i = 0; i < frames; i++) frame(i)]);
      }
      final out = Int16List(frames * rate ~/ from);
      for (var i = 0; i < out.length; i++) {
        final x = i * from / rate;
        final i0 = x.floor();
        final a = frame(i0);
        final b = i0 + 1 < frames ? frame(i0 + 1) : a;
        out[i] = (a + (b - a) * (x - i0)).round();
      }
      return out;
    }
    at = body + size + (size & 1);
  }
  throw const FormatException('A WAV file without sound');
}
