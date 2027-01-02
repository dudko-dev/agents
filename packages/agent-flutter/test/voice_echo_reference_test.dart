// The samples of a WAV file, the same on the VM and compiled to JavaScript
// (`flutter test --platform chrome`): there an `int` is a number with other bit operations.
import 'dart:typed_data';

import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

/// A mono WAV file at 16 kHz of [data], [bits] to a sample.
SpeechAudio _wav(int bits, List<int> data) {
  final bytes = Uint8List(44 + data.length);
  final view = ByteData.sublistView(bytes);
  void name(int at, String value) => bytes.setRange(at, at + 4, value.codeUnits);
  name(0, 'RIFF');
  view.setUint32(4, 36 + data.length, Endian.little);
  name(8, 'WAVE');
  name(12, 'fmt ');
  view.setUint32(16, 16, Endian.little);
  view.setUint16(20, 1, Endian.little);
  view.setUint16(22, 1, Endian.little);
  view.setUint32(24, 16000, Endian.little);
  view.setUint32(28, 16000 * bits ~/ 8, Endian.little);
  view.setUint16(32, bits ~/ 8, Endian.little);
  view.setUint16(34, bits, Endian.little);
  name(36, 'data');
  view.setUint32(40, data.length, Endian.little);
  bytes.setRange(44, bytes.length, data);
  return SpeechAudio(bytes, 'audio/wav');
}

void main() {
  test('each width of sample is read with its sign', () {
    // The least, -1 step, 0, +1 step and the most of each width.
    for (final (bits, data, least) in [
      (8, [0, 127, 128, 129, 255], 0x80),
      (16, [0, 0x80, 0xff, 0xff, 0, 0, 1, 0, 0xff, 0x7f], 0x8000),
      (24, [0, 0, 0x80, 0xff, 0xff, 0xff, 0, 0, 0, 1, 0, 0, 0xff, 0xff, 0x7f], 0x800000),
      (
        32,
        [0, 0, 0, 0x80, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 1, 0, 0, 0, 0xff, 0xff, 0xff, 0x7f],
        0x80000000,
      ),
    ]) {
      final sound = wavSamples(_wav(bits, data))!;
      expect(sound.samples, [
        -1.0,
        -1 / least,
        0.0,
        1 / least,
        (least - 1) / least,
      ], reason: '$bits bits');
    }
  });
}
