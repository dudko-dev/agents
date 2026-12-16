// A picture made on this device as a PNG file (the app's canvas `toBlob('image/png')`): 8-bit RGB,
// no interlace, each row filtered with None, the rows deflated by `package:archive`'s ZLib (MIT:
// `dart:io`'s zlib on the VM, its own Dart deflate on the web) - no image codec of the platform.

import 'dart:typed_data';

import 'package:archive/archive.dart' show ZLibEncoder, getCrc32;

const _signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/// [rgb] (row by row, three bytes a pixel) as a PNG file.
Uint8List encodePng(Uint8List rgb, int width, int height) {
  if (width <= 0 || height <= 0 || rgb.length != width * height * 3) {
    throw ArgumentError('not an RGB picture of $width × $height');
  }
  final rows = Uint8List(height * (width * 3 + 1));
  for (var y = 0; y < height; y++) {
    // Filter 0 (None), then the row.
    rows.setRange(y * (width * 3 + 1) + 1, (y + 1) * (width * 3 + 1), rgb, y * width * 3);
  }
  final header = ByteData(13)
    ..setUint32(0, width)
    ..setUint32(4, height)
    ..setUint8(8, 8) // bit depth
    ..setUint8(9, 2) // colour type: RGB
    ..setUint8(10, 0) // compression
    ..setUint8(11, 0) // filter
    ..setUint8(12, 0); // interlace
  final out = BytesBuilder(copy: false)..add(_signature);
  void chunk(String type, List<int> data) {
    final typed = type.codeUnits;
    out.add((ByteData(4)..setUint32(0, data.length)).buffer.asUint8List());
    out.add(typed);
    out.add(data);
    final crc = getCrc32([...typed, ...data]);
    out.add((ByteData(4)..setUint32(0, crc)).buffer.asUint8List());
  }

  chunk('IHDR', header.buffer.asUint8List());
  chunk('IDAT', ZLibEncoder().encodeBytes(rows));
  chunk('IEND', const []);
  return out.takeBytes();
}
